// Cash-at-risk by simulation. Each path plays the next H days: every product's daily demand is a
// negative-binomial draw (a Poisson whose rate is itself gamma-distributed, so busy and quiet days
// both happen), scaled by a store-wide shock, and sales stop when the shelf is empty (so what you
// buy changes what you sell). Every udhaar still outstanding is repaid after its own customer's
// lognormal delay, or never (default risk). Bills, rent, salary and the owner's take-home come from
// the cash projection; after today's purchase the shop restocks by a base-stock rule.
// Same seed => same random draws, so two plans differ only by the plan (common random numbers).
// Pure functions: no database. Tested in scripts/check-engine.ts.

import { addDays } from "@/lib/time";
import { projectCash, type CashInput } from "./cashflow";

// ---- random numbers ---------------------------------------------------------------------------------

export function rng(seed: number) {
  let a = seed >>> 0;
  const uniform = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = () => Math.sqrt(-2 * Math.log(1 - uniform())) * Math.cos(2 * Math.PI * uniform());
  /** Gamma(shape, 1), Marsaglia–Tsang; shape ≥ 1. */
  const gamma = (shape: number) => {
    const d = shape - 1 / 3, c = 1 / Math.sqrt(9 * d);
    for (;;) {
      const x = normal(), v = (1 + c * x) ** 3;
      if (v <= 0) continue;
      const u = uniform();
      if (Math.log(u) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v;
    }
  };
  const poisson = (lambda: number) => {
    if (lambda <= 0) return 0;
    if (lambda > 30) return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * normal()));
    const l = Math.exp(-lambda);
    let k = 0, p = 1;
    do { k++; p *= uniform(); } while (p > l);
    return k - 1;
  };
  /** Negative binomial with mean `mean` and dispersion `k` (variance mean + mean²/k); k → ∞ is Poisson. */
  const negbin = (mean: number, k: number) => (mean <= 0 ? 0 : poisson((mean / k) * gamma(k)));
  return { uniform, normal, poisson, negbin };
}

/** Standard normal CDF (Abramowitz–Stegun). */
export function phi(z: number) {
  const t = 1 / (1 + (0.3275911 * Math.abs(z)) / Math.SQRT2);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

/** Inverse standard normal CDF (Acklam). */
export function phiInv(p: number) {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const q = Math.min(Math.max(p, 1e-9), 1 - 1e-9);
  if (q < 0.02425) { const s = Math.sqrt(-2 * Math.log(q)); return (((((c[0] * s + c[1]) * s + c[2]) * s + c[3]) * s + c[4]) * s + c[5]) / ((((d[0] * s + d[1]) * s + d[2]) * s + d[3]) * s + 1); }
  if (q > 1 - 0.02425) { const s = Math.sqrt(-2 * Math.log(1 - q)); return -(((((c[0] * s + c[1]) * s + c[2]) * s + c[3]) * s + c[4]) * s + c[5]) / ((((d[0] * s + d[1]) * s + d[2]) * s + d[3]) * s + 1); }
  const s = q - 0.5, r = s * s;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * s) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

// ---- the model --------------------------------------------------------------------------------------

export type SimProduct = {
  id: string;
  /** Expected units per day from today (the demand forecast), at least `horizon` long. */
  mu: number[];
  /** Day-to-day variation: units² per day² (the forecast's sigma squared). */
  variance: number;
  stock: number;
  costPaise: number;
  pricePaise: number;
  /** Days from an order to the shelf, and days the supplier gives to pay. */
  leadDays: number;
  creditDays: number;
};
/** A planned delivery: `qty` of a product arrives `day` days from today. */
export type Arrival = { id: string; day: number; qty: number };
/** One outstanding credit: how old it is and how its customer usually pays (lognormal: mu, sd; pd = chance it never comes back). */
export type Owed = { amountPaise: number; age: number; mu: number; sd: number; pd: number; delay?: number };
export type SimOptions = {
  paths?: number;
  seed?: number;
  /** Multiplies demand (what-if: sales fall 20% → 0.8). */
  demandScale?: number;
  /** How the shop's credit sales from now on are repaid. */
  newCredit: { mu: number; sd: number; pd: number; delay?: number };
  /** Restock by the base-stock rule after today (default true). */
  restock?: boolean;
  /** Money out right now, e.g. a withdrawal (also counts against the start). */
  withdrawNowPaise?: number;
};

export type Sim = {
  days: { day: string; p10: number; p50: number; p90: number; pShort: number }[];
  /** Chance the money goes below zero on some night. */
  pCashout: number;
  /** The gap (paise) the shop falls short by in the 5% worst paths. */
  cashAtRiskPaise: number;
  /** 5th percentile of the lowest balance of each path. */
  worstPaise: number;
  /** Expected gross profit over the horizon, and profit lost to empty shelves. */
  profitPaise: number;
  lostProfitPaise: number;
  /** Chance one of the best-selling products runs out in the first week. */
  pStockoutTop5: number;
};

const quantile = (sorted: number[], q: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1) + 0.5)))];

export function simulate(input: CashInput, products: SimProduct[], arrivals: Arrival[], owed: Owed[], opt: SimOptions): Sim {
  const H = input.horizon, P = opt.paths ?? 300;
  const R = rng(opt.seed ?? 7);
  const scale = opt.demandScale ?? 1;
  const restock = opt.restock ?? true;
  // Bills, rent, salary, expenses, owner and one-off outflows, day by day (no restock: the paths buy their own).
  const fixedOut = projectCash({ ...input, restock: [], customers: [] }).days.map((d) => d.outPaise);
  const extraIn = new Array<number>(H).fill(0);
  for (const e of input.extraIn ?? []) {
    const at = Math.round((Date.parse(e.on) - Date.parse(input.today)) / 86_400_000);
    if (at >= 0 && at < H) extraIn[at] += e.amountPaise;
  }
  const S = products.length, byId = new Map(products.map((p, i) => [p.id, i]));
  const planned = Array.from({ length: H }, () => new Float64Array(S));
  const plannedPay = new Float64Array(H + 40);
  for (const a of arrivals) {
    const i = byId.get(a.id);
    if (i === undefined || a.day >= H) continue;
    planned[Math.max(0, a.day)][i] += a.qty;
    plannedPay[Math.min(H + 39, Math.max(0, a.day) + products[i].creditDays)] += a.qty * products[i].costPaise;
  }
  // Daily demand dispersion: variance = mean + mean²/k, so k = mean² / (variance − mean), kept in a sane range.
  const dispersion = products.map((p) => {
    const m = p.mu.slice(0, 7).reduce((s, x) => s + x, 0) / 7;
    return Math.min(200, Math.max(1.5, m > 0 ? (m * m) / Math.max(p.variance - m, 1e-6) : 200));
  });
  const shockSd = Math.min(0.2, Math.max(0.03, Math.sqrt(Math.max(0, input.salesSwing ** 2 / 4))));
  const top5 = products.map((p, i) => ({ i, v: p.mu.slice(0, 7).reduce((s, x) => s + x, 0) * p.pricePaise })).sort((a, b) => b.v - a.v).slice(0, 5).map((x) => x.i);
  const demandAt = (i: number, t: number) => products[i].mu[Math.min(t, products[i].mu.length - 1)] * scale;
  const lead = products.map((p) => Math.max(1, Math.ceil(p.leadDays)));

  const closing: number[][] = Array.from({ length: H }, () => []);
  const lowest: number[] = [];
  let profit = 0, lost = 0, topOut = 0;
  const arrive = (collect: Float64Array, at: number, amount: number) => { if (at < collect.length) collect[Math.max(0, at)] += amount; };

  for (let path = 0; path < P; path++) {
    const coll = new Float64Array(H + 1);
    // Existing udhaar: repaid after a lognormal delay (given it is already this old), or never.
    for (const o of owed) {
      const F = phi((Math.log(Math.max(o.age, 1)) - o.mu) / o.sd);
      const defaulted = R.uniform() < o.pd / (o.pd + (1 - o.pd) * Math.max(1 - F, 1e-3));
      const lag = Math.exp(o.mu + o.sd * phiInv(F + (1 - F) * R.uniform()));
      const at = Math.max(1, Math.ceil(lag - o.age)) + (o.delay ?? 0);
      if (!defaulted) arrive(coll, at, o.amountPaise);
    }
    const out5 = new Set<number>();
    const on = Float64Array.from(products, (p) => Math.max(0, p.stock));
    const pending = new Float64Array(S);
    for (const a of arrivals) { const i = byId.get(a.id); if (i !== undefined && a.day < H) pending[i] += a.qty; }
    const incoming = Array.from({ length: H + 12 }, () => new Float64Array(S));
    const pay = new Float64Array(H + 40);
    let balance = input.startPaise - (opt.withdrawNowPaise ?? 0);
    let min = balance;
    for (let t = 0; t < H; t++) {
      const shock = Math.exp(R.normal() * shockSd - (shockSd * shockSd) / 2);
      let revenue = 0;
      for (let i = 0; i < S; i++) {
        const p = products[i];
        const got = planned[t][i] + incoming[t][i];
        on[i] += got;
        pending[i] -= got;
        const demand = R.negbin(demandAt(i, t) * shock, dispersion[i]);
        const sold = Math.min(demand, on[i]);
        on[i] -= sold;
        revenue += sold * p.pricePaise;
        profit += sold * (p.pricePaise - p.costPaise);
        lost += (demand - sold) * (p.pricePaise - p.costPaise);
        if (t < 7 && demand > sold && top5.includes(i)) out5.add(i);
      }
      // Today's buying is the plan; from tomorrow the shop restocks to cover the lead time plus two days.
      if (restock && t >= 1) {
        for (let i = 0; i < S; i++) {
          let target = 0;
          for (let u = t; u < t + lead[i] + 2; u++) target += demandAt(i, u);
          const qty = Math.max(0, Math.ceil(target - on[i] - pending[i]));
          if (qty > 0 && t + lead[i] < H + 12) {
            incoming[t + lead[i]][i] += qty;
            pending[i] += qty;
            arrive(pay, t + lead[i] + products[i].creditDays, qty * products[i].costPaise);
          }
        }
      }
      // Sales: the paid share lands now; the rest is udhaar repaid later (or never).
      const paid = revenue * input.paidShare, credit = revenue - paid;
      if (credit > 0) {
        const c = opt.newCredit;
        if (R.uniform() >= c.pd) arrive(coll, t + Math.max(1, Math.round(Math.exp(c.mu + c.sd * R.normal()))) + (c.delay ?? 0), credit);
      }
      balance += paid + coll[t] + extraIn[t] - fixedOut[t] - plannedPay[t] - pay[t];
      closing[t].push(balance);
      if (balance < min) min = balance;
    }
    lowest.push(min);
    topOut += out5.size;
  }

  const days = closing.map((xs, t) => {
    const s = [...xs].sort((a, b) => a - b);
    return { day: addDays(input.today, t), p10: quantile(s, 0.1), p50: quantile(s, 0.5), p90: quantile(s, 0.9), pShort: xs.filter((x) => x < 0).length / P };
  });
  const sortedLow = [...lowest].sort((a, b) => a - b);
  const worst = quantile(sortedLow, 0.05);
  return {
    days,
    pCashout: lowest.filter((x) => x < 0).length / P,
    cashAtRiskPaise: Math.max(0, -worst),
    worstPaise: worst,
    profitPaise: profit / P,
    lostProfitPaise: lost / P,
    pStockoutTop5: top5.length ? topOut / (P * top5.length) : 0,
  };
}

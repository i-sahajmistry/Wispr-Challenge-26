// How much of each product will sell in the coming days, when it runs out, how much to order on
// the next delivery, what is overstocked, and what may expire. Pure functions over the shop's
// own sales history; tested (with a backtest) in scripts/check-engine.ts.
//
// The forecast for a product on a day = its normal-day level × the shop's rhythm that day
// (weekday, salary week, festival) × its recent trend. Days when the shelf was empty or nearly so
// are left out (low sales then mean no stock, not no demand), and festival weeks are left out of
// the level when there are enough normal days.

import { addDays } from "@/lib/time";
import { dayFactor, dayList, festivalOn, learnSeasonality, weekdayOf, type Seasonality } from "./seasonality";

export type Supplier = { id: string; name: string; creditDays: number; visitDays: number[] };

export type ProductHistory = {
  id: string;
  name: string;
  unit: string;
  category: string;
  stock: number;
  costPaise: number;
  pricePaise: number;
  packSize: number;
  shelfLifeDays: number | null;
  essential: boolean;
  supplier: Supplier | null;
  /** Per history day (aligned with DemandInput.days): units sold, units received, stock at the start of the day. */
  sold: number[];
  received: number[];
  opening: number[];
  /** The day stock first arrived (null: unknown). A product this new has not had time to prove it does not sell. */
  firstStockedOn?: string | null;
  /** Deliveries that may still be on the shelf, newest first. */
  receipts: { on: string; qty: number }[];
};

export type DemandInput = {
  /** The first forecast day (usually today). */
  today: string;
  /** Share of today's sales still to come (1 before opening, 0 after closing). */
  todayRemaining: number;
  /** Past days, oldest first, ending the day before `today`. */
  days: string[];
  seasonality: Seasonality;
  products: ProductHistory[];
  /** Days to forecast (7, 15 or 30). Stock checks always look 30 days ahead. */
  horizon: number;
};

export type Status = "out" | "order" | "ok" | "excess";

export type ProductForecast = {
  id: string;
  name: string;
  unit: string;
  category: string;
  essential: boolean;
  supplier: string | null;
  supplierId: string | null;
  stock: number;
  costPaise: number;
  pricePaise: number;
  packSize: number;
  /** Units on a normal day (no weekday or festival effect). */
  perDay: number;
  /** Change over the last two weeks, applied to the forecast (1 = flat). */
  trend: number;
  /** How much a single day's sales typically differ from the forecast, in units. */
  sigma: number;
  shelfLifeDays: number | null;
  /** Expected units per forecast day; the first day counts only what is left of today. */
  daily: number[];
  /** Expected units over the first 7 days, with an 80% range. */
  week: { expected: number; low: number; high: number };
  /** Days the stock lasts at the expected pace (null: no sales expected). */
  coverDays: number | null;
  /** First day the shelf is expected to be empty, within 30 days. */
  runsOutOn: string | null;
  nextDelivery: string | null;
  followingDelivery: string | null;
  /** To order for the next delivery: enough until the delivery after it, plus a safety margin, in whole packs. */
  order: { qty: number; packs: number; costPaise: number; safety: number };
  /** Sales expected to be missed before the next delivery, and the profit they would have made. */
  shortfall: { units: number; profitPaise: number };
  /** Stock beyond two weeks of sales when it covers more than three weeks. */
  excess: { units: number; lockedPaise: number } | null;
  /** Units expected to pass their sell-by date unsold. */
  expiry: { units: number; costPaise: number; on: string } | null;
  status: Status;
  /** Days in the level that were left out because the shelf was (nearly) empty. */
  emptyShelfDays: number;
};

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const round2 = (x: number) => Math.round(x * 100) / 100;

const Z80 = 1.2816;
const STOCK_LOOKAHEAD = 30;
const EXCESS_COVER_DAYS = 21;
const EXCESS_KEEP_DAYS = 14;
const EXCESS_MIN_PAISE = 30_000;
/** An unsold product is only called dead stock after this many days in the shop. */
const NEW_PRODUCT_DAYS = 30;

/**
 * Turns per-day movement totals into the series the forecast needs. `net` includes today's
 * movements so far, so stock at the start of each past day = current stock − everything after it.
 */
export function productSeries(days: string[], stock: number, perDay: Map<string, { sold: number; received: number; net: number }>, todayNet: number) {
  const sold = days.map((d) => perDay.get(d)?.sold ?? 0);
  const received = days.map((d) => perDay.get(d)?.received ?? 0);
  const opening = new Array<number>(days.length);
  let after = todayNet;
  for (let i = days.length - 1; i >= 0; i--) {
    after += perDay.get(days[i])?.net ?? 0;
    opening[i] = round2(stock - after);
  }
  return { sold, received, opening };
}

/** Days from `today` until the supplier's next two delivery days (deliveries come from tomorrow on). */
export function deliveries(today: string, visitDays: number[] | undefined): [number, number] {
  if (!visitDays?.length) return [1, 8];
  const found: number[] = [];
  for (let k = 1; k <= 15 && found.length < 2; k++) if (visitDays.includes(weekdayOf(addDays(today, k)))) found.push(k);
  return [found[0] ?? 1, found[1] ?? (found[0] ?? 1) + 7];
}

/** Which past days show real demand: a shelf with less than a normal day's sales on it hides demand. */
function shelfMask(p: ProductHistory) {
  const normal = median(p.sold.slice(-56));
  return p.sold.map((_, i) => {
    const available = p.opening[i] + p.received[i];
    return available > 0 && (normal <= 0 || available >= normal);
  });
}

type Level = { level: number; trend: number; sigma: number; emptyShelfDays: number };

function estimateLevel(p: ProductHistory, days: string[], s: Seasonality): Level {
  const n = days.length;
  const ok = shelfMask(p);
  const factor = days.map((d) => dayFactor(s, d));
  const x = p.sold.map((q, i) => q / factor[i]);

  // Widen the window until it holds at least 7 normal days with stock on the shelf.
  let windowDays = 28;
  let useFestivals = false;
  const usable = (i: number, w: number) => i >= n - w && ok[i] && (useFestivals || !festivalOn(days[i]));
  while (days.filter((_, i) => usable(i, windowDays)).length < 7) {
    if (windowDays < n) windowDays = Math.min(n, windowDays + 28);
    else if (!useFestivals) useFestivals = true;
    else break;
  }
  const idx = days.map((_, i) => i).filter((i) => usable(i, windowDays));
  const emptyShelfDays = days.filter((_, i) => i >= n - 28 && !ok[i]).length;
  if (!idx.length) {
    const all = days.map((_, i) => i).filter((i) => i >= n - 56);
    const level = all.length ? sum(all.map((i) => x[i])) / all.length : 0;
    return { level, trend: 1, sigma: Math.sqrt(level), emptyShelfDays };
  }
  // Recent days count more (half-weight after two weeks); festival days count a quarter.
  const w = (i: number) => 0.5 ** ((n - 1 - i) / 14) * (festivalOn(days[i]) ? 0.25 : 1);
  const level = sum(idx.map((i) => w(i) * x[i])) / sum(idx.map(w));

  const recent = idx.filter((i) => i >= n - 14 && !festivalOn(days[i]));
  const before = idx.filter((i) => i < n - 14 && i >= n - 28 && !festivalOn(days[i]));
  let trend = 1;
  if (recent.length >= 5 && before.length >= 5) {
    const r = sum(recent.map((i) => x[i])) / recent.length;
    const b = sum(before.map((i) => x[i])) / before.length;
    if (b > 0) trend = clamp(1 + 0.5 * (r / b - 1), 0.8, 1.2);
  }
  const resid = idx.map((i) => p.sold[i] - level * factor[i]);
  const rms = Math.sqrt(sum(idx.map((i, k) => w(i) * resid[k] ** 2)) / sum(idx.map(w)));
  return { level, trend, sigma: Math.max(rms, 0.5 * Math.sqrt(level)), emptyShelfDays };
}

/** Units expected to pass their sell-by date: oldest stock sells first. */
function expiryRisk(p: ProductHistory, today: string, daily: number[]) {
  if (!p.shelfLifeDays || p.stock <= 0) return null;
  const batches: { last: string; qty: number }[] = [];
  let left = p.stock;
  for (const r of p.receipts) {
    if (left <= 0) break;
    const qty = Math.min(left, r.qty);
    batches.unshift({ last: addDays(r.on, p.shelfLifeDays - 1), qty });
    left -= qty;
  }
  if (left > 0) batches.unshift({ last: addDays(today, -1), qty: left }); // older than any delivery we know of
  let wasted = 0;
  let first: string | null = null;
  for (let d = 0; d < daily.length && batches.length; d++) {
    const day = addDays(today, d);
    let demand = daily[d];
    while (batches.length && batches[0].last < day) {
      wasted += batches[0].qty;
      first ??= batches[0].last < today ? today : batches[0].last;
      batches.shift();
    }
    while (demand > 0 && batches.length) {
      const take = Math.min(demand, batches[0].qty);
      batches[0].qty -= take;
      demand -= take;
      if (batches[0].qty <= 1e-9) batches.shift();
    }
  }
  if (wasted < 0.5) return null;
  const units = round2(wasted);
  return { units, costPaise: Math.round(units * p.costPaise), on: first! };
}

export function forecastProduct(p: ProductHistory, input: Omit<DemandInput, "products">): ProductForecast {
  const { today, todayRemaining, days, seasonality: s } = input;
  const lv = estimateLevel(p, days, s);
  const perDay = lv.level * lv.trend;
  const ahead = Math.max(input.horizon, STOCK_LOOKAHEAD);
  const future = dayList(today, ahead);
  const all = future.map((d, i) => perDay * dayFactor(s, d) * (i === 0 ? todayRemaining : 1));
  const daily = all.slice(0, input.horizon);

  const week = sum(all.slice(0, 7));
  const spread = Z80 * lv.sigma * Math.sqrt(7);
  const stock = Math.max(0, p.stock);

  let runsOut: number | null = null;
  let cum = 0;
  for (let d = 0; d < ahead; d++) {
    cum += all[d];
    if (cum >= stock - 1e-9 && all[d] > 0) {
      runsOut = d;
      break;
    }
  }
  if (stock <= 0 && perDay > 0) runsOut = 0;

  const [next, following] = deliveries(today, p.supplier?.visitDays);
  const coverUntil = p.shelfLifeDays ? Math.min(following, next + p.shelfLifeDays) : following;
  const z = p.essential ? 1.645 : Z80;
  const safety = z * lv.sigma * Math.sqrt(coverUntil);
  const need = sum(all.slice(0, coverUntil)) + safety - stock;
  const pack = p.packSize > 0 ? p.packSize : 1;
  const packs = perDay > 0 && need > 0.05 * pack ? Math.ceil(need / pack - 1e-9) : 0;
  const qty = round2(packs * pack);

  const beforeNext = sum(all.slice(0, next));
  const missed = Math.max(0, beforeNext - stock);

  const coverDays = perDay > 0 ? stock / perDay : null;
  const keep = sum(all.slice(0, EXCESS_KEEP_DAYS));
  const extra = stock - keep;
  const isNew = p.firstStockedOn ? (Date.parse(today) - Date.parse(p.firstStockedOn)) / 86_400_000 < NEW_PRODUCT_DAYS : false;
  const excess = (coverDays === null ? stock > 0 && !isNew : coverDays > EXCESS_COVER_DAYS) && extra * p.costPaise >= EXCESS_MIN_PAISE
    ? { units: round2(extra), lockedPaise: Math.round(extra * p.costPaise) }
    : null;

  const status: Status = runsOut !== null && runsOut < next && perDay > 0 ? "out" : qty > 0 ? "order" : excess ? "excess" : "ok";
  return {
    id: p.id,
    name: p.name,
    unit: p.unit,
    category: p.category,
    essential: p.essential,
    supplier: p.supplier?.name ?? null,
    supplierId: p.supplier?.id ?? null,
    stock: p.stock,
    costPaise: p.costPaise,
    pricePaise: p.pricePaise,
    packSize: pack,
    perDay: round2(perDay),
    trend: round2(lv.trend),
    sigma: round2(lv.sigma),
    shelfLifeDays: p.shelfLifeDays,
    daily: daily.map(round2),
    week: { expected: round2(week), low: round2(Math.max(0, week - spread)), high: round2(week + spread) },
    coverDays: coverDays === null ? null : round2(coverDays),
    runsOutOn: runsOut === null ? null : addDays(today, runsOut),
    nextDelivery: p.supplier ? addDays(today, next) : null,
    followingDelivery: p.supplier ? addDays(today, following) : null,
    order: { qty, packs, costPaise: Math.round(qty * p.costPaise), safety: round2(safety) },
    shortfall: { units: round2(missed), profitPaise: Math.round(missed * Math.max(0, p.pricePaise - p.costPaise)) },
    excess,
    expiry: expiryRisk(p, today, all),
    status,
    emptyShelfDays: lv.emptyShelfDays,
  };
}

const URGENCY: Record<Status, number> = { out: 0, order: 1, excess: 2, ok: 3 };

export function forecastDemand(input: DemandInput) {
  const products = input.products.map((p) => forecastProduct(p, input));
  products.sort((a, b) => URGENCY[a.status] - URGENCY[b.status] || (a.runsOutOn ?? "9999").localeCompare(b.runsOutOn ?? "9999") || b.order.costPaise - a.order.costPaise || a.name.localeCompare(b.name));
  return {
    products,
    orderCostPaise: sum(products.map((p) => p.order.costPaise)),
    runningOut: products.filter((p) => p.status === "out").length,
    lockedPaise: sum(products.map((p) => p.excess?.lockedPaise ?? 0)),
    expiryPaise: sum(products.map((p) => p.expiry?.costPaise ?? 0)),
  };
}

export type DemandForecast = ReturnType<typeof forecastDemand>;

/**
 * Hides the last `holdout` days, forecasts them from what came before, and compares with what
 * actually sold, against the simple rule "same as the last week". Days when the shelf was empty
 * are not scored (the real demand on them is unknown). Returns weighted absolute % errors.
 */
export function backtest(days: string[], shopSales: number[], products: ProductHistory[], holdout = 14) {
  const cut = days.length - holdout;
  // Needs two weeks to learn from and two to check: a shop with less history has nothing to score yet.
  if (cut < holdout) return { wape: 0, naiveWape: 0, scored: 0, from: "", to: "" };
  const train = days.slice(0, cut);
  const seasonality = learnSeasonality(train, shopSales.slice(0, cut));
  let err = 0;
  let naiveErr = 0;
  let actual = 0;
  let scored = 0;
  for (const p of products) {
    const past: ProductHistory = {
      ...p,
      stock: p.opening[cut],
      sold: p.sold.slice(0, cut),
      received: p.received.slice(0, cut),
      opening: p.opening.slice(0, cut),
      receipts: [],
    };
    const f = forecastProduct(past, { today: days[cut], todayRemaining: 1, days: train, seasonality, horizon: holdout });
    const ok = shelfMask(p);
    for (let d = 0; d < holdout; d++) {
      const t = cut + d;
      const src = cut - 7 + (d % 7);
      if (!ok[t] || !ok[src]) continue;
      err += Math.abs(f.daily[d] - p.sold[t]);
      naiveErr += Math.abs(p.sold[src] - p.sold[t]);
      actual += p.sold[t];
      scored++;
    }
  }
  return { wape: actual ? err / actual : 0, naiveWape: actual ? naiveErr / actual : 0, scored, from: days[cut], to: days[days.length - 1] };
}

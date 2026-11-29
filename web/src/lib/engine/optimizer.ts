// "I have ₹10,000: what should I buy?" For every product, each number of packs is a choice with
// a cost and an expected value: the extra profit from sales it makes possible in the week after
// delivery, minus what it costs to have stock sitting (money tied up, expiry, slow months). An
// exact multiple-choice knapsack (dynamic programming over ₹10 steps) then picks the best mix
// within the budget. Pure functions; tested in scripts/check-engine.ts.

import { addDays } from "@/lib/time";
import type { ProductForecast } from "./demand";

/** Days of sales after delivery that one purchase is meant to cover. */
export const WEEK = 7;
/**
 * Running out of an essential (milk, atta, rice) also loses the customer's other shopping: each
 * unit sold instead of missed is worth this share of its price on top of its own margin.
 */
const ESSENTIAL_BONUS = 0.2;
/** A week's cost of money tied up in stock, per rupee. */
const MONEY_COST = 0.02;
/** Units beyond a month of sales: a quarter of their cost counted as lost (slow money, damage). */
const SLOW_STOCK_COST = 0.25;
const STEP_PAISE = 1000; // ₹10
const MAX_PACKS = 40;

export type Choice = {
  packs: number;
  qty: number;
  costPaise: number;
  /** Extra units expected to sell in the week thanks to this purchase. */
  extraSales: number;
  profitPaise: number;
  /** Essentials only: goodwill kept by not running out. */
  goodwillPaise: number;
  /** Expiry, slow stock and money tied up. */
  holdingPaise: number;
  valuePaise: number;
  /** Days of the week the shelf is expected to stay stocked. */
  daysStocked: number;
};

export type ProductOptions = {
  f: ProductForecast;
  /** Days from today until the delivery this purchase comes with. */
  arrival: number;
  /** Expected stock left when it arrives. */
  stockAtArrival: number;
  /** Days of sales the purchase should cover (shorter for milk and bread). */
  window: number;
  /** Choices worth considering, cheapest first; index 0 is "buy nothing". */
  choices: Choice[];
};

// Standard normal helpers (Abramowitz–Stegun erf).
const pdf = (z: number) => Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
function cdf(z: number) {
  const t = 1 / (1 + (0.3275911 * Math.abs(z)) / Math.SQRT2);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}
/** Expected sales when demand ~ Normal(mu, sd) and `stock` is on the shelf: E[min(D, stock)]. */
export function expectedSales(mu: number, sd: number, stock: number) {
  if (stock <= 0) return 0;
  if (sd <= 1e-9) return Math.min(mu, stock);
  const z = (stock - mu) / sd;
  return Math.max(0, mu - sd * (pdf(z) - z * (1 - cdf(z))));
}
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const round2 = (x: number) => Math.round(x * 100) / 100;

function offset(today: string, day: string | null) {
  return day ? Math.max(1, Math.round((Date.parse(day) - Date.parse(today)) / 86_400_000)) : 1;
}

/** The choices for one product. `f.daily` must reach at least 30 days ahead. */
export function productOptions(f: ProductForecast, today: string): ProductOptions {
  const arrival = offset(today, f.nextDelivery);
  const at = (d: number) => f.daily[d] ?? f.perDay;
  const range = (from: number, days: number) => sum(Array.from({ length: days }, (_, i) => at(from + i)));
  const stockAtArrival = Math.max(0, f.stock - range(0, arrival));
  const window = Math.min(WEEK, f.shelfLifeDays ?? WEEK);
  const mu = range(arrival, window);
  const sd = f.sigma * Math.sqrt(window);
  const month = range(arrival, 30);
  const shelf = f.shelfLifeDays ? { mu: range(arrival, f.shelfLifeDays), sd: f.sigma * Math.sqrt(f.shelfLifeDays) } : null;
  const margin = Math.max(0, f.pricePaise - f.costPaise);
  const base = expectedSales(mu, sd, stockAtArrival);
  const leftover = (s: number) => (shelf ? s - expectedSales(shelf.mu, shelf.sd, s) : 0);
  const stockedDays = (s: number) => {
    let cum = 0;
    let n = 0;
    for (let d = 0; d < window; d++) {
      cum += at(arrival + d);
      if (cum <= s + 1e-9) n++;
    }
    return n;
  };

  const none: Choice = { packs: 0, qty: 0, costPaise: 0, extraSales: 0, profitPaise: 0, goodwillPaise: 0, holdingPaise: 0, valuePaise: 0, daysStocked: stockedDays(stockAtArrival) };
  const choices: Choice[] = [none];
  if (!f.supplierId || f.perDay <= 0 || margin <= 0) return { f, arrival, stockAtArrival, window, choices };

  const pack = f.packSize > 0 ? f.packSize : 1;
  const enough = mu + 2.5 * sd;
  const maxPacks = Math.min(MAX_PACKS, Math.max(1, Math.ceil((enough - stockAtArrival) / pack)));
  let best = 0;
  for (let k = 1; k <= maxPacks; k++) {
    const qty = round2(k * pack);
    const s = stockAtArrival + qty;
    const extraSales = expectedSales(mu, sd, s) - base;
    const profit = extraSales * margin;
    const goodwill = f.essential ? extraSales * f.pricePaise * ESSENTIAL_BONUS : 0;
    const waste = (leftover(s) - leftover(stockAtArrival)) * f.costPaise;
    const slow = shelf ? 0 : (Math.max(0, s - month) - Math.max(0, stockAtArrival - month)) * f.costPaise * SLOW_STOCK_COST;
    const cost = Math.round(qty * f.costPaise);
    const holding = waste + slow + cost * MONEY_COST;
    const value = profit + goodwill - holding;
    // A bigger order that adds no value is never worth its extra cost.
    if (value <= best + 1) continue;
    best = value;
    choices.push({
      packs: k,
      qty,
      costPaise: cost,
      extraSales: round2(extraSales),
      profitPaise: Math.round(profit),
      goodwillPaise: Math.round(goodwill),
      holdingPaise: Math.round(holding),
      valuePaise: Math.round(value),
      daysStocked: stockedDays(s),
    });
  }
  return { f, arrival, stockAtArrival, window, choices };
}

export const buildOptions = (products: ProductForecast[], today: string) => products.map((f) => productOptions(f, today));

export type BasketLine = Choice & {
  id: string;
  name: string;
  unit: string;
  packSize: number;
  supplierId: string;
  supplier: string;
  essential: boolean;
  deliveryOn: string;
  stockAtArrival: number;
  /** Days of the week stocked without this purchase. */
  daysStockedWithout: number;
};

export type Basket = { lines: BasketLine[]; costPaise: number; valuePaise: number; profitPaise: number; extraSales: number };

function basketOf(options: ProductOptions[], picks: number[], today: string): Basket {
  const lines: BasketLine[] = [];
  options.forEach((o, i) => {
    const c = o.choices[picks[i]];
    if (!c || c.packs === 0) return;
    lines.push({
      ...c,
      id: o.f.id,
      name: o.f.name,
      unit: o.f.unit,
      packSize: o.f.packSize,
      supplierId: o.f.supplierId!,
      supplier: o.f.supplier!,
      essential: o.f.essential,
      deliveryOn: addDays(today, o.arrival),
      stockAtArrival: round2(o.stockAtArrival),
      daysStockedWithout: o.choices[0].daysStocked,
    });
  });
  lines.sort((a, b) => b.valuePaise / b.costPaise - a.valuePaise / a.costPaise);
  return {
    lines,
    costPaise: sum(lines.map((l) => l.costPaise)),
    valuePaise: sum(lines.map((l) => l.valuePaise)),
    profitPaise: sum(lines.map((l) => l.profitPaise)),
    extraSales: sum(lines.map((l) => l.extraSales)),
  };
}

/** The best basket with no budget limit: each product at its most valuable quantity. */
export function idealBasket(options: ProductOptions[], today: string): Basket {
  return basketOf(options, options.map((o) => o.choices.length - 1), today);
}

/** The most valuable basket costing at most `budgetPaise` (exact, in ₹10 steps). */
export function bestBasket(options: ProductOptions[], budgetPaise: number, today: string): Basket {
  const ideal = idealBasket(options, today);
  if (budgetPaise >= ideal.costPaise) return ideal;
  const B = Math.max(0, Math.floor(budgetPaise / STEP_PAISE));
  const units = (c: Choice) => Math.ceil(c.costPaise / STEP_PAISE);
  let best = new Float64Array(B + 1);
  const pick: Uint8Array[] = [];
  for (const o of options) {
    const next = Float64Array.from(best);
    const choice = new Uint8Array(B + 1);
    for (let k = 1; k < o.choices.length; k++) {
      const c = units(o.choices[k]);
      const v = o.choices[k].valuePaise;
      for (let b = c; b <= B; b++) {
        const cand = best[b - c] + v;
        if (cand > next[b] + 1e-9) {
          next[b] = cand;
          choice[b] = k;
        }
      }
    }
    pick.push(choice);
    best = next;
  }
  const picks = new Array<number>(options.length).fill(0);
  let b = B;
  for (let i = options.length - 1; i >= 0; i--) {
    const k = pick[i][b];
    picks[i] = k;
    if (k) b -= units(options[i].choices[k]);
  }
  return basketOf(options, picks, today);
}

/** Each supplier's share of a basket, in paise (for the cash projection). */
export function basketBySupplier(basket: Basket) {
  const out = new Map<string, number>();
  for (const l of basket.lines) out.set(l.supplierId, (out.get(l.supplierId) ?? 0) + l.costPaise);
  return out;
}

export type Dropped = { id: string; name: string; reason: string; costPaise: number; valuePaise: number };

/**
 * What the ideal basket has that this one doesn't, and products deliberately not bought. `asked` is the
 * basket the budget alone would buy: what it has and this one doesn't was cut to keep cash for bills.
 */
export function droppedFrom(basket: Basket, ideal: Basket, options: ProductOptions[], asked?: Basket): Dropped[] {
  const got = new Map(basket.lines.map((l) => [l.id, l]));
  const wanted = new Map((asked?.lines ?? []).map((l) => [l.id, l.packs]));
  const out: Dropped[] = [];
  for (const l of ideal.lines) {
    const have = got.get(l.id);
    if (have && have.packs >= l.packs) continue;
    const less = have ? `${have.packs} of ${l.packs} packs` : "left out";
    const forCash = (wanted.get(l.id) ?? 0) > (have?.packs ?? 0);
    out.push({ id: l.id, name: l.name, reason: forCash ? `Cash is needed for bills first (${less})` : `Less profit per rupee (${less})`, costPaise: l.costPaise - (have?.costPaise ?? 0), valuePaise: l.valuePaise - (have?.valuePaise ?? 0) });
  }
  for (const o of options) {
    if (o.f.excess) out.push({ id: o.f.id, name: o.f.name, reason: `Too much stock already (${o.f.coverDays === null ? "not selling" : `${Math.round(o.f.coverDays)} days`})`, costPaise: 0, valuePaise: 0 });
  }
  return out;
}

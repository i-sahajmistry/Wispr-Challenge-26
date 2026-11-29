import "server-only";
import { addDays, clockNow } from "@/lib/time";
import { projectCash, type CashInput, type CashProjection } from "./cashflow";
import { cashInputFor, demandFor, loadShop, type Shop } from "./forecast";
import { basketBySupplier, bestBasket, buildOptions, droppedFrom, idealBasket, type Basket } from "./optimizer";

// The purchase plan: the best basket for a budget, checked against the cash forecast so buying
// it never leaves the shop short of its safety cushion until the order's bills are paid.

const STEP = 50_000; // budgets in ₹500 steps

/** The optimizer and cash checks for one shop, shared by the plan and the what-if simulator. */
export function planner(shop: Shop) {
  const demand = demandFor(shop, 30);
  const options = buildOptions(demand.products, shop.today);
  const ideal = idealBasket(options, shop.today);
  const creditOf = new Map(shop.history.filter((p) => p.supplier).map((p) => [p.supplier!.id, p.supplier!.creditDays]));
  // Check cash until the last bill from this order is paid: delivery day + that supplier's credit.
  const horizon = Math.min(30, 1 + Math.max(7, ...options.filter((o) => o.f.supplierId).map((o) => o.arrival + (creditOf.get(o.f.supplierId!) ?? 0))));
  const solve = (budget: number) => bestBasket(options, budget, shop.today);
  const inputWith = (basket: Basket): CashInput => cashInputFor(shop, demand, horizon, basketBySupplier(basket));
  const bufferPaise = inputWith(solve(0)).bufferPaise;

  /**
   * The lowest balance a purchase may leave: the cushion, or, when cash already dips below it before
   * buying anything (rent day, say), that dip. Buying then must not make the worst night worse, so goods
   * on credit that are paid for after the dip can still be ordered.
   */
  const floorFor = (cashWith: (b: Basket) => CashProjection) => Math.min(bufferPaise, cashWith(solve(0)).lowest.paise);

  /** The most the shop can spend and still keep `floor` every night (more spend never helps cash). */
  function safeBudget(cashWith: (b: Basket) => CashProjection, floor = floorFor(cashWith)) {
    const ok = (b: Basket) => cashWith(b).lowest.paise >= floor;
    if (!ok(solve(0))) return 0;
    const top = Math.ceil(ideal.costPaise / STEP);
    if (ok(ideal)) return ideal.costPaise;
    let lo = 0;
    let hi = top;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (ok(solve(mid * STEP))) lo = mid;
      else hi = mid - 1;
    }
    // A bigger budget can be safe when a cheaper one isn't (goods on credit, paid after the dip): also trim
    // baskets for the ideal budget and steps 20% smaller, and keep the dearest one that holds the floor.
    let best = lo * STEP;
    for (let budget = ideal.costPaise; budget > best && budget >= 2 * STEP; budget = Math.floor(budget * 0.8)) {
      const cut = cutDown(budget, cashWith, floor);
      if (cut.cash.lowest.paise >= floor) best = Math.max(best, Math.floor(cut.basket.costPaise / STEP) * STEP);
    }
    return best;
  }

  /** The best basket for `budget`, trimmed by the shortfall a few times while cash would dip below `floor`. */
  function cutDown(budget: number, cashWith: (b: Basket) => CashProjection, floor: number) {
    let basket = solve(budget);
    let cash = cashWith(basket);
    let spend = budget;
    for (let round = 0; round < 5 && cash.lowest.paise < floor && spend > 0; round++) {
      spend = Math.max(0, Math.min(spend, basket.costPaise) - (floor - cash.lowest.paise));
      basket = solve(spend);
      cash = cashWith(basket);
    }
    return { basket, cash };
  }

  /** The best basket for `budget`, cut down (a few rounds, then to the safe budget) if cash would dip below `floor`. */
  function fit(budget: number, cashWith: (b: Basket) => CashProjection, safe: number, floor = floorFor(cashWith)) {
    const asked = solve(budget);
    const askedCash = cashWith(asked);
    let { basket, cash } = cutDown(budget, cashWith, floor);
    if (cash.lowest.paise < floor && basket.costPaise > safe) {
      basket = solve(safe);
      cash = cashWith(basket);
    }
    // Trimming a big budget can undershoot: a bigger budget never buys less than the safe budget does.
    if (budget >= safe && basket.costPaise < safe) {
      const atSafe = solve(safe);
      const safeCash = cashWith(atSafe);
      if (safeCash.lowest.paise >= floor && atSafe.valuePaise > basket.valuePaise) {
        basket = atSafe;
        cash = safeCash;
      }
    }
    return { asked, askedCash, basket, cash };
  }

  /** A basket's orders grouped by supplier, with delivery and payment dates. */
  function bySupplier(basket: Basket) {
    const out = new Map<string, { supplier: string; deliveryOn: string; creditDays: number; paysOn: string; costPaise: number; lines: Basket["lines"] }>();
    for (const l of basket.lines) {
      const credit = creditOf.get(l.supplierId) ?? 0;
      const g = out.get(l.supplierId) ?? { supplier: l.supplier, deliveryOn: l.deliveryOn, creditDays: credit, paysOn: addDays(l.deliveryOn, credit), costPaise: 0, lines: [] };
      g.costPaise += l.costPaise;
      g.lines.push(l);
      out.set(l.supplierId, g);
    }
    return [...out.values()].sort((a, b) => a.deliveryOn.localeCompare(b.deliveryOn));
  }

  return { demand, options, ideal, horizon, bufferPaise, solve, inputWith, floorFor, safeBudget, fit, bySupplier };
}

export const cashPoints = (cash: CashProjection) => cash.days.map((d) => ({ day: d.day, closingPaise: d.closingPaise, lowClosingPaise: d.lowClosingPaise, events: d.events }));

export async function getPlan(askedPaise: number | null, now = clockNow()) {
  const shop: Shop = await loadShop(now);
  const p = planner(shop);
  const cashWith = (basket: Basket): CashProjection => projectCash(p.inputWith(basket));
  const baseline = cashWith(p.solve(0));
  const safe = p.safeBudget(cashWith);
  const budget = askedPaise ?? safe;
  const { asked, askedCash, basket, cash } = p.fit(budget, cashWith, safe);

  return {
    today: shop.today,
    cashNowPaise: shop.balances.cash + shop.balances.bank,
    budgetPaise: budget,
    asked: askedPaise !== null,
    safePaise: safe,
    bufferPaise: p.bufferPaise,
    ideal: p.ideal,
    basket,
    /** The asked basket was cut down to keep the cushion. */
    cut: basket.costPaise < asked.costPaise ? { askedCostPaise: asked.costPaise, lowest: askedCash.lowest } : null,
    suppliers: p.bySupplier(basket),
    dropped: droppedFrom(basket, p.ideal, p.options, asked),
    cash: { lowest: cash.lowest, crunch: cash.crunch, days: cashPoints(cash) },
    baseline: { lowest: baseline.lowest },
    horizonDays: p.horizon,
  };
}

export type Plan = Awaited<ReturnType<typeof getPlan>>;

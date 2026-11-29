import "server-only";
import { addDays } from "@/lib/time";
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

  /** The most the shop can spend and still keep its cushion every night (more spend never helps cash). */
  function safeBudget(cashWith: (b: Basket) => CashProjection) {
    const ok = (b: Basket) => cashWith(b).lowest.paise >= bufferPaise;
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
    return lo * STEP;
  }

  /** The best basket for `budget`, cut down (a few rounds, then to the safe budget) if cash would dip below the cushion. */
  function fit(budget: number, cashWith: (b: Basket) => CashProjection, safe: number) {
    const asked = solve(budget);
    const askedCash = cashWith(asked);
    let basket = asked;
    let cash = askedCash;
    let spend = budget;
    for (let round = 0; round < 5 && cash.lowest.paise < bufferPaise && spend > 0; round++) {
      spend = Math.max(0, Math.min(spend, basket.costPaise) - (bufferPaise - cash.lowest.paise));
      basket = solve(spend);
      cash = cashWith(basket);
    }
    if (cash.lowest.paise < bufferPaise && basket.costPaise > safe) {
      basket = solve(safe);
      cash = cashWith(basket);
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

  return { demand, options, ideal, horizon, bufferPaise, solve, inputWith, safeBudget, fit, bySupplier };
}

export const cashPoints = (cash: CashProjection) => cash.days.map((d) => ({ day: d.day, closingPaise: d.closingPaise, lowClosingPaise: d.lowClosingPaise, events: d.events }));

export async function getPlan(askedPaise: number | null, now = new Date()) {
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
    dropped: droppedFrom(basket, p.ideal, p.options),
    cash: { lowest: cash.lowest, crunch: cash.crunch, days: cashPoints(cash) },
    baseline: { lowest: baseline.lowest },
    horizonDays: p.horizon,
  };
}

export type Plan = Awaited<ReturnType<typeof getPlan>>;

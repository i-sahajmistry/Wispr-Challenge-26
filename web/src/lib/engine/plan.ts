import "server-only";
import { addDays } from "@/lib/time";
import { projectCash, type CashProjection } from "./cashflow";
import { cashInputFor, demandFor, loadShop, type Shop } from "./forecast";
import { basketBySupplier, bestBasket, buildOptions, droppedFrom, idealBasket, type Basket } from "./optimizer";

// The purchase plan: the best basket for a budget, checked against the cash forecast so buying
// it never leaves the shop short of its safety cushion over the next two weeks.

const STEP = 50_000; // budgets in ₹500 steps

export async function getPlan(askedPaise: number | null, now = new Date()) {
  const shop: Shop = await loadShop(now);
  const demand = demandFor(shop, 30);
  const options = buildOptions(demand.products, shop.today);
  const ideal = idealBasket(options, shop.today);
  // Check cash until the last bill from this order is paid: delivery day + that supplier's credit.
  const horizon = Math.min(30, 1 + Math.max(7, ...options.filter((o) => o.f.supplierId).map((o) => o.arrival + (shop.history.find((p) => p.id === o.f.id)?.supplier?.creditDays ?? 0))));
  const solve = (budget: number) => bestBasket(options, budget, shop.today);
  const cashWith = (basket: Basket): CashProjection => projectCash(cashInputFor(shop, demand, horizon, basketBySupplier(basket)));

  const empty = solve(0);
  const baseline = cashWith(empty);
  const buffer = baseline.bufferPaise;
  const safeFor = (basket: Basket) => cashWith(basket).lowest.paise >= buffer;

  // The most the shop can spend and still keep its cushion every night (more spend never helps cash).
  let safe = 0;
  if (safeFor(empty)) {
    let lo = 0;
    let hi = Math.ceil(ideal.costPaise / STEP);
    if (safeFor(ideal)) lo = hi;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (safeFor(solve(mid * STEP))) lo = mid;
      else hi = mid - 1;
    }
    safe = lo === Math.ceil(ideal.costPaise / STEP) ? ideal.costPaise : lo * STEP;
  }

  const budget = askedPaise ?? safe;
  const asked = solve(budget);
  const askedCash = cashWith(asked);

  // Too much for the cash? Cut the budget by the gap and solve again (a few rounds).
  let basket = asked;
  let cash = askedCash;
  let spend = budget;
  for (let round = 0; round < 5 && cash.lowest.paise < buffer && spend > 0; round++) {
    spend = Math.max(0, Math.min(spend, basket.costPaise) - (buffer - cash.lowest.paise));
    basket = solve(spend);
    cash = cashWith(basket);
  }
  if (cash.lowest.paise < buffer && basket.costPaise > safe) {
    basket = solve(safe);
    cash = cashWith(basket);
  }

  const bySupplier = new Map<string, { supplier: string; deliveryOn: string; creditDays: number; paysOn: string; costPaise: number; lines: Basket["lines"] }>();
  const creditOf = new Map(shop.history.filter((p) => p.supplier).map((p) => [p.supplier!.id, p.supplier!.creditDays]));
  for (const l of basket.lines) {
    const credit = creditOf.get(l.supplierId) ?? 0;
    const g = bySupplier.get(l.supplierId) ?? { supplier: l.supplier, deliveryOn: l.deliveryOn, creditDays: credit, paysOn: addDays(l.deliveryOn, credit), costPaise: 0, lines: [] };
    g.costPaise += l.costPaise;
    g.lines.push(l);
    bySupplier.set(l.supplierId, g);
  }

  return {
    today: shop.today,
    cashNowPaise: shop.balances.cash + shop.balances.bank,
    budgetPaise: budget,
    asked: askedPaise !== null,
    safePaise: safe,
    bufferPaise: buffer,
    ideal,
    basket,
    /** The asked basket was cut down to keep the cushion. */
    cut: basket.costPaise < asked.costPaise ? { askedCostPaise: asked.costPaise, lowest: askedCash.lowest } : null,
    suppliers: [...bySupplier.values()].sort((a, b) => a.deliveryOn.localeCompare(b.deliveryOn)),
    dropped: droppedFrom(basket, ideal, options),
    cash: { lowest: cash.lowest, crunch: cash.crunch, days: cash.days.map((d) => ({ day: d.day, closingPaise: d.closingPaise, lowClosingPaise: d.lowClosingPaise, events: d.events })) },
    baseline: { lowest: baseline.lowest },
    horizonDays: horizon,
  };
}

export type Plan = Awaited<ReturnType<typeof getPlan>>;

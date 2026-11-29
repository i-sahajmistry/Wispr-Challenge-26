import "server-only";
import { projectCash, type CashProjection } from "./cashflow";
import { loadShop } from "./forecast";
import { droppedFrom, type Basket } from "./optimizer";
import { cashPoints, planner } from "./plan";
import { applyScenario, collectionCalls, verdictOf, withCalls, type Scenario } from "./scenario";

// "What if Sharma asks for ₹8,000 tomorrow?" The shop's plan (a purchase basket) is run through the
// cash projection with and without the surprise; Recover then finds whom to call for udhaar and
// re-plans the purchase so the cushion holds.

export async function getSimulation(budgetPaise: number | null, scenario: Scenario, recover: boolean, now = new Date()) {
  const shop = await loadShop(now);
  const p = planner(shop);
  const ids = shop.customers.map((c) => c.id);
  const before = (b: Basket): CashProjection => projectCash(p.inputWith(b));
  const after = (b: Basket): CashProjection => projectCash(applyScenario(p.inputWith(b), scenario, ids));

  // The plan the owner had: a budget (or the safe one), fitted to the cash as usual.
  const safe = p.safeBudget(before);
  const budget = budgetPaise ?? safe;
  const planned = p.fit(budget, before, safe).basket;
  const baseCash = before(planned);
  const shockCash = after(planned);

  let recovery = null;
  if (recover) {
    const gap = p.bufferPaise - shockCash.lowest.paise;
    const calls = collectionCalls(shop.customers, gap, scenario.late?.customerId);
    const fixed = (b: Basket): CashProjection => projectCash(withCalls(applyScenario(p.inputWith(b), scenario, ids), calls, ids));
    const safeAfter = p.safeBudget(fixed);
    const basket = safeAfter >= planned.costPaise ? planned : p.solve(Math.min(budget, safeAfter));
    const cash = fixed(basket);
    recovery = {
      calls,
      expectPaise: calls.reduce((s, c) => s + c.expectPaise, 0),
      basket,
      suppliers: p.bySupplier(basket),
      /** What moves to a later order (or is bought less). */
      delayed: droppedFrom(basket, planned, p.options).filter((d) => d.costPaise > 0),
      cash: { lowest: cash.lowest, crunch: cash.crunch, verdict: verdictOf(cash), days: cashPoints(cash) },
      /** Lowest balance after recovering minus lowest after the surprise. */
      preservedPaise: cash.lowest.paise - shockCash.lowest.paise,
    };
  }

  return {
    today: shop.today,
    cashNowPaise: shop.balances.cash + shop.balances.bank,
    horizonDays: p.horizon,
    bufferPaise: p.bufferPaise,
    budgetPaise: budget,
    safePaise: safe,
    planned: { costPaise: planned.costPaise, profitPaise: planned.profitPaise, items: planned.lines.length },
    suppliers: [...new Set(shop.history.filter((h) => h.supplier).map((h) => h.supplier!.name))].sort(),
    customers: shop.customers.filter((c) => c.owedPaise > 0).sort((a, b) => b.owedPaise - a.owedPaise).map((c) => ({ id: c.id, name: c.name, owedPaise: c.owedPaise, late: c.late })),
    before: { lowest: baseCash.lowest, crunch: baseCash.crunch, verdict: verdictOf(baseCash), days: cashPoints(baseCash) },
    after: { lowest: shockCash.lowest, crunch: shockCash.crunch, verdict: verdictOf(shockCash), days: cashPoints(shockCash), shortDays: shockCash.shortDays },
    recovery,
  };
}

export type Simulation = Awaited<ReturnType<typeof getSimulation>>;

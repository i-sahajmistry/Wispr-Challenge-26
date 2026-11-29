import "server-only";
import { projectCash, type CashProjection } from "./cashflow";
import { loadShop } from "./forecast";
import { droppedFrom, type Basket } from "./optimizer";
import { cashPoints, planner } from "./plan";
import { addDays } from "@/lib/time";
import { cashInputFor } from "./forecast";
import { applyScenario, collectionCalls, offerValue, verdictOf, withCalls, withOffer, type Scenario } from "./scenario";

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
    /** The plans and cash inputs behind the numbers, so they can be run through the Monte Carlo too. */
    runs: { planned, beforeInput: p.inputWith(planned), afterInput: applyScenario(p.inputWith(planned), scenario, ids), recoveryBasket: recovery?.basket ?? null, recoveryInput: recovery ? withCalls(applyScenario(p.inputWith(recovery.basket), scenario, ids), recovery.calls, ids) : null },
  };
}

export type Simulation = Awaited<ReturnType<typeof getSimulation>>;

const OFFER_STEP = 50_000; // partial orders in ₹500 steps

/**
 * "Distributor ₹20,000 ka maal 10% chhoot pe de raha hai, lun?" Goods that would sell within a
 * month replace the usual orders (the discount is real saving); the rest is extra stock that ties
 * up cash. Checked against the cash forecast; if the full offer is too much, the largest part that
 * keeps the cushion is suggested.
 */
export async function getOfferCheck(supplierName: string | null, listPaise: number, discountPct: number, now = new Date()) {
  const shop = await loadShop(now);
  const p = planner(shop);
  const supplier = supplierName ? shop.history.find((h) => h.supplier && h.supplier.name === supplierName)?.supplier ?? null : null;
  // Goods the offer could cover: what will sell in the next 30 days beyond today's stock.
  const covers = new Map<string, number>();
  for (const f of p.demand.products) {
    if (!f.supplier || (supplier && f.supplierId !== supplier.id)) continue;
    const need = Math.max(0, f.daily.slice(0, 30).reduce((a, b) => a + b, 0) - Math.max(0, f.stock));
    covers.set(f.supplier, (covers.get(f.supplier) ?? 0) + need * f.costPaise);
  }
  const usefulPaise = Math.round([...covers.values()].reduce((a, b) => a + b, 0));
  const credit = supplier?.creditDays ?? 0;
  const base = cashInputFor(shop, p.demand, p.horizon);
  const inputFor = (list: number) => {
    const v = offerValue(list, discountPct, usefulPaise);
    const share = usefulPaise > 0 ? v.usefulPaise / usefulPaise : 0;
    const scaled = new Map([...covers].map(([k, x]) => [k, Math.round(x * share)]));
    return withOffer(base, { on: addDays(shop.today, 1 + credit), title: `${supplierName ?? "Distributor"} offer`, amountPaise: v.payPaise }, scaled);
  };
  const cashFor = (list: number) => projectCash(inputFor(list));
  const before = projectCash(base);
  const full = offerValue(listPaise, discountPct, usefulPaise);
  const fullCash = cashFor(listPaise);
  // The largest part (₹500 steps, no more than will sell in a month) that keeps the cushion.
  let part = 0;
  const cap = Math.floor(Math.min(listPaise, usefulPaise) / OFFER_STEP);
  let lo = 0;
  let hi = cap;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (cashFor(mid * OFFER_STEP).lowest.paise >= p.bufferPaise) lo = mid;
    else hi = mid - 1;
  }
  part = lo * OFFER_STEP;
  const fullOk = fullCash.lowest.paise >= p.bufferPaise;
  const verdict = full.gainPaise <= 0 ? "skip" : fullOk ? "take" : part >= 100_000 ? "part" : "skip";
  const partValue = offerValue(part, discountPct, usefulPaise);
  return {
    today: shop.today,
    supplier: supplier?.name ?? supplierName,
    creditDays: credit,
    bufferPaise: p.bufferPaise,
    listPaise,
    discountPct,
    full,
    usefulPaise,
    verdict: verdict as "take" | "part" | "skip",
    part: { listPaise: part, ...partValue, lowest: part ? cashFor(part).lowest : before.lowest, days: cashPoints(part ? cashFor(part) : before) },
    before: { lowest: before.lowest, days: cashPoints(before) },
    after: { lowest: fullCash.lowest, crunch: fullCash.crunch, days: cashPoints(fullCash) },
    /** The cash inputs behind the numbers (for the Monte Carlo) and which supplier the offer is from. */
    runs: { base, full: inputFor(listPaise), part: inputFor(part), supplierId: supplier?.id ?? null, usefulOf: (list: number) => offerValue(list, discountPct, usefulPaise).usefulPaise, usefulTotalPaise: usefulPaise },
  };
}

export type OfferCheck = Awaited<ReturnType<typeof getOfferCheck>>;

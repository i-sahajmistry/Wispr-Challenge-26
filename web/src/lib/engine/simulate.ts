import "server-only";
import { projectCash, type CashInput, type CashProjection } from "./cashflow";
import { loadShop } from "./forecast";
import { droppedFrom, type Basket } from "./optimizer";
import { cashPoints, planner } from "./plan";
import { addDays, clockNow } from "@/lib/time";
import { cashInputFor } from "./forecast";
import { applyScenario, collectionCalls, offerValue, verdictOf, withCalls, withOffer, type Scenario } from "./scenario";

// "What if Sharma asks for ₹8,000 tomorrow?" The shop's plan (a purchase basket) is run through the
// cash projection with and without the surprise; Recover then finds whom to call for udhaar and
// re-plans the purchase so the cushion holds.

export async function getSimulation(budgetPaise: number | null, scenario: Scenario, recover: boolean, now = clockNow()) {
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
  let recoveryInput: ((b: Basket) => CashInput) | null = null;
  if (recover) {
    // Back to where the shop stood before the surprise: its cushion, or its existing low point if that was already under it.
    const floor = Math.min(p.bufferPaise, baseCash.lowest.paise);
    const gap = floor - shockCash.lowest.paise;
    const calls = collectionCalls(shop.customers, gap, scenario.late?.customerIds);
    const called = (input: CashInput) => withCalls(input, calls, ids);
    // Calls not enough: ask the supplier to take part now and the rest on a later day the cash can carry.
    const split = scenario.supplier ? splitPayment(scenario, floor, p.horizon, shop.today, (sc, restOn, rest) => projectCash(called(withRest(applyScenario(p.inputWith(planned), sc, ids), restOn, rest, scenario.supplier!.name))), projectCash(called(applyScenario(p.inputWith(planned), scenario, ids)))) : null;
    const input = (b: Basket): CashInput => {
      if (!split) return called(applyScenario(p.inputWith(b), scenario, ids));
      const sc = { ...scenario, supplier: { ...scenario.supplier!, amountPaise: split.nowPaise } };
      return called(withRest(applyScenario(p.inputWith(b), sc, ids), split.restOn, split.restPaise, scenario.supplier!.name));
    };
    recoveryInput = input;
    const fixed = (b: Basket): CashProjection => projectCash(input(b));
    const safeAfter = p.safeBudget(fixed, floor);
    const basket = safeAfter >= planned.costPaise ? planned : p.solve(Math.min(budget, safeAfter));
    const cash = fixed(basket);
    recovery = {
      calls,
      expectPaise: calls.reduce((s, c) => s + c.expectPaise, 0),
      /** Part of the supplier's demand paid now, the rest later (null when the calls cover it). */
      split,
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
    runs: { planned, beforeInput: p.inputWith(planned), afterInput: applyScenario(p.inputWith(planned), scenario, ids), recoveryBasket: recovery?.basket ?? null, recoveryInput: recovery && recoveryInput ? recoveryInput(recovery.basket) : null },
  };
}

export type Simulation = Awaited<ReturnType<typeof getSimulation>>;

const SPLIT_STEP = 50_000; // ₹500

/** The rest of a supplier's demand, paid on a later day. */
function withRest(input: CashInput, on: string, restPaise: number, name: string): CashInput {
  if (restPaise <= 0) return input;
  return { ...input, extraOut: [...(input.extraOut ?? []), { on, title: `${name} (rest)`, amountPaise: restPaise, kind: "supplier" }] };
}

/**
 * When udhaar calls can't cover a supplier's demand: the most that can be paid on the day asked, and the
 * earliest later day for the rest, keeping cash at or above `floor` every night. If no split keeps the
 * floor, the one with the highest low point (paying more now on a tie).
 */
function splitPayment(
  scenario: Scenario,
  floor: number,
  horizon: number,
  today: string,
  cashWith: (sc: Scenario, restOn: string, restPaise: number) => CashProjection,
  whole: CashProjection,
) {
  const ask = scenario.supplier!;
  if (whole.lowest.paise >= floor) return null;
  let best: { nowPaise: number; restPaise: number; restOn: string; lowest: number } | null = null;
  for (let now = Math.floor((ask.amountPaise - 1) / SPLIT_STEP) * SPLIT_STEP; now >= 0; now -= SPLIT_STEP) {
    for (let d = ask.inDays + 1; d < horizon; d++) {
      const restOn = addDays(today, d);
      const lowest = cashWith({ ...scenario, supplier: { ...ask, amountPaise: now } }, restOn, ask.amountPaise - now).lowest.paise;
      if (lowest >= floor) return { nowPaise: now, restPaise: ask.amountPaise - now, restOn };
      if (!best || lowest > best.lowest) best = { nowPaise: now, restPaise: ask.amountPaise - now, restOn, lowest };
    }
  }
  return best && best.lowest > whole.lowest.paise ? { nowPaise: best.nowPaise, restPaise: best.restPaise, restOn: best.restOn } : null;
}

const OFFER_STEP = 50_000; // partial orders in ₹500 steps

/**
 * "Distributor ₹20,000 ka maal 10% chhoot pe de raha hai, lun?" Goods that would sell within a
 * month replace the usual orders (the discount is real saving); the rest is extra stock that ties
 * up cash. Checked against the cash forecast; if the full offer is too much, the largest part that
 * keeps the cushion is suggested.
 */
export async function getOfferCheck(supplierName: string | null, listPaise: number, discountPct: number, now = clockNow()) {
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

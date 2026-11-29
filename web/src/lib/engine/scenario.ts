// What-if shocks applied to the cash projection's inputs, and the udhaar calls that help recover.
// Pure functions; tested in scripts/check-engine.ts.

import { addDays } from "@/lib/time";
import type { CashInput, CashProjection } from "./cashflow";
import { weekdayOf } from "./seasonality";

export type Scenario = {
  /** A supplier wants money early: open bills move up to that day, anything beyond is extra. */
  supplier?: { name: string; amountPaise: number; inDays: number };
  /** Udhaar comes in late: nobody (or one customer) pays back for this many days. */
  late?: { days: number; /** Only these customers pay late (else everyone). */ customerIds?: string[] };
  /** Sales fall by this share (0.2 = 20% less). */
  salesDown?: number;
  /** Money taken out today (ghar kharch, a family need). */
  withdrawalPaise?: number;
};

export const isEmpty = (s: Scenario) => !s.supplier && !s.late && !s.salesDown && !s.withdrawalPaise;

export function applyScenario(input: CashInput, s: Scenario, customerIds: string[]): CashInput {
  let bills = input.bills;
  const extraOut = [...(input.extraOut ?? [])];
  if (s.supplier && s.supplier.amountPaise > 0) {
    const on = addDays(input.today, s.supplier.inDays);
    let left = s.supplier.amountPaise;
    // Bills from this supplier due after that day are paid early instead (soonest first).
    bills = [...input.bills]
      .sort((a, b) => a.on.localeCompare(b.on))
      .flatMap((b) => {
        if (b.title !== s.supplier!.name || b.on <= on || left <= 0) return [b];
        const early = Math.min(left, b.amountPaise);
        left -= early;
        return [{ ...b, on, title: `${b.title} (asked early)`, amountPaise: early }, ...(b.amountPaise > early ? [{ ...b, amountPaise: b.amountPaise - early }] : [])];
      });
    if (left > 0) extraOut.push({ on, title: `${s.supplier.name} (asked for money)`, amountPaise: left, kind: "supplier" });
  }
  if (s.withdrawalPaise) extraOut.push({ on: input.today, title: "Money taken out", amountPaise: s.withdrawalPaise, kind: "owner" });
  const customers = s.late
    ? input.customers.map((c, k) => (s.late!.customerIds?.length && !s.late!.customerIds.includes(customerIds[k]) ? c : { ...c, holdDays: s.late!.days }))
    : input.customers;
  return {
    ...input,
    bills,
    extraOut,
    customers,
    salesPerDayPaise: input.salesPerDayPaise * (1 - (s.salesDown ?? 0)),
  };
}

export type Call = { id: string; name: string; owedPaise: number; askPaise: number; expectPaise: number; late: boolean };

/** Chance a call brings the money in within a day: regular payers often do, late ones less often. */
const PAYS = { regular: 0.6, late: 0.35 };

/**
 * Whom to call for udhaar, most expected money first, until the expected total covers `gapPaise`
 * (at most five calls). Customers the scenario says will pay late are skipped.
 */
export function collectionCalls(customers: { id: string; name: string; owedPaise: number; late: boolean }[], gapPaise: number, skip: string[] = []): Call[] {
  if (gapPaise <= 0) return [];
  const ranked = customers
    .filter((c) => !skip.includes(c.id) && c.owedPaise >= 50_000)
    .map((c) => {
      const ask = Math.floor(c.owedPaise / 10_000) * 10_000;
      return { id: c.id, name: c.name, owedPaise: c.owedPaise, askPaise: ask, expectPaise: Math.round((ask * (c.late ? PAYS.late : PAYS.regular)) / 10_000) * 10_000, late: c.late };
    })
    .filter((c) => c.expectPaise > 0)
    .sort((a, b) => b.expectPaise - a.expectPaise);
  const out: Call[] = [];
  let got = 0;
  for (const c of ranked) {
    if (got >= gapPaise || out.length >= 5) break;
    out.push(c);
    got += c.expectPaise;
  }
  return out;
}

/** Recover plans as if only this share of the calls' expected money comes in, in case some don't pay. */
export const CALLS_COUNTED = 0.5;

/** `share` of the calls' expected money arrives tomorrow and comes off what those customers owe. */
export function withCalls(input: CashInput, calls: Call[], customerIds: string[], share = CALLS_COUNTED): CashInput {
  if (!calls.length) return input;
  const byId = new Map(calls.map((c) => [c.id, { ...c, expectPaise: Math.round(c.expectPaise * share) }]));
  return {
    ...input,
    customers: input.customers.map((c, k) => {
      const call = byId.get(customerIds[k]);
      return call ? { ...c, owedPaise: Math.max(0, c.owedPaise - call.expectPaise) } : c;
    }),
    extraIn: [...(input.extraIn ?? []), ...[...byId.values()].map((c) => ({ on: addDays(input.today, 1), title: `Udhaar from ${c.name}`, amountPaise: c.expectPaise }))],
  };
}

export type Verdict = "ok" | "tight" | "short";
export const verdictOf = (cash: CashProjection): Verdict => (cash.lowest.paise < 0 ? "short" : cash.lowest.paise < cash.bufferPaise ? "tight" : "ok");

/**
 * A distributor's offer taken: its price is paid once (after the supplier's credit days), and the
 * usual restocking from those suppliers shrinks by the goods it covers (`covers`, paise at cost,
 * by supplier name), first from the next order, then day by day.
 */
export function withOffer(input: CashInput, pay: { on: string; title: string; amountPaise: number }, covers: Map<string, number>): CashInput {
  return {
    ...input,
    extraOut: [...(input.extraOut ?? []), { ...pay, kind: "supplier" }],
    restock: input.restock.map((r) => {
      let left = covers.get(r.supplier) ?? 0;
      if (left <= 0) return r;
      const first = Math.min(left, r.firstOrderPaise);
      left -= first;
      // What sells before the next delivery is already paid for by that order; cut from then on.
      let next = 1;
      while (next < r.dailyCostPaise.length && !r.visitDays.includes(weekdayOf(addDays(input.today, next)))) next++;
      const daily = r.dailyCostPaise.map((c, d) => {
        if (d < next) return c;
        const cut = Math.min(left, c);
        left -= cut;
        return c - cut;
      });
      return { ...r, firstOrderPaise: r.firstOrderPaise - first, dailyCostPaise: daily };
    }),
  };
}

/** Units beyond a month's sales lose this share of their cost (slow money, damage), as in the optimizer. */
export const SLOW_STOCK_COST = 0.25;

/** What the discount saves against what the extra stock costs to hold. */
export function offerValue(listPaise: number, discountPct: number, usefulPaise: number) {
  const d = Math.max(0, Math.min(90, discountPct)) / 100;
  const useful = Math.min(listPaise, usefulPaise);
  const extra = listPaise - useful;
  const savedPaise = Math.round(listPaise * d);
  const holdingPaise = Math.round(extra * (1 - d) * SLOW_STOCK_COST);
  return { payPaise: Math.round(listPaise * (1 - d)), usefulPaise: useful, extraPaise: extra, savedPaise, holdingPaise, gainPaise: savedPaise - holdingPaise };
}

// Day-by-day cash for the coming days: what is in the drawer and bank each night if the shop
// keeps selling and restocking as usual, pays every bill on its due date, and customers pay back
// at their usual pace. A second, pessimistic line assumes slow sales and half the collections.
// Pure functions; tested in scripts/check-engine.ts.

import { addDays, addMonths } from "@/lib/time";
import { dayFactor, weekdayOf, type Seasonality } from "./seasonality";

export type CashInput = {
  today: string;
  /** Share of today's sales still to come. */
  todayRemaining: number;
  horizon: number;
  /** Drawer + bank right now. */
  startPaise: number;
  seasonality: Seasonality;
  /** Sales on a normal day, and how much a day typically swings (0.1 = ±10%). */
  salesPerDayPaise: number;
  salesSwing: number;
  /** Share of sales paid on the spot (the rest goes on udhaar). */
  paidShare: number;
  customers: {
    name: string;
    owedPaise: number;
    repaidPerDayPaise: number;
    creditPerDayPaise: number;
    late: boolean;
    /** What-ifs: pays nothing for this many days. */
    holdDays?: number;
  }[];
  /** Open supplier bills. */
  bills: { on: string; title: string; amountPaise: number }[];
  obligations: { title: string; kind: string; amountPaise: number; nextDueOn: string; recurrence: "monthly" | "once" }[];
  expensesPerDayPaise: number;
  /** Money the owner takes home: weekly, on a weekday. */
  owner: { weekday: number; amountPaise: number } | null;
  ownerTakenToday: boolean;
  /** Usual restocking per supplier: the next order, then what sold since the last delivery. */
  restock: { supplier: string; creditDays: number; visitDays: number[]; firstOrderPaise: number; dailyCostPaise: number[] }[];
  bufferPaise: number;
  /** What-ifs and plans: one-off money out (a supplier asking early, a withdrawal). */
  extraOut?: { on: string; title: string; amountPaise: number; kind: CashEvent["kind"] }[];
  /** One-off money in (udhaar collected by calling customers). */
  extraIn?: { on: string; title: string; amountPaise: number }[];
};

export type CashEvent = { title: string; amountPaise: number; kind: "supplier" | "restock" | "fixed" | "owner" };

export type CashDay = {
  day: string;
  openingPaise: number;
  salesPaise: number;
  collectionsPaise: number;
  inPaise: number;
  billsPaise: number;
  restockPaise: number;
  fixedPaise: number;
  expensesPaise: number;
  ownerPaise: number;
  outPaise: number;
  closingPaise: number;
  /** Closing on the pessimistic line. */
  lowClosingPaise: number;
  events: CashEvent[];
};

const Z80 = 1.2816;
const r = Math.round;

/** Supplier deliveries (day offsets 1…horizon−1) and the day each is paid for. */
function restockPayments(today: string, horizon: number, s: CashInput["restock"][number]) {
  const out: { at: number; paise: number; arrived: string }[] = [];
  let prev = -1;
  for (let k = 1; k < horizon; k++) {
    if (!s.visitDays.includes(weekdayOf(addDays(today, k)))) continue;
    const paise = prev < 0 ? s.firstOrderPaise : s.dailyCostPaise.slice(prev, k).reduce((a, b) => a + b, 0);
    prev = k;
    const at = k + s.creditDays;
    if (paise > 0 && at < horizon) out.push({ at, paise: r(paise), arrived: addDays(today, k) });
  }
  return out;
}

export function projectCash(i: CashInput) {
  const H = i.horizon;
  const offset = (day: string) => Math.max(0, Math.round((Date.parse(day) - Date.parse(i.today)) / 86_400_000));
  const events: CashEvent[][] = Array.from({ length: H }, () => []);
  const add = (at: number, e: CashEvent) => {
    if (at < H && e.amountPaise > 0) events[at].push(e);
  };

  for (const b of i.bills) add(offset(b.on), { title: b.title, amountPaise: b.amountPaise, kind: "supplier" });
  for (const e of i.extraOut ?? []) add(offset(e.on), { title: e.title, amountPaise: e.amountPaise, kind: e.kind });
  const extraIn = new Array<number>(H).fill(0);
  for (const e of i.extraIn ?? []) if (offset(e.on) < H) extraIn[offset(e.on)] += e.amountPaise;
  const last = addDays(i.today, H - 1);
  for (const o of i.obligations) {
    for (let due = o.nextDueOn; due <= last; due = addMonths(due, 1)) {
      add(offset(due), { title: o.title, amountPaise: o.amountPaise, kind: "fixed" });
      if (o.recurrence !== "monthly") break;
    }
  }
  for (const s of i.restock) {
    for (const p of restockPayments(i.today, H, s)) {
      const when = new Date(`${p.arrived}T12:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
      add(p.at, { title: `${s.supplier} · new stock (${when})`, amountPaise: p.paise, kind: "restock" });
    }
  }
  if (i.owner) {
    for (let d = i.ownerTakenToday ? 1 : 0; d < H; d++) {
      if (weekdayOf(addDays(i.today, d)) === i.owner.weekday) add(d, { title: "Owner's weekly ghar kharch", amountPaise: i.owner.amountPaise, kind: "owner" });
    }
  }

  // What customers still owe, and pay back at their own pace (late payers at half pace).
  const owed = i.customers.map((c) => c.owedPaise);
  const days: CashDay[] = [];
  let balance = i.startPaise;
  let low = i.startPaise;
  for (let d = 0; d < H; d++) {
    const day = addDays(i.today, d);
    const share = d === 0 ? i.todayRemaining : 1;
    const sales = r(i.salesPerDayPaise * dayFactor(i.seasonality, day) * i.paidShare * share);
    let collections = 0;
    i.customers.forEach((c, k) => {
      owed[k] += c.creditPerDayPaise * share;
      const pay = d < (c.holdDays ?? 0) ? 0 : Math.min(owed[k], c.repaidPerDayPaise * (c.late ? 0.5 : 1) * share);
      owed[k] -= pay;
      collections += pay;
    });
    collections = r(collections) + extraIn[d];
    const sum = (kind: CashEvent["kind"]) => events[d].filter((e) => e.kind === kind).reduce((s, e) => s + e.amountPaise, 0);
    const expenses = r(i.expensesPerDayPaise * share);
    const bills = sum("supplier");
    const restock = sum("restock");
    const fixed = sum("fixed");
    const owner = sum("owner");
    const out = bills + restock + fixed + owner + expenses;
    const opening = balance;
    balance = opening + sales + collections - out;
    low += r(sales * (1 - Z80 * i.salesSwing)) + r(collections * 0.5) - out;
    days.push({
      day,
      openingPaise: opening,
      salesPaise: sales,
      collectionsPaise: collections,
      inPaise: sales + collections,
      billsPaise: bills,
      restockPaise: restock,
      fixedPaise: fixed,
      expensesPaise: expenses,
      ownerPaise: owner,
      outPaise: out,
      closingPaise: balance,
      lowClosingPaise: low,
      events: events[d].sort((a, b) => b.amountPaise - a.amountPaise),
    });
  }

  const lowest = days.reduce((m, x) => (x.closingPaise < m.closingPaise ? x : m), days[0]);
  const lowestPessimistic = days.reduce((m, x) => (x.lowClosingPaise < m.lowClosingPaise ? x : m), days[0]);
  const crunch = days.find((x) => x.closingPaise < i.bufferPaise) ?? null;
  const pessimisticCrunch = days.find((x) => x.lowClosingPaise < i.bufferPaise) ?? null;
  return {
    days,
    startPaise: i.startPaise,
    bufferPaise: i.bufferPaise,
    lowest: { day: lowest.day, paise: lowest.closingPaise },
    lowestPessimistic: { day: lowestPessimistic.day, paise: lowestPessimistic.lowClosingPaise },
    /** First night below the safety buffer, with what drives it. */
    crunch: crunch && { day: crunch.day, paise: crunch.closingPaise, events: crunch.events },
    pessimisticCrunch: pessimisticCrunch && { day: pessimisticCrunch.day, paise: pessimisticCrunch.lowClosingPaise },
    shortDays: days.filter((x) => x.closingPaise < 0).length,
    totals: {
      inPaise: days.reduce((s, x) => s + x.inPaise, 0),
      outPaise: days.reduce((s, x) => s + x.outPaise, 0),
      billsPaise: days.reduce((s, x) => s + x.billsPaise + x.fixedPaise, 0),
    },
  };
}

export type CashProjection = ReturnType<typeof projectCash>;

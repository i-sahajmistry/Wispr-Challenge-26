// The morning briefing: rules that each suggest an action with the rupees involved and why, ranked
// by rupees × urgency. Pure functions over the forecasts; tested in scripts/check-engine.ts.

import type { CashProjection } from "./cashflow";
import type { DemandForecast } from "./demand";

export type ActionKind = "collect" | "restock" | "overstock" | "crunch" | "pay" | "expiry";

export type Action = {
  kind: ActionKind;
  title: string;
  /** The same action said in Hinglish, for voice replies. */
  hi: string;
  /** The numbers behind it. */
  why: string;
  amountPaise: number;
  href: string;
  linkLabel: string;
  /** Rupees at stake × urgency; higher first. */
  score: number;
};

export type BriefingInput = {
  today: string;
  demand: DemandForecast;
  cash: CashProjection;
  customers: { id: string; name: string; owedPaise: number; late: boolean; lastPaidOn: string | null; repaidPerDayPaise: number }[];
  bills: { supplier: string; dueOn: string; owedPaise: number }[];
};

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
/** Today counts fully, a week out about a third. */
const urgency = (days: number) => 1 / (1 + Math.max(0, days) / 3);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const rs = (paise: number) => `₹${Math.round(paise / 100).toLocaleString("en-IN")}`;
const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const list = (names: string[], more: number) => (more > 0 ? `${names.join(", ")} +${more} more` : names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]);
const short = (name: string) => name.replace(/\s*\(.*\)$/, "");

const hiList = (names: string[], more: number) => (more > 0 ? `${names.join(", ")} aur ${more} aur` : names.length > 1 ? `${names.slice(0, -1).join(", ")} aur ${names.at(-1)}` : names[0]);

/** Late payers, and balances that would take a customer over 3 weeks to clear at their own pace. */
export const behindOnUdhaar = (c: BriefingInput["customers"][number]) => c.late || (c.owedPaise >= 100_000 && c.owedPaise > 21 * c.repaidPerDayPaise);

/** Whom to ask for udhaar first: late payers, then the biggest balances. */
export const toCollect = (customers: BriefingInput["customers"]) =>
  customers.filter((c) => behindOnUdhaar(c) && c.owedPaise >= 50_000).sort((a, b) => Number(b.late) - Number(a.late) || b.owedPaise - a.owedPaise);

export function briefing(i: BriefingInput, limit = 5): Action[] {
  const out: Action[] = [];
  const crunch = i.cash.crunch;
  const crunchIn = crunch ? daysBetween(i.today, crunch.day) : null;

  // Cash dips below the cushion.
  if (crunch) {
    const gap = i.cash.bufferPaise - crunch.paise;
    const causes = crunch.events.slice(0, 2).map((e) => short(e.title.split(" · ")[0]));
    out.push({
      kind: "crunch",
      title: `Cash runs low on ${day(crunch.day)}: hold extra buying`,
      hi: `${day(crunch.day)} ko paisa cushion se ${rs(gap)} kam ho jayega, tab tak gair-zaroori maal mat lijiye`,
      why: `${rs(crunch.paise)} left that night, ${rs(gap)} under your ${rs(i.cash.bufferPaise)} cushion${causes.length ? `, when ${list(causes, 0)} ${causes.length > 1 ? "are" : "is"} due` : ""}.`,
      amountPaise: gap,
      href: "/forecast",
      linkLabel: "See forecast",
      score: gap * urgency(crunchIn!) * 1.5,
    });
  }

  // Udhaar to collect: late payers, and balances that would take them over 3 weeks to clear at
  // their own pace. More urgent when cash runs low soon.
  const late = toCollect(i.customers);
  if (late.length) {
    const top = late.slice(0, 3);
    const total = sum(top.map((c) => c.owedPaise));
    const since = top[0].lastPaidOn ? daysBetween(top[0].lastPaidOn, i.today) : null;
    out.push({
      kind: "collect",
      title: `Collect ${rs(total)} udhaar from ${list(top.map((c) => c.name), late.length - top.length)}`,
      hi: `${hiList(top.map((c) => c.name), late.length - top.length)} se ${rs(total)} udhaar maangiye`,
      why: `${top[0].name} owes ${rs(top[0].owedPaise)}${since !== null ? ` and last paid ${since} days ago` : " and hasn't paid yet"}.`,
      amountPaise: total,
      href: top.length === 1 ? `/customers/${top[0].id}` : "/customers",
      linkLabel: "Khata",
      score: total * (crunchIn !== null ? urgency(crunchIn) : 0.35),
    });
  }

  // Supplier bills due in the next 3 days (or already overdue).
  const due = new Map<string, { owed: number; on: string }>();
  for (const b of i.bills) {
    if (daysBetween(i.today, b.dueOn) > 3) continue;
    const g = due.get(b.supplier) ?? { owed: 0, on: b.dueOn };
    g.owed += b.owedPaise;
    if (b.dueOn < g.on) g.on = b.dueOn;
    due.set(b.supplier, g);
  }
  for (const [supplier, g] of due) {
    const d = daysBetween(i.today, g.on);
    out.push({
      kind: "pay",
      title: `Pay ${short(supplier)} ${rs(g.owed)} ${d < 0 ? "(overdue)" : d === 0 ? "today" : `by ${day(g.on)}`}`,
      hi: `${short(supplier)} ko ${rs(g.owed)} ${d < 0 ? "dena tha, der ho gayi hai" : d === 0 ? "aaj dena hai" : d === 1 ? "kal tak dena hai" : `${day(g.on)} tak dena hai`}`,
      why: d < 0 ? `Due since ${day(g.on)}. Paying keeps your credit with them.` : "Paying on time keeps your credit days with them.",
      amountPaise: g.owed,
      href: "/suppliers",
      linkLabel: "Suppliers",
      score: g.owed * urgency(d) * 0.6,
    });
  }

  // Restock for the next delivery (daily suppliers are left to the usual routine).
  const soon = i.demand.products.filter((f) => {
    if (!f.nextDelivery || (f.status !== "out" && f.status !== "order")) return false;
    const next = daysBetween(i.today, f.nextDelivery);
    const following = f.followingDelivery ? daysBetween(i.today, f.followingDelivery) : next;
    return next <= 2 && following - next > 1;
  });
  if (soon.length) {
    const atRisk = (f: (typeof soon)[number]) => Math.max(0, f.order.qty - f.order.safety) * Math.max(0, f.pricePaise - f.costPaise) + f.shortfall.profitPaise;
    soon.sort((a, b) => atRisk(b) - atRisk(a));
    const cost = sum(soon.map((f) => f.order.costPaise));
    const risk = sum(soon.map(atRisk));
    const first = soon[0];
    out.push({
      kind: "restock",
      title: `Order ${list(soon.slice(0, 2).map((f) => short(f.name)), soon.length - 2)} for ${day(first.nextDelivery!)}`,
      hi: `${soon.length > 2 ? `${soon.slice(0, 2).map((f) => short(f.name)).join(", ")} aur ${soon.length - 2} aur cheezein` : hiList(soon.map((f) => short(f.name)), 0)} ${day(first.nextDelivery!)} ki delivery ke liye mangwaiye, lagbhag ${rs(cost)}`,
      why: `${short(first.name)} ${first.runsOutOn ? `runs out ${day(first.runsOutOn)}` : "is running low"}. About ${rs(risk)} profit at risk; the order costs ${rs(cost)}.`,
      amountPaise: cost,
      href: "/plan",
      linkLabel: "Purchase plan",
      score: risk * 4 * urgency(daysBetween(i.today, first.nextDelivery!)),
    });
  }

  // Don't buy what is already overstocked.
  const excess = i.demand.products.filter((f) => f.excess && f.excess.lockedPaise >= 100_000).sort((a, b) => b.excess!.lockedPaise - a.excess!.lockedPaise);
  if (excess.length) {
    const f = excess[0];
    out.push({
      kind: "overstock",
      title: `Don't buy ${short(f.name)} this week`,
      hi: `${short(f.name)} is hafte mat lijiye, ${f.coverDays === null ? "bik nahi raha" : `${Math.round(f.coverDays)} din ka stock pada hai`}`,
      why: `${f.coverDays === null ? "Not selling" : `${Math.round(f.coverDays)} days of stock`} on the shelf: ${rs(f.excess!.lockedPaise)} stuck in it${excess.length > 1 ? ` (${excess.length - 1} more items too)` : ""}.`,
      amountPaise: sum(excess.map((x) => x.excess!.lockedPaise)),
      href: "/forecast",
      linkLabel: "Stock",
      score: f.excess!.lockedPaise * 0.3,
    });
  }

  // Stock that will expire unsold.
  for (const f of i.demand.products) {
    if (!f.expiry || f.expiry.costPaise < 20_000) continue;
    const d = daysBetween(i.today, f.expiry.on);
    out.push({
      kind: "expiry",
      title: `Sell ${short(f.name)} fast: ${Math.round(f.expiry.units)} ${f.unit}${f.expiry.units >= 2 ? "s" : ""} may expire`,
      hi: `${short(f.name)} jaldi bechiye, ${rs(f.expiry.costPaise)} ka maal ${day(f.expiry.on)} tak kharab ho sakta hai`,
      why: `By ${day(f.expiry.on)}, ${rs(f.expiry.costPaise)} of it may go unsold. A small discount now saves most of it.`,
      amountPaise: f.expiry.costPaise,
      href: "/forecast",
      linkLabel: "Stock",
      score: f.expiry.costPaise * urgency(d),
    });
  }

  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}

import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { getPeriodSummary } from "@/lib/queries";
import { addDays, istDate, istDayStart, clockNow } from "@/lib/time";
import { FLOWS_SQL } from "./flows";
import { buildMoneyPanel, buildPnl, type Account, type FixedCost, type FlowKind, type FlowRow } from "./profit";

// The shop's books, read from stored records: profit for any period, where the money is now,
// what the shop owes and is owed. Numbers stay in paise.

async function rows<T>(query: SQL): Promise<T[]> {
  const db = await getDb();
  return ((await db.execute(query)) as unknown as { rows: T[] }).rows;
}
const n = (v: unknown) => Number(v ?? 0);

const FLOWS = sql.raw(FLOWS_SQL);

/** Drawer and bank balances just before `at`. */
export async function balancesAt(at: Date): Promise<Record<Account, number>> {
  const r = await rows<{ account: Account; total: string }>(sql`
    select account, sum(amount) as total from (${FLOWS}) f where at < ${at.toISOString()}::timestamptz group by account`);
  const out = { cash: 0, bank: 0 };
  for (const x of r) out[x.account] = n(x.total);
  return out;
}

async function flowsBetween(start: Date, end: Date): Promise<FlowRow[]> {
  const r = await rows<{ kind: FlowKind; account: Account; total: string }>(sql`
    select kind, account, sum(amount) as total from (${FLOWS}) f
    where at >= ${start.toISOString()}::timestamptz and at < ${end.toISOString()}::timestamptz group by kind, account`);
  return r.map((x) => ({ kind: x.kind, account: x.account, amountPaise: n(x.total) }));
}

/** Monthly fixed costs (rent, salary, electricity…) still running. */
export async function getFixedCosts(): Promise<(FixedCost & { id: string; nextDueOn: string; recurrence: "monthly" | "once" })[]> {
  const r = await rows<{ id: string; kind: string; title: string; amount_paise: string; next_due_on: string; recurrence: "monthly" | "once" }>(sql`
    select id, kind, title, amount_paise, next_due_on::text, recurrence from obligations where active order by next_due_on, title`);
  return r.map((x) => ({ id: x.id, kind: x.kind, title: x.title, amountPaise: n(x.amount_paise), nextDueOn: x.next_due_on, recurrence: x.recurrence }));
}

/**
 * Profit and money for the days [from, to] (India dates, inclusive). Revenue counts udhaar
 * sales; money counts only what was actually received or paid.
 */
export async function getPeriodBooks(from: string, to: string, now = clockNow()) {
  const start = istDayStart(from);
  const end = new Date(Math.min(istDayStart(addDays(to, 1)).getTime(), now.getTime() + 1));
  const [summary, fixed, opening, flows, [spent]] = await Promise.all([
    getPeriodSummary(start, end),
    getFixedCosts(),
    balancesAt(start),
    flowsBetween(start, end),
    rows<{ fixed: string; variable: string }>(sql`
      select coalesce(sum(amount_paise) filter (where category in ('rent', 'salary', 'electricity')), 0) as fixed,
             coalesce(sum(amount_paise) filter (where category not in ('rent', 'salary', 'electricity')), 0) as variable
      from expenses
      where created_at >= ${start.toISOString()}::timestamptz and created_at < ${end.toISOString()}::timestamptz`),
  ]);
  // Costs hit profit when they are paid (recorded as expenses), never as a daily share of the month.
  const monthly = fixed.filter((f) => f.recurrence === "monthly");
  const pnl = buildPnl({
    revenuePaise: summary.salesPaise,
    grossProfitPaise: summary.grossProfitPaise,
    grossEstimated: summary.grossProfitEstimated,
    variableExpensesPaise: n(spent.variable),
    fixedAllocationPaise: n(spent.fixed),
  });
  return {
    from,
    to,
    bills: summary.bills,
    pnl,
    udhaarGivenPaise: summary.udharGivenPaise,
    udhaarCollectedPaise: summary.repaidCashPaise + summary.repaidUpiPaise,
    money: buildMoneyPanel(opening, flows),
    fixedCosts: monthly,
  };
}

export type PeriodBooks = Awaited<ReturnType<typeof getPeriodBooks>>;

/** What the shop owes suppliers: each open bill with its due date, by supplier. */
export async function getPayables(now = clockNow()) {
  const today = istDate(now);
  const bills = await rows<{ id: string; supplier_id: string; supplier: string; created_at: Date; due_on: string | null; owed: string }>(sql`
    select p.id, p.supplier_id, s.name as supplier, p.created_at, p.due_on::text,
           p.total_paise - p.paid_paise - coalesce((select sum(amount_paise) from supplier_payments sp where sp.purchase_id = p.id), 0) as owed
    from purchases p join suppliers s on s.id = p.supplier_id
    order by p.due_on nulls first, p.created_at`);
  const open = bills
    .map((b) => ({ id: b.id, supplierId: b.supplier_id, supplier: b.supplier, deliveredOn: istDate(new Date(b.created_at)), dueOn: b.due_on ?? today, owedPaise: n(b.owed) }))
    .filter((b) => b.owedPaise > 0);
  return {
    bills: open,
    totalPaise: open.reduce((s, b) => s + b.owedPaise, 0),
    overduePaise: open.filter((b) => b.dueOn < today).reduce((s, b) => s + b.owedPaise, 0),
  };
}

/**
 * Where the shop stands now: money in the drawer and bank, what customers owe, what is owed to
 * suppliers, and what falls due in the next `days` days.
 */
export async function getCashPosition(now = clockNow(), days = 7) {
  const today = istDate(now);
  const horizon = addDays(today, days);
  const [balances, payables, fixed, [udhaar]] = await Promise.all([
    balancesAt(new Date(now.getTime() + 1)),
    getPayables(now),
    getFixedCosts(),
    rows<{ customers: string; total: string }>(sql`
      select count(*) as customers, coalesce(sum(balance), 0) as total
      from (select customer_id, sum(amount_paise) as balance from customer_ledger group by customer_id having sum(amount_paise) > 0) t`),
  ]);
  const dues = [
    ...payables.bills.filter((b) => b.dueOn <= horizon).map((b) => ({ on: b.dueOn, title: b.supplier, kind: "supplier" as const, amountPaise: b.owedPaise })),
    ...fixed.filter((f) => f.nextDueOn <= horizon).map((f) => ({ on: f.nextDueOn, title: f.title, kind: f.kind, amountPaise: f.amountPaise })),
  ].sort((a, b) => a.on.localeCompare(b.on));
  return {
    cashPaise: balances.cash,
    bankPaise: balances.bank,
    availablePaise: balances.cash + balances.bank,
    receivablePaise: n(udhaar.total),
    receivableCustomers: n(udhaar.customers),
    payablePaise: payables.totalPaise,
    overduePayablePaise: payables.overduePaise,
    dues,
    duePaise: dues.reduce((s, d) => s + d.amountPaise, 0),
    horizonDays: days,
  };
}

export type CashPosition = Awaited<ReturnType<typeof getCashPosition>>;

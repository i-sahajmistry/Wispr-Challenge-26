import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { addDays, istDate } from "@/lib/time";
import { getCashPosition, getFixedCosts, getPayables, getPeriodBooks } from "./books";

// A snapshot of the shop's books for the Python decision engine (engine/snapshot.py). Rupees and
// selling units; the engine never sees paise or the database. Built fresh for every request.

async function rows<T>(query: SQL): Promise<T[]> {
  const db = await getDb();
  return ((await db.execute(query)) as unknown as { rows: T[] }).rows;
}
const n = (v: unknown) => Number(v ?? 0);
const rupees = (paise: number) => paise / 100;

/** Days of sales history sent to the forecaster. */
export const HISTORY_DAYS = 60;

export type Snapshot = Awaited<ReturnType<typeof buildSnapshot>>;

/** Average days from a random morning until a supplier's next delivery, plus the delivery day itself (never under 1). */
function leadDays(visitDays: number[]): number {
  const v = new Set(visitDays);
  if (!v.size) return 2;
  let wait = 0;
  for (let d = 0; d < 7; d++) for (let k = 0; k < 7; k++) if (v.has((d + k) % 7)) { wait += k; break; }
  return Math.max(1, Math.round((wait / 7 + 1) * 10) / 10);
}

export async function buildSnapshot(now = new Date()) {
  const today = istDate(now);
  const first = addDays(today, -HISTORY_DAYS);
  const yesterday = addDays(today, -1);
  const [products, suppliers, customers, ledger, daily, movements, tot, cash, payables, fixed, books, [draw], [variable]] = await Promise.all([
    rows<{ id: string; name: string; unit: string; cost: string; price: string; qty: string; supplier_id: string | null; pack: string; shelf: number | null; essential: boolean }>(sql`
      select id, name, unit, purchase_price_paise as cost, selling_price_paise as price, quantity as qty, supplier_id, pack_size as pack, shelf_life_days as shelf, essential
      from products where is_active order by name`),
    rows<{ id: string; name: string; credit_days: number; visit_days: number[] }>(sql`select id, name, credit_days, visit_days from suppliers order by name`),
    rows<{ id: string; name: string }>(sql`select id, name from customers order by name`),
    rows<{ customer_id: string; type: string; amount: string; at: string }>(sql`
      select customer_id, type, amount_paise as amount, to_char(created_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as at
      from customer_ledger order by created_at, id`),
    rows<{ day: string; product_id: string; qty: string }>(sql`
      select to_char(s.created_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as day, i.product_id, sum(i.quantity) as qty
      from sale_items i join sales s on s.id = i.sale_id
      where s.created_at >= (${first}::date::timestamp at time zone 'Asia/Kolkata') group by 1, 2`),
    rows<{ day: string; product_id: string; delta: string }>(sql`
      select to_char(created_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as day, product_id, sum(change_qty) as delta
      from inventory_movements where created_at >= (${first}::date::timestamp at time zone 'Asia/Kolkata') group by 1, 2`),
    rows<{ rev: string; cogs: string; credit: string }>(sql`
      select coalesce(sum(s.total_paise), 0) as rev,
             coalesce((select sum(i.quantity * i.cost_price_paise) from sale_items i join sales s2 on s2.id = i.sale_id
                       where s2.created_at >= (${first}::date::timestamp at time zone 'Asia/Kolkata')), 0) as cogs,
             coalesce(sum(s.total_paise - s.paid_paise), 0) as credit
      from sales s where s.created_at >= (${first}::date::timestamp at time zone 'Asia/Kolkata')`),
    getCashPosition(now),
    getPayables(now),
    getFixedCosts(),
    getPeriodBooks(yesterday, yesterday, now),
    rows<{ total: string }>(sql`
      select coalesce(-sum(amount_paise), 0) as total from cash_entries
      where kind = 'owner_withdrawal' and created_at >= (${addDays(today, -30)}::date::timestamp at time zone 'Asia/Kolkata')`),
    rows<{ total: string }>(sql`
      select coalesce(sum(amount_paise), 0) as total from expenses
      where category not in ('rent', 'salary', 'electricity') and created_at >= (${addDays(today, -30)}::date::timestamp at time zone 'Asia/Kolkata')`),
  ]);

  const sIdx = new Map(suppliers.map((s, i) => [s.id, i]));
  const pIdx = new Map(products.map((p, i) => [p.id, i]));
  const cIdx = new Map(customers.map((c, i) => [c.id, i]));
  const days = Array.from({ length: HISTORY_DAYS }, (_, i) => addDays(first, i));
  const dIdx = new Map(days.map((d, i) => [d, i]));

  // Sales per day per product; closing stock per day (walk back from today's stock) marks stock-out days.
  const sales = days.map(() => products.map(() => 0));
  for (const r of daily) { const d = dIdx.get(r.day), p = pIdx.get(r.product_id); if (d !== undefined && p !== undefined) sales[d][p] = n(r.qty); }
  const moved = days.map(() => products.map(() => 0));
  for (const r of movements) { const d = dIdx.get(r.day), p = pIdx.get(r.product_id); if (d !== undefined && p !== undefined) moved[d][p] = n(r.delta); }
  const stockout = days.map(() => products.map(() => 0));
  const close = products.map((p) => n(p.qty));
  for (let d = HISTORY_DAYS - 1; d >= 0; d--) {
    for (let p = 0; p < products.length; p++) { stockout[d][p] = close[p] <= 1e-6 ? 1 : 0; close[p] -= moved[d][p]; }
  }

  // Udhaar: match repayments to the oldest open credit (first in, first out). The gaps are how long this customer takes to pay.
  const lags = customers.map(() => [] as number[]);
  const open = customers.map(() => [] as { amount: number; issued: string }[]);
  for (const e of ledger) {
    const c = cIdx.get(e.customer_id);
    if (c === undefined) continue;
    const amt = n(e.amount);
    if (amt > 0) open[c].push({ amount: amt, issued: e.at });
    else {
      let left = -amt;
      while (left > 0 && open[c].length) {
        const o = open[c][0], used = Math.min(o.amount, left);
        lags[c].push(Math.max(1, Math.round((Date.parse(e.at) - Date.parse(o.issued)) / 86_400_000)));
        o.amount -= used; left -= used;
        if (o.amount <= 0) open[c].shift();
      }
    }
  }
  const receivables = open.flatMap((list, c) => list.filter((o) => o.amount > 0).map((o) => ({ customer: c, amount: rupees(o.amount), issued: o.issued })));

  const pb = books.pnl, cashSales = books.money.byAccount.cash.sales, upiSales = books.money.byAccount.bank.sales;
  return {
    today,
    cash: rupees(cash.availablePaise),
    products: products.map((p) => ({
      id: p.id, name: p.name, unit: p.unit, price: rupees(n(p.price)), cost: rupees(n(p.cost)), qty: n(p.qty),
      pack: Math.max(1, Math.round(n(p.pack))), shelf_days: p.shelf, essential: p.essential, supplier: p.supplier_id ? (sIdx.get(p.supplier_id) ?? 0) : 0,
    })),
    suppliers: suppliers.map((s, i) => ({
      name: s.name, credit_days: s.credit_days, lead_days: leadDays(s.visit_days ?? []), moq: 0,
      review_days: products.some((p) => sIdx.get(p.supplier_id ?? "") === i && p.shelf !== null && p.shelf <= 3) ? 1 : 2,
    })),
    history: { sales, stockout },
    customers: customers.map((c, i) => ({ id: c.id, name: c.name, lags: lags[i].slice(-12), defaults: 0 })),
    receivables,
    payables: payables.bills.filter((b) => sIdx.has(b.supplierId)).map((b) => ({ supplier: sIdx.get(b.supplierId)!, amount: rupees(b.owedPaise), due: b.dueOn })),
    obligations: fixed.map((f) => ({ title: f.title, amount: rupees(f.amountPaise), next_due: f.nextDueOn, recurrence: f.recurrence })),
    daily: { variable_expense: rupees(n(variable.total)) / 30, owner_draw: rupees(n(draw.total)) / 30 },
    recent: { rev: rupees(n(tot[0].rev)), cogs: rupees(n(tot[0].cogs)), credit: rupees(n(tot[0].credit)) },
    yesterday: {
      rev: rupees(pb.revenuePaise), cogs: rupees(pb.cogsPaise), opex: rupees(pb.fixedAllocationPaise + pb.variableExpensesPaise), cash: rupees(cashSales), upi: rupees(upiSales),
      credit: rupees(books.udhaarGivenPaise), collected: rupees(books.udhaarCollectedPaise), paid: rupees(-books.money.byKind.suppliers),
    },
    offers: [] as { supplier: number; min_value: number; disc: number }[],
  };
}

/** Suppliers in the order the engine numbers them (by name), for pickers. */
export async function getSupplierOptions() {
  return (await rows<{ id: string; name: string }>(sql`select id, name from suppliers order by name`)).map((s, i) => ({ index: i, id: s.id, name: s.name }));
}

import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { getDb, type Executor } from "@/lib/db";
import { addDays, istDate, istDayStart, clockNow } from "@/lib/time";

// Read-only queries shared by the pages and (in Stage 2) the assistant's answers.
// All numbers come from stored records; money stays in paise until it is displayed.

/** Runs a read. Inside a transaction pass its `ex`: the database serves one connection, so a read made through the main handle while a transaction is open waits for that transaction forever. */
async function rows<T>(query: SQL, ex?: Executor): Promise<T[]> {
  const res = (await (ex ?? (await getDb())).execute(query)) as unknown as { rows: T[] };
  return res.rows;
}
const n = (v: unknown) => Number(v ?? 0);
const iso = (d: Date) => d.toISOString();

export async function getStore() {
  const [store] = await rows<{ name: string; city: string; phone: string | null }>(sql`select name, city, phone from stores limit 1`);
  return store ?? null;
}

export type PeriodSummary = {
  salesPaise: number;
  bills: number;
  cashPaise: number;
  upiPaise: number;
  udharGivenPaise: number;
  repaidCashPaise: number;
  repaidUpiPaise: number;
  collectedPaise: number;
  expensesPaise: number;
  grossProfitPaise: number;
  grossProfitEstimated: boolean;
};

/**
 * Sales, money collected, udhar and estimated gross profit for [start, end).
 * Revenue includes udhar; money collected (cash + UPI, incl. repayments) is reported separately.
 * Gross profit = item revenue − cost at time of sale. Lump-sum udhar without items uses the
 * shop's 30-day margin, so the figure is marked as estimated when such sales are present.
 */
export async function getPeriodSummary(start: Date, end: Date): Promise<PeriodSummary> {
  const s = iso(start);
  const e = iso(end);
  const [sales] = await rows<Record<string, string>>(sql`
    select coalesce(sum(total_paise), 0) as sales, count(*) as bills,
           coalesce(sum(paid_paise) filter (where payment_method in ('cash', 'mixed')), 0) as cash,
           coalesce(sum(paid_paise) filter (where payment_method = 'upi'), 0) as upi,
           coalesce(sum(total_paise - paid_paise), 0) as udhar,
           coalesce(sum(total_paise) filter (where not has_items), 0) as itemless
    from sales where created_at >= ${s}::timestamptz and created_at < ${e}::timestamptz`);
  const [repaid] = await rows<Record<string, string>>(sql`
    select coalesce(-sum(amount_paise) filter (where method = 'cash'), 0) as cash,
           coalesce(-sum(amount_paise) filter (where method = 'upi'), 0) as upi
    from customer_ledger where type = 'repayment' and created_at >= ${s}::timestamptz and created_at < ${e}::timestamptz`);
  const [exp] = await rows<Record<string, string>>(sql`
    select coalesce(sum(amount_paise), 0) as total from expenses where created_at >= ${s}::timestamptz and created_at < ${e}::timestamptz`);
  const [gp] = await rows<Record<string, string>>(sql`
    select coalesce(sum(i.total_paise - round(i.quantity * i.cost_price_paise)), 0) as gp
    from sale_items i join sales s on s.id = i.sale_id
    where s.created_at >= ${s}::timestamptz and s.created_at < ${e}::timestamptz`);
  const itemless = n(sales.itemless);
  let estimate = 0;
  if (itemless > 0) {
    const [m] = await rows<Record<string, string>>(sql`
      select coalesce(sum(i.total_paise - round(i.quantity * i.cost_price_paise))::float / nullif(sum(i.total_paise), 0), 0.1) as margin
      from sale_items i join sales s on s.id = i.sale_id where s.created_at >= now() - interval '30 days'`);
    estimate = Math.round(itemless * n(m.margin));
  }
  const repaidCash = n(repaid.cash);
  const repaidUpi = n(repaid.upi);
  return {
    salesPaise: n(sales.sales),
    bills: n(sales.bills),
    cashPaise: n(sales.cash),
    upiPaise: n(sales.upi),
    udharGivenPaise: n(sales.udhar),
    repaidCashPaise: repaidCash,
    repaidUpiPaise: repaidUpi,
    collectedPaise: n(sales.cash) + n(sales.upi) + repaidCash + repaidUpi,
    expensesPaise: n(exp.total),
    grossProfitPaise: n(gp.gp) + estimate,
    grossProfitEstimated: itemless > 0,
  };
}

export function dayRange(day: string) {
  return { start: istDayStart(day), end: istDayStart(addDays(day, 1)) };
}

/** Today's summary plus sales up to the same time yesterday, for a fair "vs yesterday". */
export async function getTodayOverview(now = clockNow()) {
  const today = istDate(now);
  const { start, end } = dayRange(today);
  const summary = await getPeriodSummary(start, end);
  const yStart = istDayStart(addDays(today, -1));
  const [y] = await rows<Record<string, string>>(sql`
    select coalesce(sum(total_paise), 0) as sales from sales
    where created_at >= ${iso(yStart)}::timestamptz and created_at < ${iso(new Date(now.getTime() - 86_400_000))}::timestamptz`);
  return { day: today, ...summary, yesterdaySoFarPaise: n(y.sales) };
}

export async function getUdharSummary() {
  const [r] = await rows<Record<string, string>>(sql`
    select count(*) as customers, coalesce(sum(balance), 0) as total
    from (select customer_id, sum(amount_paise) as balance from customer_ledger group by customer_id having sum(amount_paise) > 0) t`);
  return { customers: n(r.customers), totalPaise: n(r.total) };
}

export type LowStockItem = { id: string; name: string; quantity: number; minStock: number; unit: string; category: string };

export async function getLowStock(limit = 100): Promise<LowStockItem[]> {
  const r = await rows<Record<string, string>>(sql`
    select id, name, quantity, min_stock, unit, category from products
    where is_active and quantity < min_stock
    order by quantity / nullif(min_stock, 0) asc, name limit ${limit}`);
  return r.map((p) => ({ id: p.id, name: p.name, quantity: n(p.quantity), minStock: n(p.min_stock), unit: p.unit, category: p.category }));
}

export type Activity = {
  id: string;
  kind: "sale" | "payment" | "purchase" | "expense";
  at: string;
  title: string;
  detail: string;
  amountPaise: number;
  method: string | null;
  href: string | null;
};

/** Latest bills, repayments, supplier deliveries and expenses, newest first. */
export async function getRecentActivity(limit = 8): Promise<Activity[]> {
  const r = await rows<Record<string, string | null>>(sql`
    select * from (
      select s.id, 'sale' as kind, s.created_at as at, coalesce(c.name, 'Walk-in customer') as title,
             case when s.has_items then (select count(*) from sale_items i where i.sale_id = s.id)::text else '' end as detail,
             s.total_paise as amount, s.payment_method::text as method, s.customer_id
      from sales s left join customers c on c.id = s.customer_id
      union all
      select l.id, 'payment', l.created_at, c.name, l.description, -l.amount_paise, l.method::text, l.customer_id
      from customer_ledger l join customers c on c.id = l.customer_id where l.type = 'repayment'
      union all
      select p.id, 'purchase', p.created_at, sp.name, (select count(*) from purchase_items i where i.purchase_id = p.id)::text, p.total_paise, null, null
      from purchases p join suppliers sp on sp.id = p.supplier_id
      union all
      select e.id, 'expense', e.created_at, coalesce(e.description, e.category::text), e.category::text, e.amount_paise, null, null
      from expenses e
    ) t order by at desc limit ${limit}`);
  return r.map((a) => ({
    id: a.id!,
    kind: a.kind as Activity["kind"],
    at: new Date(a.at!).toISOString(),
    title: a.title!,
    detail: a.detail ?? "",
    amountPaise: n(a.amount),
    method: a.method,
    href: a.kind === "sale" ? `/sales/${a.id}` : a.kind === "payment" && a.customer_id ? `/customers/${a.customer_id}` : null,
  }));
}

export type InventoryItem = {
  id: string;
  name: string;
  category: string;
  unit: string;
  quantity: number;
  minStock: number;
  purchasePricePaise: number;
  sellingPricePaise: number;
  supplier: string | null;
  supplierId: string | null;
  packSize: number;
  /** Units sold in the last 30 days. */
  sold30: number;
  /** When it last sold (null = never). */
  lastSoldAt: string | null;
  /** When stock first arrived; a product younger than 30 days is never called dead. */
  firstStockedAt: string | null;
  aliases: string[];
};

export async function getInventory(): Promise<InventoryItem[]> {
  const r = await rows<Record<string, string | null>>(sql`
    select p.id, p.name, p.category, p.unit, p.quantity, p.min_stock, p.purchase_price_paise, p.selling_price_paise, s.name as supplier, p.supplier_id, p.pack_size,
      array_to_string(p.aliases, '|') as aliases,
      (select coalesce(sum(i.quantity), 0) from sale_items i join sales x on x.id = i.sale_id where i.product_id = p.id and x.created_at >= now() - interval '30 days') as sold30,
      (select max(x.created_at) from sale_items i join sales x on x.id = i.sale_id where i.product_id = p.id) as last_sold,
      (select min(m.created_at) from inventory_movements m where m.product_id = p.id) as first_stocked
    from products p left join suppliers s on s.id = p.supplier_id where p.is_active order by p.category, p.name`);
  return r.map((p) => ({
    id: p.id!,
    name: p.name!,
    category: p.category!,
    unit: p.unit!,
    quantity: n(p.quantity),
    minStock: n(p.min_stock),
    purchasePricePaise: n(p.purchase_price_paise),
    sellingPricePaise: n(p.selling_price_paise),
    supplier: p.supplier,
    supplierId: p.supplier_id,
    packSize: Math.max(1, n(p.pack_size)),
    sold30: n(p.sold30),
    lastSoldAt: p.last_sold ? new Date(p.last_sold).toISOString() : null,
    firstStockedAt: p.first_stocked ? new Date(p.first_stocked).toISOString() : null,
    aliases: p.aliases ? p.aliases.split("|") : [],
  }));
}

export type SupplierRow = { id: string; name: string; creditDays: number; visitDays: number[] };

export async function getSuppliers(): Promise<SupplierRow[]> {
  const r = await rows<{ id: string; name: string; credit_days: number; visit_days: number[] }>(sql`select id, name, credit_days, visit_days from suppliers order by name`);
  return r.map((x) => ({ id: x.id, name: x.name, creditDays: n(x.credit_days), visitDays: x.visit_days }));
}

export type CustomerRow = { id: string; name: string; phone: string | null; balancePaise: number; lastVisit: string | null; lastPayment: string | null };

export async function getCustomers(): Promise<CustomerRow[]> {
  const r = await rows<Record<string, string | null>>(sql`
    select c.id, c.name, c.phone,
           coalesce((select sum(amount_paise) from customer_ledger l where l.customer_id = c.id), 0) as balance,
           (select max(created_at) from sales s where s.customer_id = c.id) as last_visit,
           (select max(created_at) from customer_ledger l where l.customer_id = c.id and l.type = 'repayment') as last_payment
    from customers c order by balance desc, c.name`);
  return r.map((c) => ({
    id: c.id!,
    name: c.name!,
    phone: c.phone,
    balancePaise: n(c.balance),
    lastVisit: c.last_visit ? new Date(c.last_visit).toISOString() : null,
    lastPayment: c.last_payment ? new Date(c.last_payment).toISOString() : null,
  }));
}

export type LedgerRow = { id: string; at: string; type: string; description: string; debitPaise: number; creditPaise: number; balancePaise: number; saleId: string | null; hasItems: boolean };

/** One customer's khata: every udhar and repayment with a running balance (oldest first). */
export async function getCustomerLedger(customerId: string) {
  const [customer] = await rows<Record<string, string | null>>(sql`select id, name, phone, notes, created_at from customers where id = ${customerId}`);
  if (!customer) return null;
  const r = await rows<Record<string, string | null | boolean>>(sql`
    select l.id, l.created_at, l.type, l.description, l.amount_paise, l.reference_id, coalesce(s.has_items, false) as has_items,
           sum(l.amount_paise) over (order by l.created_at, l.amount_paise desc rows between unbounded preceding and current row) as running
    from customer_ledger l left join sales s on s.id = l.reference_id
    where l.customer_id = ${customerId} order by l.created_at, l.amount_paise desc`);
  const ledger: LedgerRow[] = r.map((l) => ({
    id: l.id as string,
    at: new Date(l.created_at as string).toISOString(),
    type: l.type as string,
    description: l.description as string,
    debitPaise: n(l.amount_paise) > 0 ? n(l.amount_paise) : 0,
    creditPaise: n(l.amount_paise) < 0 ? -n(l.amount_paise) : 0,
    balancePaise: n(l.running),
    saleId: (l.reference_id as string | null) ?? null,
    hasItems: Boolean(l.has_items),
  }));
  const [visits] = await rows<Record<string, string>>(sql`
    select count(*) as bills, coalesce(sum(total_paise), 0) as spent from sales where customer_id = ${customerId}`);
  return {
    customer: { id: customer.id!, name: customer.name!, phone: customer.phone, notes: customer.notes },
    ledger,
    balancePaise: ledger.length ? ledger[ledger.length - 1].balancePaise : 0,
    totalUdharPaise: ledger.reduce((s, l) => s + l.debitPaise, 0),
    totalPaidPaise: ledger.reduce((s, l) => s + l.creditPaise, 0),
    bills: n(visits.bills),
    spentPaise: n(visits.spent),
  };
}

/** Daily sales for the last `days` days (India dates), zero-filled. */
export async function getDailySales(days = 30, now = clockNow()) {
  const today = istDate(now);
  const first = addDays(today, -(days - 1));
  const r = await rows<Record<string, string>>(sql`
    select to_char(d, 'YYYY-MM-DD') as day, coalesce(sum(s.total_paise), 0) as total, count(s.id) as bills
    from generate_series(${first}::date, ${today}::date, interval '1 day') d
    left join sales s on (s.created_at at time zone 'Asia/Kolkata')::date = d::date
    group by d order by d`);
  return r.map((d) => ({ day: d.day, totalPaise: n(d.total), bills: n(d.bills) }));
}

export type BillRow = { id: string; at: string; customer: string | null; customerId: string | null; items: number; method: string; totalPaise: number; paidPaise: number };

export async function getBillsForDay(day: string): Promise<BillRow[]> {
  const { start, end } = dayRange(day);
  const r = await rows<Record<string, string | null>>(sql`
    select s.id, s.created_at, c.name as customer, s.customer_id, s.payment_method, s.total_paise, s.paid_paise,
           (select count(*) from sale_items i where i.sale_id = s.id) as items
    from sales s left join customers c on c.id = s.customer_id
    where s.created_at >= ${iso(start)}::timestamptz and s.created_at < ${iso(end)}::timestamptz order by s.created_at desc`);
  return r.map((b) => ({
    id: b.id!,
    at: new Date(b.created_at!).toISOString(),
    customer: b.customer,
    customerId: b.customer_id,
    items: n(b.items),
    method: b.payment_method!,
    totalPaise: n(b.total_paise),
    paidPaise: n(b.paid_paise),
  }));
}

/** Best sellers by revenue in [start, end). */
export async function getTopProducts(start: Date, end: Date, limit = 5) {
  const r = await rows<Record<string, string>>(sql`
    select p.name, p.unit, sum(i.quantity) as qty, sum(i.total_paise) as revenue
    from sale_items i join sales s on s.id = i.sale_id join products p on p.id = i.product_id
    where s.created_at >= ${iso(start)}::timestamptz and s.created_at < ${iso(end)}::timestamptz
    group by p.id order by revenue desc limit ${limit}`);
  return r.map((p) => ({ name: p.name, unit: p.unit, quantity: n(p.qty), revenuePaise: n(p.revenue) }));
}

export async function getBill(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [bill] = await rows<Record<string, string | null | boolean>>(sql`
    select s.*, c.name as customer from sales s left join customers c on c.id = s.customer_id where s.id = ${id}`);
  if (!bill) return null;
  const items = await rows<Record<string, string>>(sql`
    select p.name, p.unit, i.quantity, i.unit_price_paise, i.total_paise
    from sale_items i join products p on p.id = i.product_id where i.sale_id = ${id} order by p.name`);
  return {
    id: bill.id as string,
    at: new Date(bill.created_at as string).toISOString(),
    customer: bill.customer as string | null,
    customerId: bill.customer_id as string | null,
    method: bill.payment_method as string,
    totalPaise: n(bill.total_paise),
    paidPaise: n(bill.paid_paise),
    note: bill.note as string | null,
    hasItems: Boolean(bill.has_items),
    items: items.map((i) => ({ name: i.name, unit: i.unit, quantity: n(i.quantity), unitPricePaise: n(i.unit_price_paise), totalPaise: n(i.total_paise) })),
  };
}

export type RestockGroup = { supplierId: string; supplier: string; visitDays: number[]; creditDays: number; items: { name: string; unit: string; quantity: number; minStock: number; packSize: number }[] };

/** Products below their reorder level, grouped by the supplier who sells them. */
export async function getRestockBySupplier(): Promise<RestockGroup[]> {
  const r = await rows<Record<string, string | number[]>>(sql`
    select s.id as sid, s.name as supplier, s.visit_days, s.credit_days, p.name, p.unit, p.quantity, p.min_stock, p.pack_size
    from products p join suppliers s on s.id = p.supplier_id
    where p.is_active and p.quantity < p.min_stock
    order by s.name, p.quantity / nullif(p.min_stock, 0), p.name`);
  const groups = new Map<string, RestockGroup>();
  for (const x of r) {
    const g = groups.get(x.sid as string) ?? { supplierId: x.sid as string, supplier: x.supplier as string, visitDays: x.visit_days as number[], creditDays: n(x.credit_days), items: [] };
    g.items.push({ name: x.name as string, unit: x.unit as string, quantity: n(x.quantity), minStock: n(x.min_stock), packSize: n(x.pack_size) });
    groups.set(x.sid as string, g);
  }
  return [...groups.values()];
}

/** Real names from this shop's own books, for "try saying" hints (so a new shop never sees another shop's names). */
export async function getExampleNames() {
  const top = await rows<{ name: string }>(sql`
    select p.name from products p where p.is_active
    order by (select coalesce(sum(i.quantity), 0) from sale_items i where i.product_id = p.id) desc, p.name limit 2`);
  const owing = await rows<{ name: string }>(sql`
    select c.name from customers c order by coalesce((select sum(amount_paise) from customer_ledger l where l.customer_id = c.id), 0) desc, c.name limit 2`);
  const supplier = await rows<{ name: string }>(sql`select name from suppliers order by name limit 1`);
  const short = (s: string) => s.split(/\s+/).slice(0, 2).join(" ");
  return {
    product: short(top[0]?.name ?? "chawal"),
    product2: short(top[1]?.name ?? top[0]?.name ?? "doodh"),
    customer: short(owing[0]?.name ?? "Ramesh"),
    customer2: short(owing[1]?.name ?? owing[0]?.name ?? "Suresh"),
    supplier: (supplier[0]?.name ?? "Sharma").split(/\s+/)[0],
  };
}
export type ExampleNames = Awaited<ReturnType<typeof getExampleNames>>;

export type ExpenseRow = { id: string; at: string; category: string; amountPaise: number; description: string | null; method: string };

/** Newest expenses first (rent, bills, transport...; supplier payments are separate: they are the cost of goods). */
export async function getRecentExpenses(limit = 40): Promise<ExpenseRow[]> {
  const r = await rows<Record<string, string | null>>(sql`
    select id, created_at, category::text as category, amount_paise, description, method::text as method
    from expenses order by created_at desc limit ${limit}`);
  return r.map((e) => ({ id: e.id!, at: new Date(e.created_at!).toISOString(), category: e.category!, amountPaise: n(e.amount_paise), description: e.description, method: e.method! }));
}

/** Expenses by category for [start, end), biggest first. */
export async function getExpenseBreakdown(start: Date, end: Date, ex?: Executor) {
  const r = await rows<{ category: string; total: string }>(sql`
    select category::text as category, sum(amount_paise) as total from expenses
    where created_at >= ${iso(start)}::timestamptz and created_at < ${iso(end)}::timestamptz
    group by category order by total desc`, ex);
  return r.map((x) => ({ category: x.category, totalPaise: n(x.total) }));
}

export type SupplierBalanceRow = { id: string; name: string; phone: string | null; creditDays: number; owedPaise: number; overduePaise: number; advancePaise: number; nextDueOn: string | null; lastAt: string | null };

const OWED_SQL = sql`p.total_paise - p.paid_paise - coalesce((select sum(amount_paise) from supplier_payments x where x.purchase_id = p.id), 0)`;

/** Every supplier with what the shop owes them, how much is overdue, and any advance paid. */
export async function getSupplierBalances(now = clockNow()): Promise<SupplierBalanceRow[]> {
  const today = istDate(now);
  const r = await rows<Record<string, string | null>>(sql`
    select s.id, s.name, s.phone, s.credit_days,
      (select coalesce(sum(owed), 0) from (select ${OWED_SQL} as owed from purchases p where p.supplier_id = s.id) o where owed > 0) as owed,
      (select coalesce(sum(owed), 0) from (select ${OWED_SQL} as owed, p.due_on from purchases p where p.supplier_id = s.id) o where owed > 0 and due_on < ${today}::date) as overdue,
      (select coalesce(sum(amount_paise), 0) from supplier_payments x where x.supplier_id = s.id and x.purchase_id is null) as advance,
      (select min(due_on)::text from (select ${OWED_SQL} as owed, p.due_on from purchases p where p.supplier_id = s.id) o where owed > 0) as next_due,
      greatest((select max(created_at) from purchases p where p.supplier_id = s.id), (select max(created_at) from supplier_payments x where x.supplier_id = s.id)) as last_at
    from suppliers s order by s.name`);
  return r.map((s) => ({
    id: s.id!,
    name: s.name!,
    phone: s.phone,
    creditDays: n(s.credit_days),
    owedPaise: n(s.owed),
    overduePaise: n(s.overdue),
    advancePaise: n(s.advance),
    nextDueOn: s.next_due,
    lastAt: s.last_at ? new Date(s.last_at).toISOString() : null,
  }));
}

export type SupplierEntry =
  | { kind: "delivery"; id: string; at: string; totalPaise: number; paidNowPaise: number; owedPaise: number; dueOn: string | null; items: number; method: string }
  | { kind: "payment"; id: string; at: string; amountPaise: number; method: string; advancePaise: number; note: string | null };

/** One supplier's account: deliveries and payments, newest first. A payment split across bills shows once. */
export async function getSupplierAccount(supplierId: string, now = clockNow()) {
  const [supplier] = await rows<Record<string, string | null>>(sql`select id, name, phone, credit_days from suppliers where id = ${supplierId}`);
  if (!supplier) return null;
  const [deliveries, payments] = await Promise.all([
    rows<Record<string, string | null>>(sql`
      select p.id, p.created_at, p.total_paise, p.paid_paise, p.method::text, p.due_on::text, ${OWED_SQL} as owed,
             (select count(*) from purchase_items i where i.purchase_id = p.id) as items
      from purchases p where p.supplier_id = ${supplierId}`),
    rows<Record<string, string | null>>(sql`
      select min(x.id::text) as id, x.created_at, x.method::text, sum(x.amount_paise) as amount,
             sum(case when x.purchase_id is null then x.amount_paise else 0 end) as advance, max(x.note) as note
      from supplier_payments x where x.supplier_id = ${supplierId}
      group by x.created_at, x.method`),
  ]);
  const entries: SupplierEntry[] = [
    ...deliveries.map((d) => ({
      kind: "delivery" as const,
      id: d.id!,
      at: new Date(d.created_at!).toISOString(),
      totalPaise: n(d.total_paise),
      paidNowPaise: n(d.paid_paise),
      owedPaise: Math.max(n(d.owed), 0),
      dueOn: d.due_on,
      items: n(d.items),
      method: d.method ?? "cash",
    })),
    ...payments.map((p) => ({ kind: "payment" as const, id: p.id!, at: new Date(p.created_at!).toISOString(), amountPaise: n(p.amount), method: p.method ?? "upi", advancePaise: n(p.advance), note: p.note })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const today = istDate(now);
  const open = entries.filter((e): e is Extract<SupplierEntry, { kind: "delivery" }> => e.kind === "delivery" && e.owedPaise > 0);
  const advancePaise = payments.reduce((s, p) => s + n(p.advance), 0);
  return {
    supplier: { id: supplier.id!, name: supplier.name!, phone: supplier.phone, creditDays: n(supplier.credit_days) },
    entries,
    owedPaise: open.reduce((s, e) => s + e.owedPaise, 0),
    overduePaise: open.filter((e) => (e.dueOn ?? today) < today).reduce((s, e) => s + e.owedPaise, 0),
    nextDueOn: open.map((e) => e.dueOn).filter((d): d is string => !!d).sort()[0] ?? null,
    advancePaise,
    paidPaise: payments.reduce((s, p) => s + n(p.amount), 0) + deliveries.reduce((s, d) => s + n(d.paid_paise), 0),
  };
}

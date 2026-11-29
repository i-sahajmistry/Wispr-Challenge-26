import { sql } from "drizzle-orm";
import { FLOWS_SQL } from "../engine/flows";
import type { Executor } from "./index";

/**
 * Consistency checks for the books. Each query returns the rows that break a rule;
 * an empty result means the rule holds. Used by `npm run db:check` and after seeding.
 */
const CHECKS: { name: string; query: string }[] = [
  {
    name: "Cached product stock equals the sum of its inventory movements",
    query: `select p.name, p.quantity, coalesce(sum(m.change_qty), 0) as movements
            from products p left join inventory_movements m on m.product_id = p.id
            group by p.id having p.quantity <> coalesce(sum(m.change_qty), 0)`,
  },
  { name: "No product has negative stock", query: `select name, quantity from products where quantity < 0` },
  {
    name: "Every itemised bill's total equals the sum of its items",
    query: `select s.id, s.total_paise, sum(i.total_paise) as items
            from sales s join sale_items i on i.sale_id = s.id
            group by s.id having s.total_paise <> sum(i.total_paise)`,
  },
  { name: "Bills marked as itemised have items", query: `select s.id from sales s where s.has_items and not exists (select 1 from sale_items i where i.sale_id = s.id)` },
  { name: "Paid amount is between zero and the total", query: `select id from sales where paid_paise < 0 or paid_paise > total_paise` },
  {
    name: "Unpaid part of every bill is on the customer's ledger, exactly once",
    query: `select s.id, s.total_paise - s.paid_paise as unpaid, coalesce(sum(l.amount_paise), 0) as ledger
            from sales s left join customer_ledger l on l.reference_id = s.id and l.type = 'credit_sale'
            group by s.id having s.total_paise - s.paid_paise <> coalesce(sum(l.amount_paise), 0)`,
  },
  { name: "Udhar is always tied to a customer", query: `select id from sales where customer_id is null and paid_paise < total_paise` },
  {
    name: "Stock deducted for each bill matches its items",
    query: `select i.sale_id, i.product_id, i.q as sold, coalesce(m.q, 0) as deducted
            from (select sale_id, product_id, sum(quantity) as q from sale_items group by 1, 2) i
            left join (select reference_id, product_id, -sum(change_qty) as q from inventory_movements where reason = 'sale' group by 1, 2) m
              on m.reference_id = i.sale_id and m.product_id = i.product_id
            where i.q <> coalesce(m.q, 0)`,
  },
  {
    name: "No stray sale movements or ledger entries without their bill",
    query: `select 'movement' as kind, m.id from inventory_movements m
              where m.reason = 'sale' and not exists (select 1 from sale_items i where i.sale_id = m.reference_id and i.product_id = m.product_id)
            union all
            select 'ledger', l.id from customer_ledger l
              where l.type = 'credit_sale' and not exists (select 1 from sales s where s.id = l.reference_id)`,
  },
  {
    name: "Every purchase's total equals the sum of its items",
    query: `select p.id from purchases p join purchase_items i on i.purchase_id = p.id
            group by p.id having p.total_paise <> sum(i.total_paise)`,
  },
  {
    name: "No customer's running udhar balance goes below zero (no unrecorded advances)",
    query: `select customer_id, min(running) as lowest from (
              select customer_id, sum(amount_paise) over (partition by customer_id order by created_at, amount_paise desc
                     rows between unbounded preceding and current row) as running
              from customer_ledger) t
            group by customer_id having min(running) < 0`,
  },
  { name: "Repayments are negative and credit entries positive", query: `select id from customer_ledger where (type = 'repayment' and amount_paise >= 0) or (type = 'credit_sale' and amount_paise <= 0)` },
  {
    name: "Cash drawer and bank never end a day below zero",
    query: `select day, account, balance from (
              select day, account, sum(total) over (partition by account order by day) as balance
              from (select (at at time zone 'Asia/Kolkata')::date as day, account, sum(amount) as total from (${FLOWS_SQL}) f group by 1, 2) d
            ) b where balance < 0`,
  },
  {
    name: "Supplier payments never exceed what a bill was owed",
    query: `select p.id, p.total_paise - p.paid_paise as owed, sum(sp.amount_paise) as paid
            from purchases p join supplier_payments sp on sp.purchase_id = p.id
            group by p.id having sum(sp.amount_paise) > p.total_paise - p.paid_paise`,
  },
  { name: "Every unpaid supplier bill has a due date", query: `select id from purchases where paid_paise < total_paise and due_on is null` },
  { name: "Drawer/bank transfers balance out", query: `select sum(amount_paise) as net from cash_entries where kind = 'deposit' having sum(amount_paise) <> 0` },
];

export async function runChecks(db: Executor) {
  const results: { name: string; ok: boolean; failures: number; sample: unknown[] }[] = [];
  for (const check of CHECKS) {
    const res = await db.execute(sql.raw(check.query));
    const rows = (res as unknown as { rows: unknown[] }).rows;
    results.push({ name: check.name, ok: rows.length === 0, failures: rows.length, sample: rows.slice(0, 3) });
  }
  return results;
}

/** A quick look at the demo numbers, to judge whether they are believable. */
export async function stats(db: Executor) {
  const q = async (query: string) => (await db.execute(sql.raw(query)) as unknown as { rows: Record<string, unknown>[] }).rows;
  return {
    range: await q(`select min(created_at at time zone 'Asia/Kolkata')::date as first_day, max(created_at at time zone 'Asia/Kolkata') as last_bill, count(*) as bills from sales`),
    monthly: await q(`select to_char(created_at at time zone 'Asia/Kolkata', 'YYYY-MM') as month, count(*) as bills,
                        round(sum(total_paise) / 100.0) as revenue_rs, round(avg(total_paise) / 100.0) as avg_bill_rs,
                        round(100.0 * sum(case when payment_method = 'cash' then total_paise else 0 end) / sum(total_paise)) as cash_pct,
                        round(100.0 * sum(case when payment_method = 'upi' then total_paise else 0 end) / sum(total_paise)) as upi_pct,
                        round(100.0 * sum(case when payment_method in ('credit','mixed') then total_paise else 0 end) / sum(total_paise)) as credit_pct
                      from sales group by 1 order by 1`),
    grossProfitByMonth: await q(`select to_char(s.created_at at time zone 'Asia/Kolkata', 'YYYY-MM') as month,
                        round(sum(i.total_paise - round(i.quantity * i.cost_price_paise)) / 100.0) as gross_profit_rs,
                        round(100.0 * sum(i.total_paise - round(i.quantity * i.cost_price_paise)) / sum(i.total_paise), 1) as margin_pct
                      from sale_items i join sales s on s.id = i.sale_id group by 1 order by 1`),
    expensesByMonth: await q(`select to_char(created_at at time zone 'Asia/Kolkata', 'YYYY-MM') as month, round(sum(amount_paise) / 100.0) as expenses_rs from expenses group by 1 order by 1`),
    today: await q(`select count(*) as bills, coalesce(round(sum(total_paise) / 100.0), 0) as revenue_rs from sales
                    where (created_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date`),
    udhar: await q(`select c.name, round(sum(l.amount_paise) / 100.0) as owes_rs from customer_ledger l join customers c on c.id = l.customer_id
                    group by c.name having sum(l.amount_paise) > 0 order by 2 desc`),
    lowStock: await q(`select name, quantity, min_stock, unit from products where quantity < min_stock order by name`),
    // Paid at delivery and paid later (supplier_payments linked to the bill) both reduce what's due.
    supplierDues: await q(`select s.name, round(sum(p.total_paise - p.paid_paise - coalesce(sp.paid, 0)) / 100.0) as due_rs
                           from purchases p join suppliers s on s.id = p.supplier_id
                           left join (select purchase_id, sum(amount_paise) as paid from supplier_payments where purchase_id is not null group by purchase_id) sp on sp.purchase_id = p.id
                           group by s.name having sum(p.total_paise - p.paid_paise - coalesce(sp.paid, 0)) > 0 order by 2 desc`),
  };
}

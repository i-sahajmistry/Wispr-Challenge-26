import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { addDays, istDate, clockNow } from "@/lib/time";

// Udhaar risk, learned from how each customer has actually paid: the days between a credit and the
// repayments that cleared it. Used for "who to chase", overdue flags and a safe credit limit per customer.

async function rows<T>(query: SQL): Promise<T[]> {
  const db = await getDb();
  return ((await db.execute(query)) as unknown as { rows: T[] }).rows;
}
const n = (v: unknown) => Number(v ?? 0);
const DAY = 86_400_000;
const HISTORY_DAYS = 90;

export type CreditBook = Awaited<ReturnType<typeof loadCreditBook>>;

/** Repayments are matched to the oldest open credit (first in, first out); the gaps are each customer's own payment lags. */
export async function loadCreditBook(now = clockNow()) {
  const today = istDate(now);
  const from = addDays(today, -HISTORY_DAYS);
  const [customers, ledger, [books]] = await Promise.all([
    rows<{ id: string; name: string }>(sql`select id, name from customers order by name`),
    rows<{ customer_id: string; amount: string; at: string }>(sql`
      select customer_id, amount_paise as amount, to_char(created_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as at
      from customer_ledger order by created_at, id`),
    rows<{ rev: string; cogs: string; first: string | null }>(sql`
      select coalesce(sum(s.total_paise), 0) as rev,
             coalesce(sum((select sum(i.quantity * i.cost_price_paise) from sale_items i where i.sale_id = s.id)), 0) as cogs,
             to_char(min(s.created_at) at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as first
      from sales s where s.created_at >= (${from}::date::timestamp at time zone 'Asia/Kolkata')`),
  ]);
  const index = new Map(customers.map((c, i) => [c.id, i]));
  const lags = customers.map(() => [] as number[]);
  const open = customers.map(() => [] as { amount: number; issued: string }[]);
  for (const e of ledger) {
    const c = index.get(e.customer_id);
    if (c === undefined) continue;
    const amount = n(e.amount);
    if (amount > 0) open[c].push({ amount, issued: e.at });
    else {
      let left = -amount;
      while (left > 0 && open[c].length) {
        const o = open[c][0];
        lags[c].push(Math.max(1, Math.round((Date.parse(e.at) - Date.parse(o.issued)) / DAY)));
        const used = Math.min(o.amount, left);
        o.amount -= used;
        left -= used;
        if (o.amount <= 0) open[c].shift();
      }
    }
  }
  const sinceFirst = books.first ? Math.max(1, Math.round((Date.parse(today) - Date.parse(books.first)) / DAY) + 1) : 1;
  return {
    today,
    customers: customers.map((c, i) => ({ id: c.id, name: c.name, lags: lags[i].slice(-12), open: open[i].filter((o) => o.amount > 0) })),
    revenuePaise: n(books.rev),
    cogsPaise: n(books.cogs),
    tradingDays: sinceFirst,
  };
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/**
 * Each customer's repayment model, shrunk towards the shop's average so one late payment does not brand anyone:
 * mu = log of the typical days to pay, sd = spread, pd = chance the money never comes back.
 * (A slow payer is assumed likelier to default; real defaults would override that prior.)
 */
export function customerParams(book: CreditBook) {
  const logs = book.customers.flatMap((c) => c.lags.map((l) => Math.log(Math.max(l, 1))));
  const gm = logs.length >= 8 ? mean(logs) : Math.log(12);
  const sd = logs.length >= 8 ? clamp(Math.sqrt(mean(logs.map((x) => (x - mean(logs)) ** 2))), 0.3, 0.8) : 0.5;
  return {
    sd,
    byCustomer: book.customers.map((c) => {
      const mu = (c.lags.reduce((s, l) => s + Math.log(Math.max(l, 1)), 0) + 3 * gm) / (c.lags.length + 3);
      const prior = clamp(0.02 * Math.exp(2 * (mu - Math.log(12))), 0.01, 0.3);
      return { mu, pd: (25 * prior) / (c.lags.length + 25) };
    }),
  };
}

/** Outstanding udhaar by customer; overdue when older than the customer's own 75th-percentile payment time. */
export function receivablesOf(book: CreditBook) {
  const p = customerParams(book);
  return book.customers
    .map((c, i) => {
      if (!c.open.length) return null;
      const { mu, pd } = p.byCustomer[i];
      const usual = Math.round(Math.exp(mu + 0.67 * p.sd));
      const age = Math.max(...c.open.map((o) => Math.round((Date.parse(book.today) - Date.parse(o.issued)) / DAY)));
      const amountPaise = c.open.reduce((s, o) => s + o.amount, 0);
      return { id: c.id, name: c.name, amountPaise, age, usual, pd, overdue: age > usual, expectedPaise: Math.round(amountPaise * (1 - pd)) };
    })
    .filter((x) => x !== null)
    .sort((a, b) => b.amountPaise - a.amountPaise);
}

/** The most udhaar worth giving one customer: lending must pay for its default risk and financing, and one default must cost under half a day's gross profit. */
export function creditLimits(book: CreditBook) {
  const p = customerParams(book);
  const margin = 1 - book.cogsPaise / Math.max(book.revenuePaise, 1);
  const grossPerDay = (margin * book.revenuePaise) / book.tradingDays;
  return book.customers.map((c, i) => {
    const { mu, pd } = p.byCustomer[i];
    const lag = Math.exp(mu + p.sd ** 2 / 2);
    const perRupee = margin * (1 - pd) - pd * (1 - margin) - 0.001 * lag * (1 - margin);
    const limitPaise = perRupee <= 0 ? 0 : Math.min(500_000, (0.5 * grossPerDay) / Math.max(pd * (1 - margin), 1e-3));
    return { id: c.id, name: c.name, pd, perRupee, limitPaise: Math.round(limitPaise / 50_000) * 50_000 };
  });
}

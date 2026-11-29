import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { addDays, istDate, istDayStart, clockNow } from "@/lib/time";
import { balancesAt, getFixedCosts, getPayables } from "./books";
import { projectCash, type CashInput } from "./cashflow";
import { backtest, forecastDemand, productSeries, type DemandForecast, type ProductHistory } from "./demand";
import { dayFactor, dayList, festivalOn, learnSeasonality, weekdayOf } from "./seasonality";

// Loads the shop's history once and runs the demand and cash forecasts over it.

const HISTORY_DAYS = 84;
/** Keep at least this many days of the shop's usual cash needs as a cushion. */
export const BUFFER_DAYS = 3;

async function rows<T>(query: SQL): Promise<T[]> {
  const db = await getDb();
  return ((await db.execute(query)) as unknown as { rows: T[] }).rows;
}
const n = (v: unknown) => Number(v ?? 0);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** Everything the forecasts and the purchase plan need, read once. */
export async function loadShop(now = clockNow()) {
  const today = istDate(now);
  // History starts at the shop's first sale: days before it were "not open yet", not "no demand".
  const firstStocked = new Map((await rows<{ product_id: string; day: string }>(sql`select product_id, to_char(min(created_at) at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as day from inventory_movements group by 1`)).map((r) => [r.product_id, r.day]));
  const [{ first }] = await rows<{ first: string | null }>(sql`select to_char(min(created_at) at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as first from sales`);
  const window = addDays(today, -HISTORY_DAYS);
  const begin = first && first > window ? first : window;
  const days = dayList(begin, Math.max(0, Math.round((Date.parse(today) - Date.parse(begin)) / 86_400_000)));
  const start = istDayStart(begin);
  const todayStart = istDayStart(today);
  const iso = (d: Date) => d.toISOString();
  const since = (daysBack: number) => iso(istDayStart(addDays(today, -daysBack)));
  const istClock = new Date(now.getTime() + 330 * 60_000).toISOString().slice(11, 19);

  const [products, moves, shop, [timing], [split], customers, payables, obligations, [expenses], owner, balances] = await Promise.all([
    rows<{ id: string; name: string; unit: string; category: string; quantity: string; purchase_price_paise: string; selling_price_paise: string; pack_size: string; shelf_life_days: number | null; essential: boolean; supplier_id: string | null; supplier: string | null; credit_days: number | null; visit_days: number[] | null }>(sql`
      select p.id, p.name, p.unit, p.category, p.quantity, p.purchase_price_paise, p.selling_price_paise, p.pack_size, p.shelf_life_days, p.essential,
             s.id as supplier_id, s.name as supplier, s.credit_days, s.visit_days
      from products p left join suppliers s on s.id = p.supplier_id where p.is_active order by p.name`),
    rows<{ product_id: string; day: string; sold: string; received: string; net: string }>(sql`
      select product_id, to_char(created_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as day,
             sum(case when reason = 'sale' then -change_qty else 0 end) as sold,
             sum(greatest(change_qty, 0)) as received, sum(change_qty) as net
      from inventory_movements where created_at >= ${iso(start)}::timestamptz group by 1, 2`),
    rows<{ day: string; total: string }>(sql`
      select to_char(created_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as day, sum(total_paise) as total
      from sales where created_at >= ${iso(start)}::timestamptz and created_at < ${iso(todayStart)}::timestamptz group by 1`),
    // How much of a day's selling usually happens after this time of day.
    rows<{ after: string; total: string }>(sql`
      select coalesce(sum(case when (created_at at time zone 'Asia/Kolkata')::time > ${istClock}::time then total_paise else 0 end), 0) as after,
             coalesce(sum(total_paise), 0) as total
      from sales where created_at >= ${since(28)}::timestamptz and created_at < ${iso(todayStart)}::timestamptz`),
    rows<{ paid: string; total: string }>(sql`
      select coalesce(sum(paid_paise), 0) as paid, coalesce(sum(total_paise), 0) as total
      from sales where created_at >= ${since(28)}::timestamptz and created_at < ${iso(todayStart)}::timestamptz`),
    rows<{ id: string; name: string; owed: string; repaid: string; credit: string; payments: string; last_paid: string | null }>(sql`
      select c.id, c.name, coalesce(sum(l.amount_paise), 0) as owed,
             coalesce(-sum(l.amount_paise) filter (where l.type = 'repayment' and l.created_at >= ${since(56)}::timestamptz), 0) as repaid,
             coalesce(sum(l.amount_paise) filter (where l.type = 'credit_sale' and l.created_at >= ${since(56)}::timestamptz), 0) as credit,
             count(*) filter (where l.type = 'repayment' and l.created_at >= ${since(56)}::timestamptz) as payments,
             to_char(max(l.created_at) filter (where l.type = 'repayment') at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as last_paid
      from customers c join customer_ledger l on l.customer_id = c.id group by c.id, c.name`),
    getPayables(now),
    getFixedCosts(),
    rows<{ total: string }>(sql`
      select coalesce(sum(amount_paise), 0) as total from expenses
      where category not in ('rent', 'salary', 'electricity') and created_at >= ${since(28)}::timestamptz and created_at < ${iso(todayStart)}::timestamptz`),
    rows<{ day: string; amount: string }>(sql`
      select to_char(created_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as day, -amount_paise as amount
      from cash_entries where kind = 'owner_withdrawal' and created_at >= ${since(56)}::timestamptz`),
    balancesAt(new Date(now.getTime() + 1)),
  ]);

  // Product histories
  const per = new Map<string, Map<string, { sold: number; received: number; net: number }>>();
  const todayNet = new Map<string, number>();
  const receipts = new Map<string, { on: string; qty: number }[]>();
  for (const m of moves) {
    if (n(m.received) > 0) (receipts.get(m.product_id) ?? receipts.set(m.product_id, []).get(m.product_id)!).push({ on: m.day, qty: n(m.received) });
    if (m.day === today) {
      todayNet.set(m.product_id, n(m.net));
      continue;
    }
    (per.get(m.product_id) ?? per.set(m.product_id, new Map()).get(m.product_id)!).set(m.day, { sold: n(m.sold), received: n(m.received), net: n(m.net) });
  }
  const history: ProductHistory[] = products.map((p) => ({
    id: p.id,
    name: p.name,
    unit: p.unit,
    category: p.category,
    stock: n(p.quantity),
    costPaise: n(p.purchase_price_paise),
    pricePaise: n(p.selling_price_paise),
    packSize: n(p.pack_size) || 1,
    shelfLifeDays: p.shelf_life_days,
    essential: p.essential,
    supplier: p.supplier_id ? { id: p.supplier_id, name: p.supplier!, creditDays: p.credit_days ?? 0, visitDays: p.visit_days ?? [] } : null,
    firstStockedOn: firstStocked.get(p.id) ?? null,
    ...productSeries(days, n(p.quantity), per.get(p.id) ?? new Map(), todayNet.get(p.id) ?? 0),
    receipts: (receipts.get(p.id) ?? []).sort((a, b) => b.on.localeCompare(a.on)),
  }));

  // The shop's rhythm and normal day, from daily sales.
  const shopByDay = new Map(shop.map((x) => [x.day, n(x.total)]));
  const shopSales = days.map((d) => shopByDay.get(d) ?? 0);
  const seasonality = learnSeasonality(days, shopSales);
  const recent = days.map((d, i) => ({ d, i })).filter(({ d, i }) => i >= days.length - 28 && !festivalOn(d) && shopSales[i] > 0);
  const deseason = recent.map(({ d, i }) => shopSales[i] / dayFactor(seasonality, d));
  const salesPerDay = deseason.length ? sum(deseason) / deseason.length : 0;
  const swing = salesPerDay > 0 && deseason.length > 1 ? Math.sqrt(sum(deseason.map((x) => (x / salesPerDay - 1) ** 2)) / (deseason.length - 1)) : 0.15;
  const todayRemaining = n(timing.total) > 0 ? n(timing.after) / n(timing.total) : 0.5;

  // Customers' own pace of paying back, from the last 8 weeks.
  const late = (c: (typeof customers)[number]) => {
    if (n(c.owed) <= 0) return false;
    const gap = n(c.payments) > 0 ? 56 / n(c.payments) : 56;
    const since = c.last_paid ? (Date.parse(today) - Date.parse(c.last_paid)) / 86_400_000 : 999;
    return since > Math.max(14, 2 * gap);
  };
  const owing = customers
    .filter((c) => n(c.owed) > 0 || n(c.credit) > 0)
    .map((c) => ({ id: c.id, name: c.name, lastPaidOn: c.last_paid, owedPaise: Math.max(0, n(c.owed)), repaidPerDayPaise: n(c.repaid) / 56, creditPerDayPaise: n(c.credit) / 56, late: late(c) }));

  // Owner's weekly take-home: the usual weekday and the average week.
  const weekdays = owner.map((o) => weekdayOf(o.day));
  const usual = weekdays.length ? [0, 1, 2, 3, 4, 5, 6].reduce((best, w) => (weekdays.filter((x) => x === w).length > weekdays.filter((x) => x === best).length ? w : best), weekdays[0]) : null;

  return {
    today,
    days,
    history,
    shopSales,
    seasonality,
    todayRemaining,
    salesPerDayPaise: salesPerDay,
    salesSwing: swing,
    paidShare: n(split.total) > 0 ? n(split.paid) / n(split.total) : 0.8,
    customers: owing,
    payables,
    obligations,
    expensesPerDayPaise: n(expenses.total) / 28,
    owner: usual === null ? null : { weekday: usual, amountPaise: Math.round(sum(owner.map((o) => n(o.amount))) / 8) },
    ownerTakenToday: owner.some((o) => o.day === today),
    balances,
  };
}

export type Shop = Awaited<ReturnType<typeof loadShop>>;

export const demandFor = (shop: Shop, horizon: number) =>
  forecastDemand({ today: shop.today, todayRemaining: shop.todayRemaining, days: shop.days, seasonality: shop.seasonality, products: shop.history, horizon });

/**
 * The cash projection's inputs. Each supplier's next delivery is `firstOrders` (paise by supplier
 * id) when given, else the forecast's recommended order; later deliveries replace what sold.
 */
export function cashInputFor(shop: Shop, demand: DemandForecast, horizon: number, firstOrders?: Map<string, number>): CashInput {
  const bySupplier = new Map<string, CashInput["restock"][number]>();
  const forecastOf = new Map(demand.products.map((f) => [f.id, f]));
  for (const p of shop.history) {
    if (!p.supplier) continue;
    const f = forecastOf.get(p.id)!;
    const s = bySupplier.get(p.supplier.id) ?? { supplier: p.supplier.name, creditDays: p.supplier.creditDays, visitDays: p.supplier.visitDays, firstOrderPaise: firstOrders?.get(p.supplier.id) ?? 0, dailyCostPaise: new Array(horizon).fill(0) };
    if (!firstOrders) s.firstOrderPaise += f.order.costPaise;
    f.daily.slice(0, horizon).forEach((q, d) => (s.dailyCostPaise[d] += q * p.costPaise));
    bySupplier.set(p.supplier.id, s);
  }
  const restock = [...bySupplier.values()];
  const fixedPerDay = sum(shop.obligations.filter((o) => o.recurrence === "monthly").map((o) => o.amountPaise)) / 30;
  // The cushion: a few days of running costs and pay-on-delivery stock (from the usual orders).
  const usualDaily = new Map<string, number[]>();
  for (const p of shop.history) {
    if (!p.supplier || p.supplier.creditDays > 0) continue;
    const f = forecastOf.get(p.id)!;
    usualDaily.set(p.id, f.daily.slice(1, horizon).map((q) => q * p.costPaise));
  }
  const payOnDelivery = sum([...usualDaily.values()].map((xs) => sum(xs))) / Math.max(1, horizon - 1);
  const bufferPaise = Math.round((BUFFER_DAYS * (shop.expensesPerDayPaise + fixedPerDay + payOnDelivery)) / 100_000) * 100_000;
  return {
    today: shop.today,
    todayRemaining: shop.todayRemaining,
    horizon,
    startPaise: shop.balances.cash + shop.balances.bank,
    seasonality: shop.seasonality,
    salesPerDayPaise: shop.salesPerDayPaise,
    salesSwing: shop.salesSwing,
    paidShare: shop.paidShare,
    customers: shop.customers,
    bills: shop.payables.bills.map((b) => ({ on: b.dueOn, title: b.supplier, amountPaise: b.owedPaise })),
    obligations: shop.obligations.map((o) => ({ title: o.title, kind: o.kind, amountPaise: o.amountPaise, nextDueOn: o.nextDueOn, recurrence: o.recurrence })),
    expensesPerDayPaise: shop.expensesPerDayPaise,
    owner: shop.owner,
    ownerTakenToday: shop.ownerTakenToday,
    restock,
    bufferPaise,
  };
}

export async function getForecast(horizon = 7, now = clockNow()) {
  const shop = await loadShop(now);
  const demand = demandFor(shop, horizon);
  const cash = projectCash(cashInputFor(shop, demand, horizon));
  return {
    today: shop.today,
    horizon,
    balances: shop.balances,
    demand,
    cash,
    seasonality: shop.seasonality,
    salesPerDayPaise: Math.round(shop.salesPerDayPaise),
    lateCustomers: shop.customers.filter((c) => c.late).sort((a, b) => b.owedPaise - a.owedPaise),
    accuracy: backtest(shop.days, shop.shopSales, shop.history),
  };
}

export type Forecast = Awaited<ReturnType<typeof getForecast>>;

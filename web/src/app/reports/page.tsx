import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { AlertIcon, BoxIcon, CartIcon, ChartIcon, ClockIcon, ReceiptIcon, SunIcon, TrendIcon, TruckIcon, UsersIcon, WalletIcon } from "@/components/ui/icons";
import { Card, CardHeader, PageTitle, Skeleton, StatCard } from "@/components/ui/kit";
import { getCashPosition, getPeriodBooks } from "@/lib/engine/books";
import { formatQty, formatRs } from "@/lib/format";
import { getI18n } from "@/lib/i18n/server";
import { stockHealth } from "@/lib/inventory";
import { getCustomers, getExpenseBreakdown, getInventory, getTopProducts } from "@/lib/queries";
import { istDate, istRange, clockNow } from "@/lib/time";

export const metadata: Metadata = { title: "Reports · Dukaan CFO" };

type Period = "today" | "week" | "month";

export default function ReportsPage({ searchParams }: PageProps<"/reports">) {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <Suspense fallback={<Skeleton className="h-[44rem]" />}>
        <Reports searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Reports({ searchParams }: { searchParams: PageProps<"/reports">["searchParams"] }) {
  await connection();
  const { t, locale } = await getI18n();
  const sp = await searchParams;
  const period: Period = sp.p === "today" || sp.p === "week" ? sp.p : "month";
  const now = clockNow();
  const today = istDate(now);
  const { start, end } = istRange(period, now);
  const from = istDate(start);
  const [books, cash, items, customers, expenses, top] = await Promise.all([
    getPeriodBooks(from, today, now),
    getCashPosition(now),
    getInventory(),
    getCustomers(),
    getExpenseBreakdown(start, end),
    getTopProducts(start, end, 5),
  ]);
  const health = items.map((p) => ({ p, h: stockHealth(p, now.getTime()) }));
  const reorder = health.filter(({ h }) => h.state === "low" || h.state === "out");
  const dead = health.filter(({ h }) => h.state === "dead");
  const slow = health.filter(({ h }) => h.state === "slow");
  const inventoryValue = items.reduce((s, p) => s + Math.round(p.quantity * p.purchasePricePaise), 0);
  const deadPaise = dead.reduce((s, x) => s + x.h.lockedPaise, 0);
  const slowPaise = slow.reduce((s, x) => s + x.h.lockedPaise, 0);
  const overdue = customers.filter((c) => c.balancePaise > 0 && now.getTime() - (c.lastPayment ? Date.parse(c.lastPayment) : 0) > 30 * 86_400_000);
  const overduePaise = overdue.reduce((s, c) => s + c.balancePaise, 0);
  const net = books.pnl.netProfitPaise;
  const spent = books.pnl.variableExpensesPaise + books.pnl.fixedAllocationPaise;
  const empty = books.bills === 0 && items.length === 0;

  const attention: { href: string; text: string; tone: "red" | "amber" }[] = [];
  if (reorder.length) attention.push({ href: "/inventory?filter=low", tone: "red", text: t("{n} items need reordering (about {amount}); {out} are already out of stock.", { n: reorder.length, amount: formatRs(reorder.reduce((s, x) => s + x.h.reorderPaise, 0)), out: reorder.filter((x) => x.h.state === "out").length }) });
  if (deadPaise > 0) attention.push({ href: "/inventory?filter=dead", tone: "amber", text: t("{amount} is tied up in dead stock ({n} items, no sale in 30+ days).", { amount: formatRs(deadPaise), n: dead.length }) });
  if (overdue.length) attention.push({ href: "/customers", tone: "red", text: t("{n} customers have not paid in 30+ days: {amount} to collect.", { n: overdue.length, amount: formatRs(overduePaise) }) });
  if (cash.duePaise > cash.availablePaise) attention.push({ href: "/expenses", tone: "red", text: t("{due} falls due in the next 7 days but you have {have} in hand.", { due: formatRs(cash.duePaise), have: formatRs(cash.availablePaise) }) });
  else if (cash.duePaise > 0) attention.push({ href: "/expenses", tone: "amber", text: t("{due} falls due in the next 7 days. You have {have}.", { due: formatRs(cash.duePaise), have: formatRs(cash.availablePaise) }) });
  if (net < 0 && books.bills > 0) attention.push({ href: "/profit", tone: "red", text: t("This period is running at a loss of {amount}. See where the money went.", { amount: formatRs(-net) }) });

  const periods: [Period, string][] = [["today", t("Today")], ["week", t("This week")], ["month", t("This month")]];
  const more = [
    { href: "/profit", icon: ChartIcon, title: t("Profit & Cash"), hint: t("Real earnings and cash in hand") },
    { href: "/sales", icon: CartIcon, title: t("Daily report"), hint: t("Sales, best sellers and bills of any day") },
    { href: "/forecast", icon: TrendIcon, title: t("Forecast"), hint: t("Cash and stock for the next 30 days") },
    { href: "/plan", icon: TruckIcon, title: t("What to Buy"), hint: t("The best stock for your budget") },
    { href: "/simulate", icon: AlertIcon, title: t("What If…"), hint: t("Try a decision before you make it") },
    { href: "/day", icon: SunIcon, title: t("My Day"), hint: t("Morning to night, balance the cash") },
  ];

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageTitle title={t("Reports")} subtitle={t("Sales, expenses, credit, cash and inventory together. Tap any number to see what is behind it.")} />
        <div role="group" aria-label={t("Period")} className="grid w-full grid-cols-3 gap-2 sm:flex sm:w-auto">
          {periods.map(([p, label]) => (
            <Link key={p} href={`/reports?p=${p}`} aria-current={p === period ? "page" : undefined} className={`flex min-h-11 items-center justify-center whitespace-nowrap rounded-full border px-2 text-base font-semibold sm:px-5 ${p === period ? "border-brand bg-brand text-white" : "border-line bg-card hover:border-brand"}`}>
              {label}
            </Link>
          ))}
        </div>
      </div>

      {empty && <Card><p className="text-lg text-muted">{t("Nothing to report yet. Record your first sale and this page fills in by itself.")}</p><Link href="/sell" className="mt-3 inline-flex min-h-12 items-center rounded-xl bg-brand px-5 font-bold text-white">{t("Make a bill")}</Link></Card>}

      <section aria-label={t("How the shop did")} className="grid grid-cols-2 gap-3 sm:gap-4 [&>:last-child:nth-child(odd)]:col-span-2 sm:[&>:last-child:nth-child(odd)]:col-span-1 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard href="/sales" icon={<CartIcon size={30} />} label={t("Sales")} value={formatRs(books.pnl.revenuePaise)} note={t("{n} bills · {margin}% gross margin", { n: books.bills, margin: Math.round(books.pnl.marginPct) })} />
        <StatCard href="/expenses" icon={<ReceiptIcon size={30} />} tone="amber" label={t("Expenses")} value={formatRs(spent)} note={t("rent, salary, bills and other costs")} />
        <StatCard href="/profit" icon={<ChartIcon size={30} />} tone={net < 0 ? "red" : "green"} label={net < 0 ? t("Net loss") : t("Net profit")} value={formatRs(Math.abs(net))} note={t("after goods and all expenses")} />
        <StatCard href="/profit" icon={<WalletIcon size={30} />} tone="blue" label={t("Cash available")} value={formatRs(cash.availablePaise)} note={t("Drawer {cash} · Bank {bank}", { cash: formatRs(cash.cashPaise), bank: formatRs(cash.bankPaise) })} />
      </section>

      <section aria-label={t("What is tied up")} className="grid grid-cols-2 gap-3 sm:gap-4 [&>:last-child:nth-child(odd)]:col-span-2 sm:[&>:last-child:nth-child(odd)]:col-span-1 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard href="/customers" icon={<UsersIcon size={30} />} tone="amber" label={t("Credit to collect")} value={formatRs(cash.receivablePaise)} note={t("from {n} customers", { n: cash.receivableCustomers })} />
        <StatCard href="/expenses" icon={<TruckIcon size={30} />} tone={cash.overduePayablePaise > 0 ? "red" : "blue"} label={t("Owed to suppliers")} value={formatRs(cash.payablePaise)} note={cash.overduePayablePaise > 0 ? t("{amount} is overdue", { amount: formatRs(cash.overduePayablePaise) }) : t("Nothing overdue")} />
        <StatCard href="/inventory" icon={<BoxIcon size={30} />} tone="blue" label={t("Inventory value")} value={formatRs(inventoryValue)} note={t("{n} products", { n: items.length })} />
        <StatCard href="/inventory?filter=dead" icon={<ClockIcon size={30} />} tone={deadPaise + slowPaise > 0 ? "amber" : "green"} label={t("Dead + slow stock")} value={formatRs(deadPaise + slowPaise)} note={t("cash sitting on the shelf")} />
      </section>

      {attention.length > 0 && (
        <Card>
          <CardHeader icon={<AlertIcon size={24} className="text-warn-mark" />} title={t("Needs your attention")} />
          <ul className="flex flex-col gap-2">
            {attention.map((a) => (
              <li key={a.href + a.text}>
                <Link href={a.href} className={`flex items-start gap-3 rounded-xl border p-3 text-base hover:shadow-sm ${a.tone === "red" ? "border-red-200 bg-danger-soft" : "border-amber-200 bg-warn-soft"}`}>
                  <span className="flex-1">{a.text}</span>
                  <span aria-hidden="true">→</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader icon={<CartIcon size={24} className="text-brand-dark" />} title={t("Best sellers")} href="/sales" linkLabel={t("Daily report")} />
          {top.length === 0 ? <p className="py-4 text-muted">{t("No sales in this period.")}</p> : (
            <ol className="divide-y divide-line">
              {top.map((p, i) => (
                <li key={p.name} className="flex items-center justify-between gap-3 py-3">
                  <span className="min-w-0 truncate font-medium">{i + 1}. {p.name} <span className="text-muted">· {formatQty(p.quantity, p.unit, locale)}</span></span>
                  <b className="num">{formatRs(p.revenuePaise)}</b>
                </li>
              ))}
            </ol>
          )}
        </Card>
        <Card>
          <CardHeader icon={<ReceiptIcon size={24} className="text-muted" />} title={t("Expenses by type")} href="/expenses" linkLabel={t("Expenses")} />
          {expenses.length === 0 ? <p className="py-4 text-muted">{t("No expenses in this period.")}</p> : (
            <ul className="divide-y divide-line">
              {expenses.map((e) => (
                <li key={e.category} className="flex items-center justify-between gap-3 py-3"><span className="font-medium capitalize">{t(e.category)}</span><b className="num">{formatRs(e.totalPaise)}</b></li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <section aria-label={t("Go deeper")} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {more.map((m) => (
          <Link key={m.href} href={m.href} className="flex items-center gap-4 rounded-2xl border border-line bg-card p-5 shadow-sm transition hover:-translate-y-0.5 hover:border-brand hover:shadow-md">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand-dark"><m.icon size={26} /></span>
            <span><span className="block text-lg font-bold">{m.title}</span><span className="block text-base text-muted">{m.hint}</span></span>
          </Link>
        ))}
      </section>
    </>
  );
}

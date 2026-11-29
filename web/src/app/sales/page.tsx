import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { ArrowLeftIcon, ArrowRightIcon, ChartIcon, ReceiptIcon, UsersIcon, WalletIcon } from "@/components/ui/icons";
import { Badge, Card, CardHeader, EmptyState, Skeleton, StatCard } from "@/components/ui/kit";
import { formatDate, formatINR, formatQty, formatTime, formatWeekday, PAYMENT_LABEL } from "@/lib/format";
import { getI18n } from "@/lib/i18n/server";
import { dayRange, getBillsForDay, getDailySales, getPeriodSummary, getTopProducts } from "@/lib/queries";
import { addDays, istDate } from "@/lib/time";
import SalesChart from "./SalesChart";

export const metadata: Metadata = { title: "Daily Report · Dukaan CFO" };

const at = (day: string) => new Date(`${day}T12:00:00+05:30`);

export default function SalesPage({ searchParams }: PageProps<"/sales">) {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <Suspense
        fallback={
          <>
            <Skeleton className="h-16 w-1/2" />
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <Skeleton className="h-32" />
              <Skeleton className="h-32" />
              <Skeleton className="h-32" />
              <Skeleton className="h-32" />
            </div>
            <Skeleton className="h-80" />
          </>
        }
      >
        <Report searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Report({ searchParams }: { searchParams: PageProps<"/sales">["searchParams"] }) {
  await connection();
  const { t, locale } = await getI18n();
  const today = istDate();
  const raw = (await searchParams).day;
  const asked = typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw) && !Number.isNaN(Date.parse(raw)) ? raw : today;
  const day = asked > today ? today : asked;
  const { start, end } = dayRange(day);
  const [summary, daily, bills, top] = await Promise.all([getPeriodSummary(start, end), getDailySales(30), getBillsForDay(day), getTopProducts(start, end, 5)]);
  const isToday = day === today;
  const profitAfterExpenses = summary.grossProfitPaise - summary.expensesPaise;

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold leading-tight sm:text-[32px]">{isToday ? t("Today's Report") : t("Daily Report")}</h1>
          <p className="text-lg text-muted">
            {formatWeekday(at(day), locale)}, {formatDate(at(day), locale)}
            {isToday && ` · ${t("so far")}`}
          </p>
        </div>
        <nav aria-label={t("Change day")} className="flex flex-wrap gap-2">
          <Link href={`/sales?day=${addDays(day, -1)}`} className="flex min-h-12 items-center gap-2 rounded-xl border border-line bg-card px-4 text-base font-semibold hover:border-brand">
            <ArrowLeftIcon size={20} /> {t("Previous day")}
          </Link>
          {!isToday && (
            <>
              <Link href={`/sales?day=${addDays(day, 1)}`} className="flex min-h-12 items-center gap-2 rounded-xl border border-line bg-card px-4 text-base font-semibold hover:border-brand">
                {t("Next day")} <ArrowRightIcon size={20} />
              </Link>
              <Link href="/sales" className="flex min-h-12 items-center rounded-xl bg-brand px-4 text-base font-semibold text-white hover:bg-brand-dark">
                {t("Today")}
              </Link>
            </>
          )}
        </nav>
      </div>

      <section aria-label={t("Day summary")} className="grid grid-cols-2 gap-3 sm:gap-4 [&>:last-child:nth-child(odd)]:col-span-2 sm:[&>:last-child:nth-child(odd)]:col-span-1 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard icon={<ReceiptIcon size={30} />} label={t("Total Sales")} value={formatINR(summary.salesPaise)} note={t("{n} bills", { n: summary.bills })} />
        <StatCard icon={<WalletIcon size={30} />} tone="blue" label={t("Money Received")} value={formatINR(summary.collectedPaise)} note={t("cash + UPI")} />
        <StatCard icon={<UsersIcon size={30} />} tone="amber" label={t("Credit Given")} value={formatINR(summary.udharGivenPaise)} note={t("not paid yet")} />
        <StatCard
          icon={<ChartIcon size={30} />}
          tone={profitAfterExpenses >= 0 ? "green" : "red"}
          label={t("Estimated Profit")}
          value={formatINR(summary.grossProfitPaise)}
          note={summary.expensesPaise ? t("{profit} after {expenses} expenses", { profit: formatINR(profitAfterExpenses), expenses: formatINR(summary.expensesPaise) }) : t("before expenses")}
        />
      </section>

      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <Card>
          <SalesChart days={daily} selected={day} />
        </Card>
        <Card>
          <CardHeader title={t("Where the money came from")} />
          <dl className="flex flex-col divide-y divide-line">
            {(
              [
                [t("Cash sales"), summary.cashPaise],
                [t("UPI sales"), summary.upiPaise],
                [t("Credit paid back (cash)"), summary.repaidCashPaise],
                [t("Credit paid back (UPI)"), summary.repaidUpiPaise],
              ] as const
            ).map(([label, v]) => (
              <div key={label} className="flex items-center justify-between gap-3 py-3">
                <dt className="text-muted">{label}</dt>
                <dd className="num font-semibold">{formatINR(v)}</dd>
              </div>
            ))}
            <div className="flex items-center justify-between gap-3 py-3">
              <dt className="font-bold">{t("Total received")}</dt>
              <dd className="num text-xl font-bold text-brand-dark">{formatINR(summary.collectedPaise)}</dd>
            </div>
            {summary.expensesPaise > 0 && (
              <div className="flex items-center justify-between gap-3 py-3">
                <dt className="text-muted">{t("Expenses paid")}</dt>
                <dd className="num font-semibold text-danger">−{formatINR(summary.expensesPaise)}</dd>
              </div>
            )}
          </dl>
          {summary.grossProfitEstimated && <p className="mt-3 text-sm text-faint">{t("Profit is estimated for credit entries recorded without items.")}</p>}
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_2fr]">
        <Card>
          <CardHeader title={t("Best sellers")} />
          {top.length === 0 ? (
            <EmptyState title={t("No items were sold on this day.")} />
          ) : (
            <ol className="flex flex-col divide-y divide-line">
              {top.map((p, i) => (
                <li key={p.name} className="flex items-center gap-3 py-3">
                  <span className="num flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-page text-base font-bold text-muted">{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{p.name}</p>
                    <p className="num text-base text-muted">{t("{qty} sold", { qty: formatQty(p.quantity, p.unit, locale) })}</p>
                  </div>
                  <span className="num font-bold">{formatINR(p.revenuePaise)}</span>
                </li>
              ))}
            </ol>
          )}
        </Card>

        <Card>
          <CardHeader title={t("Bills ({n})", { n: bills.length })} />
          {bills.length === 0 ? (
            <EmptyState title={isToday ? t("No bills yet today. Record the first sale!") : t("No bills were made on this day.")} />
          ) : (
            <ul className="flex max-h-[520px] flex-col divide-y divide-line overflow-y-auto pr-1">
              {bills.map((b) => (
                <li key={b.id}>
                  <Link href={`/sales/${b.id}`} className="flex min-h-14 items-center gap-3 rounded-lg px-2 py-2 hover:bg-page">
                    <span className="num w-20 shrink-0 text-base text-muted">{formatTime(b.at, locale)}</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{b.customer ?? t("Walk-in customer")}</p>
                      <p className="text-base text-muted">{b.items ? (b.items === 1 ? t("1 item") : t("{n} items", { n: b.items })) : t("Credit entry")}</p>
                    </div>
                    <Badge tone={b.method === "credit" || b.method === "mixed" ? "amber" : b.method === "upi" ? "blue" : "gray"}>{t(PAYMENT_LABEL[b.method])}</Badge>
                    <span className="num w-24 shrink-0 text-right font-bold">{formatINR(b.totalPaise)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}

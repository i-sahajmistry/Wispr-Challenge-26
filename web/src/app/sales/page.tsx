import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { ArrowLeftIcon, ArrowRightIcon, ChartIcon, ReceiptIcon, UsersIcon, WalletIcon } from "@/components/ui/icons";
import { Badge, Card, CardHeader, EmptyState, Skeleton, StatCard } from "@/components/ui/kit";
import { formatDate, formatINR, formatQty, formatTime, formatWeekday, PAYMENT_LABEL } from "@/lib/format";
import { dayRange, getBillsForDay, getDailySales, getPeriodSummary, getTopProducts } from "@/lib/queries";
import { addDays, istDate } from "@/lib/time";
import SalesChart from "./SalesChart";

export const metadata: Metadata = { title: "Daily Report · KaamSaathi" };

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
          <h1 className="text-[28px] font-bold leading-tight sm:text-[32px]">{isToday ? "Today's Report" : "Daily Report"}</h1>
          <p className="text-lg text-muted">
            {formatWeekday(at(day))}, {formatDate(at(day))}
            {isToday && " · so far"}
          </p>
        </div>
        <nav aria-label="Change day" className="flex flex-wrap gap-2">
          <Link href={`/sales?day=${addDays(day, -1)}`} className="flex min-h-12 items-center gap-2 rounded-xl border border-line bg-card px-4 text-base font-semibold hover:border-brand">
            <ArrowLeftIcon size={20} /> Previous day
          </Link>
          {!isToday && (
            <>
              <Link href={`/sales?day=${addDays(day, 1)}`} className="flex min-h-12 items-center gap-2 rounded-xl border border-line bg-card px-4 text-base font-semibold hover:border-brand">
                Next day <ArrowRightIcon size={20} />
              </Link>
              <Link href="/sales" className="flex min-h-12 items-center rounded-xl bg-brand px-4 text-base font-semibold text-white hover:bg-brand-dark">
                Today
              </Link>
            </>
          )}
        </nav>
      </div>

      <section aria-label="Day summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard icon={<ReceiptIcon size={30} />} label="Total Sales" value={formatINR(summary.salesPaise)} note={`${summary.bills} bills`} />
        <StatCard icon={<WalletIcon size={30} />} tone="blue" label="Money Received" value={formatINR(summary.collectedPaise)} note="cash + UPI" />
        <StatCard icon={<UsersIcon size={30} />} tone="amber" label="Udhar Given" value={formatINR(summary.udharGivenPaise)} note="not paid yet" />
        <StatCard
          icon={<ChartIcon size={30} />}
          tone={profitAfterExpenses >= 0 ? "green" : "red"}
          label="Estimated Profit"
          value={formatINR(summary.grossProfitPaise)}
          note={summary.expensesPaise ? `${formatINR(profitAfterExpenses)} after ${formatINR(summary.expensesPaise)} expenses` : "before expenses"}
        />
      </section>

      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <Card>
          <SalesChart days={daily} selected={day} />
        </Card>
        <Card>
          <CardHeader title="Where the money came from" />
          <dl className="flex flex-col divide-y divide-line">
            {(
              [
                ["Cash sales", summary.cashPaise],
                ["UPI sales", summary.upiPaise],
                ["Udhar paid back (cash)", summary.repaidCashPaise],
                ["Udhar paid back (UPI)", summary.repaidUpiPaise],
              ] as const
            ).map(([label, v]) => (
              <div key={label} className="flex items-center justify-between gap-3 py-3">
                <dt className="text-muted">{label}</dt>
                <dd className="num font-semibold">{formatINR(v)}</dd>
              </div>
            ))}
            <div className="flex items-center justify-between gap-3 py-3">
              <dt className="font-bold">Total received</dt>
              <dd className="num text-xl font-bold text-brand-dark">{formatINR(summary.collectedPaise)}</dd>
            </div>
            {summary.expensesPaise > 0 && (
              <div className="flex items-center justify-between gap-3 py-3">
                <dt className="text-muted">Expenses paid</dt>
                <dd className="num font-semibold text-danger">−{formatINR(summary.expensesPaise)}</dd>
              </div>
            )}
          </dl>
          {summary.grossProfitEstimated && <p className="mt-3 text-sm text-faint">Profit is estimated for udhar entries recorded without items.</p>}
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_2fr]">
        <Card>
          <CardHeader title="Best sellers" />
          {top.length === 0 ? (
            <EmptyState title="Is din koi item nahi bika." />
          ) : (
            <ol className="flex flex-col divide-y divide-line">
              {top.map((p, i) => (
                <li key={p.name} className="flex items-center gap-3 py-3">
                  <span className="num flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-page text-base font-bold text-muted">{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{p.name}</p>
                    <p className="num text-base text-muted">{formatQty(p.quantity, p.unit)} sold</p>
                  </div>
                  <span className="num font-bold">{formatINR(p.revenuePaise)}</span>
                </li>
              ))}
            </ol>
          )}
        </Card>

        <Card>
          <CardHeader title={`Bills (${bills.length})`} />
          {bills.length === 0 ? (
            <EmptyState title={isToday ? "Aaj abhi tak koi bill nahi bana. Pehli sale bolkar record kariye!" : "Is din koi bill nahi bana."} />
          ) : (
            <ul className="flex max-h-[520px] flex-col divide-y divide-line overflow-y-auto pr-1">
              {bills.map((b) => (
                <li key={b.id}>
                  <Link href={`/sales/${b.id}`} className="flex min-h-14 items-center gap-3 rounded-lg px-2 py-2 hover:bg-page">
                    <span className="num w-20 shrink-0 text-base text-muted">{formatTime(b.at)}</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{b.customer ?? "Walk-in customer"}</p>
                      <p className="text-base text-muted">{b.items ? `${b.items} item${b.items === 1 ? "" : "s"}` : "Udhar entry"}</p>
                    </div>
                    <Badge tone={b.method === "credit" || b.method === "mixed" ? "amber" : b.method === "upi" ? "blue" : "gray"}>{PAYMENT_LABEL[b.method]}</Badge>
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

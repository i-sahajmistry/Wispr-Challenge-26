import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { ArrowLeftIcon, ArrowRightIcon, ChartIcon, ReceiptIcon, WalletIcon } from "@/components/ui/icons";
import { Card, CardHeader, Skeleton, StatCard } from "@/components/ui/kit";
import { getPeriodBooks, type PeriodBooks } from "@/lib/engine/books";
import { formatDate, formatRs as formatINR, formatShortDate } from "@/lib/format";
import { addDays, addMonths, istDate } from "@/lib/time";

export const metadata: Metadata = { title: "Profit & Cash · Dukaan CFO" };

type Period = "day" | "week" | "month";
const noon = (day: string) => new Date(`${day}T12:00:00+05:30`);

/** The days a period covers, never past today. Weeks start on Monday. */
function rangeOf(period: Period, anchor: string, today: string) {
  let from = anchor;
  let to = anchor;
  if (period === "week") {
    from = addDays(anchor, -((noon(anchor).getUTCDay() + 6) % 7));
    to = addDays(from, 6);
  } else if (period === "month") {
    from = `${anchor.slice(0, 8)}01`;
    to = addDays(addMonths(from, 1), -1);
  }
  return { from, to: to > today ? today : to, partial: to >= today };
}

function shift(period: Period, anchor: string, by: number) {
  return period === "day" ? addDays(anchor, by) : period === "week" ? addDays(anchor, 7 * by) : addMonths(`${anchor.slice(0, 8)}01`, by);
}

export default function ProfitPage({ searchParams }: PageProps<"/profit">) {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <Suspense
        fallback={
          <>
            <Skeleton className="h-16 w-1/2" />
            <div className="grid gap-4 sm:grid-cols-3">
              <Skeleton className="h-32" />
              <Skeleton className="h-32" />
              <Skeleton className="h-32" />
            </div>
            <Skeleton className="h-96" />
          </>
        }
      >
        <Books searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Books({ searchParams }: { searchParams: PageProps<"/profit">["searchParams"] }) {
  await connection();
  const today = istDate();
  const sp = await searchParams;
  const period: Period = sp.period === "week" || sp.period === "month" ? sp.period : "day";
  const raw = typeof sp.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.day) && !Number.isNaN(Date.parse(sp.day)) ? sp.day : today;
  const anchor = raw > today ? today : raw;
  const { from, to, partial } = rangeOf(period, anchor, today);
  const books = await getPeriodBooks(from, to);
  const label =
    period === "day"
      ? anchor === today
        ? "Today so far"
        : anchor === addDays(today, -1)
          ? `Yesterday, ${formatDate(noon(anchor))}`
          : formatDate(noon(anchor))
      : `${formatShortDate(noon(from))} – ${formatDate(noon(to))}${partial ? " · so far" : ""}`;
  const next = shift(period, anchor, 1);

  const chips: { label: string; href: string; on: boolean }[] = [
    { label: "Today", href: "/profit", on: period === "day" && anchor === today },
    { label: "Yesterday", href: `/profit?day=${addDays(today, -1)}`, on: period === "day" && anchor === addDays(today, -1) },
    { label: "This week", href: "/profit?period=week", on: period === "week" && from <= today && to >= today },
    { label: "This month", href: "/profit?period=month", on: period === "month" && anchor.slice(0, 7) === today.slice(0, 7) },
    { label: "Last month", href: `/profit?period=month&day=${addMonths(`${today.slice(0, 8)}01`, -1)}`, on: period === "month" && anchor.slice(0, 7) === addMonths(`${today.slice(0, 8)}01`, -1).slice(0, 7) },
  ];
  const navBtn = "flex min-h-12 items-center gap-2 rounded-xl border border-line bg-card px-4 text-base font-semibold hover:border-brand";

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-bold leading-tight sm:text-[32px]">Profit &amp; Cash</h1>
          <p className="text-lg text-muted">{label}</p>
        </div>
        <nav aria-label="Change period" className="flex flex-wrap gap-2">
          {period === "day" && (
            <Link href={`/sales?day=${anchor}`} className={navBtn}>
              <ReceiptIcon size={20} /> Bills
            </Link>
          )}
          <Link href={`/profit?period=${period}&day=${shift(period, anchor, -1)}`} className={navBtn}>
            <ArrowLeftIcon size={20} /> Earlier
          </Link>
          {next <= today && (
            <Link href={`/profit?period=${period}&day=${next}`} className={navBtn}>
              Later <ArrowRightIcon size={20} />
            </Link>
          )}
        </nav>
      </div>

      <nav aria-label="Period" className="flex flex-wrap gap-2">
        {chips.map((c) => (
          <Link
            key={c.label}
            href={c.href}
            aria-current={c.on ? "page" : undefined}
            className={`flex min-h-12 items-center rounded-full border px-5 text-base font-semibold ${c.on ? "border-brand bg-brand text-white" : "border-line bg-card hover:border-brand"}`}
          >
            {c.label}
          </Link>
        ))}
      </nav>

      <Summary books={books} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <ProfitCard books={books} />
        <MoneyCard books={books} />
      </div>

      <FixedCostsCard books={books} />
    </>
  );
}

function Summary({ books }: { books: PeriodBooks }) {
  const { pnl, money } = books;
  const cashNow = money.closing.cash + money.closing.bank;
  const cashChange = cashNow - (money.opening.cash + money.opening.bank);
  const loss = pnl.netProfitPaise < 0;
  return (
    <>
      <section aria-label="Summary" className="grid gap-4 sm:grid-cols-3">
        <StatCard
          icon={<ChartIcon size={30} />}
          tone={loss ? "red" : "green"}
          label={loss ? "Net loss" : "Net profit (asli kamai)"}
          value={formatINR(Math.abs(pnl.netProfitPaise))}
          note={`after goods, rent, salary and costs${pnl.grossEstimated ? " · partly estimated" : ""}`}
        />
        <StatCard icon={<ReceiptIcon size={30} />} tone="blue" label="Sales (bikri)" value={formatINR(pnl.revenuePaise)} note={`${books.bills} bills · ${pnl.marginPct.toFixed(1)}% gross margin`} />
        <StatCard
          icon={<WalletIcon size={30} />}
          tone={cashChange < 0 ? "amber" : "green"}
          label="Cash + bank at close"
          value={formatINR(cashNow)}
          note={`${cashChange >= 0 ? "↑" : "↓"} ${formatINR(Math.abs(cashChange))} in this period`}
        />
      </section>
      <p className="rounded-2xl border border-line bg-card p-4 text-lg">
        Sale <b className="num">{formatINR(pnl.revenuePaise)}</b> hui, lekin asli {loss ? "nuksaan" : "kamai"} <b className="num">{formatINR(Math.abs(pnl.netProfitPaise))}</b> hai.{" "}
        Galle aur bank mein paisa <b className="num">{formatINR(Math.abs(cashChange))}</b> {cashChange >= 0 ? "badha" : "ghata"}
        {books.udhaarGivenPaise > 0 && (
          <>
            , aur <b className="num">{formatINR(books.udhaarGivenPaise)}</b> naya udhaar gaya
          </>
        )}
        .
      </p>
    </>
  );
}

function Row({ label, value, strong, tone, note }: { label: string; value: number; strong?: boolean; tone?: "green" | "red" | "muted"; note?: string }) {
  const color = tone === "green" ? "text-brand-dark" : tone === "red" ? "text-danger" : tone === "muted" ? "text-muted" : "";
  return (
    <div className={`flex items-baseline justify-between gap-3 py-3 ${strong ? "font-bold" : ""}`}>
      <dt className="min-w-0">
        <span className={strong ? "text-lg" : "text-base"}>{label}</span>
        {note && <span className="block text-sm font-normal text-muted">{note}</span>}
      </dt>
      <dd className={`num shrink-0 text-lg ${color}`}>
        {value < 0 ? "−" : ""}
        {formatINR(Math.abs(value))}
      </dd>
    </div>
  );
}

function ProfitCard({ books }: { books: PeriodBooks }) {
  const p = books.pnl;
  return (
    <Card>
      <CardHeader icon={<ChartIcon size={24} className="text-brand-dark" />} title="Munafa (Profit)" />
      <dl className="divide-y divide-line">
        <Row label="Sales" value={p.revenuePaise} note="including udhaar sales" />
        <Row label="Cost of goods sold" value={-p.cogsPaise} tone="muted" note="what the sold goods cost you" />
        <Row label="Gross profit" value={p.grossProfitPaise} strong note={`${p.marginPct.toFixed(1)}% of sales${p.grossEstimated ? " · udhaar without items estimated" : ""}`} />
        <Row label="Rent, salary, bijli (share)" value={-p.fixedAllocationPaise} tone="muted" note="monthly fixed costs spread over each day" />
        <Row label="Running costs" value={-p.variableExpensesPaise} tone="muted" note="transport, packaging, repairs…" />
        <Row label={p.netProfitPaise < 0 ? "Net loss" : "Net profit"} value={p.netProfitPaise} strong tone={p.netProfitPaise < 0 ? "red" : "green"} />
      </dl>
    </Card>
  );
}

function MoneyCard({ books }: { books: PeriodBooks }) {
  const { money } = books;
  const k = money.byKind;
  return (
    <Card>
      <CardHeader icon={<WalletIcon size={24} className="text-sky-700" />} title="Paisa (Money)" href="/suppliers" linkLabel="Suppliers" />
      <dl className="divide-y divide-line">
        <Row label="Cash sales" value={money.byAccount.cash.sales} tone="green" />
        <Row label="UPI sales" value={money.byAccount.bank.sales} tone="green" />
        <Row label="Udhaar collected" value={k.repayments} tone="green" note="customers paying back" />
        <Row label="Paid to suppliers" value={k.suppliers} />
        <Row label="Rent, salary, bijli paid" value={k.fixed_costs} />
        <Row label="Other expenses" value={k.expenses} />
        {k.owner !== 0 && <Row label="Owner took home" value={k.owner} note="ghar kharch" />}
        {k.other !== 0 && <Row label="Other" value={k.other} note="equipment, loans…" />}
        <Row label="Galla (cash drawer)" value={money.closing.cash} strong note={`was ${formatINR(money.opening.cash)} at the start`} />
        <Row label="Bank / UPI" value={money.closing.bank} strong note={`was ${formatINR(money.opening.bank)} at the start`} />
      </dl>
      {books.udhaarGivenPaise > 0 && (
        <p className="mt-3 rounded-xl bg-warn-soft p-3 text-base text-warn">
          {formatINR(books.udhaarGivenPaise)} of sales went on udhaar: counted in sales, but no money came in yet.
        </p>
      )}
    </Card>
  );
}

function FixedCostsCard({ books }: { books: PeriodBooks }) {
  if (!books.fixedCosts.length) return null;
  return (
    <Card>
      <CardHeader icon={<ReceiptIcon size={24} className="text-warn-mark" />} title="Monthly fixed costs" />
      <ul className="divide-y divide-line">
        {books.fixedCosts.map((f) => (
          <li key={f.id} className="flex items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="font-semibold">{f.title}</p>
              <p className="text-base text-muted">Next due {formatDate(noon(f.nextDueOn))}</p>
            </div>
            <p className="num shrink-0 text-lg font-bold">{formatINR(f.amountPaise)}</p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

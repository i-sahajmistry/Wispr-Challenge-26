import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { ArrowLeftIcon, ArrowRightIcon, ChartIcon, ReceiptIcon, WalletIcon } from "@/components/ui/icons";
import { Card, CardHeader, Skeleton, StatCard } from "@/components/ui/kit";
import { getPeriodBooks, type PeriodBooks } from "@/lib/engine/books";
import { formatDate, formatRs as formatINR, formatShortDate } from "@/lib/format";
import { getI18n } from "@/lib/i18n/server";
import type { Locale, T } from "@/lib/i18n/core";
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
  const { t, locale } = await getI18n();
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
        ? t("Today so far")
        : anchor === addDays(today, -1)
          ? t("Yesterday, {date}", { date: formatDate(noon(anchor), locale) })
          : formatDate(noon(anchor), locale)
      : partial
        ? t("{from} – {to} · so far", { from: formatShortDate(noon(from), locale), to: formatDate(noon(to), locale) })
        : t("{from} – {to}", { from: formatShortDate(noon(from), locale), to: formatDate(noon(to), locale) });
  const next = shift(period, anchor, 1);

  const chips: { label: string; href: string; on: boolean }[] = [
    { label: t("Today"), href: "/profit", on: period === "day" && anchor === today },
    { label: t("Yesterday"), href: `/profit?day=${addDays(today, -1)}`, on: period === "day" && anchor === addDays(today, -1) },
    { label: t("This week"), href: "/profit?period=week", on: period === "week" && from <= today && to >= today },
    { label: t("This month"), href: "/profit?period=month", on: period === "month" && anchor.slice(0, 7) === today.slice(0, 7) },
    { label: t("Last month"), href: `/profit?period=month&day=${addMonths(`${today.slice(0, 8)}01`, -1)}`, on: period === "month" && anchor.slice(0, 7) === addMonths(`${today.slice(0, 8)}01`, -1).slice(0, 7) },
  ];
  const navBtn = "flex min-h-12 items-center gap-2 rounded-xl border border-line bg-card px-4 text-base font-semibold hover:border-brand";

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold leading-tight sm:text-[32px]">{t("Profit & Cash")}</h1>
          <p className="text-lg text-muted">{label}</p>
        </div>
        <nav aria-label={t("Change period")} className="flex flex-wrap gap-2">
          {period === "day" && (
            <Link href={`/sales?day=${anchor}`} className={navBtn}>
              <ReceiptIcon size={20} /> {t("Bills")}
            </Link>
          )}
          <Link href={`/profit?period=${period}&day=${shift(period, anchor, -1)}`} className={navBtn}>
            <ArrowLeftIcon size={20} /> {t("Earlier")}
          </Link>
          {next <= today && (
            <Link href={`/profit?period=${period}&day=${next}`} className={navBtn}>
              {t("Later")} <ArrowRightIcon size={20} />
            </Link>
          )}
        </nav>
      </div>

      <nav aria-label={t("Period")} className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
        {chips.map((c) => (
          <Link
            key={c.label}
            href={c.href}
            aria-current={c.on ? "page" : undefined}
            className={`flex min-h-12 shrink-0 items-center whitespace-nowrap rounded-full border px-4 text-base font-semibold sm:px-5 ${c.on ? "border-brand bg-brand text-white" : "border-line bg-card hover:border-brand"}`}
          >
            {c.label}
          </Link>
        ))}
      </nav>

      <Summary books={books} t={t} locale={locale} />

      <div className="grid gap-6 lg:grid-cols-2">
        <ProfitCard books={books} t={t} />
        <MoneyCard books={books} t={t} />
      </div>

      <FixedCostsCard books={books} t={t} locale={locale} />
    </>
  );
}

function Summary({ books, t }: { books: PeriodBooks; t: T; locale: Locale }) {
  const { pnl, money } = books;
  const cashNow = money.closing.cash + money.closing.bank;
  const cashChange = cashNow - (money.opening.cash + money.opening.bank);
  const loss = pnl.netProfitPaise < 0;
  const v = { sales: formatINR(pnl.revenuePaise), net: formatINR(Math.abs(pnl.netProfitPaise)), change: formatINR(Math.abs(cashChange)), credit: formatINR(books.udhaarGivenPaise) };
  const first = loss
    ? cashChange >= 0 ? t("Sales were {sales}, but there is a real loss of {net}. Money in the cash drawer and bank went up by {change}.", v) : t("Sales were {sales}, but there is a real loss of {net}. Money in the cash drawer and bank went down by {change}.", v)
    : cashChange >= 0 ? t("Sales were {sales}, and the real profit is {net}. Money in the cash drawer and bank went up by {change}.", v) : t("Sales were {sales}, and the real profit is {net}. Money in the cash drawer and bank went down by {change}.", v);
  return (
    <>
      <section aria-label={t("Summary")} className="grid grid-cols-2 gap-3 sm:gap-4 [&>:last-child:nth-child(odd)]:col-span-2 sm:[&>:last-child:nth-child(odd)]:col-span-1 sm:grid-cols-3">
        <StatCard
          icon={<ChartIcon size={30} />}
          tone={loss ? "red" : "green"}
          label={loss ? t("Net loss") : t("Net profit")}
          value={formatINR(Math.abs(pnl.netProfitPaise))}
          note={pnl.grossEstimated ? t("after goods, rent, salary and costs · partly estimated") : t("after goods, rent, salary and costs")}
        />
        <StatCard icon={<ReceiptIcon size={30} />} tone="blue" label={t("Sales")} value={formatINR(pnl.revenuePaise)} note={t("{bills} bills · {margin}% gross margin", { bills: books.bills, margin: pnl.marginPct.toFixed(1) })} />
        <StatCard
          icon={<WalletIcon size={30} />}
          tone={cashChange < 0 ? "amber" : "green"}
          label={t("Cash + bank at close")}
          value={formatINR(cashNow)}
          note={cashChange >= 0 ? t("↑ {amount} in this period", { amount: formatINR(Math.abs(cashChange)) }) : t("↓ {amount} in this period", { amount: formatINR(Math.abs(cashChange)) })}
        />
      </section>
      <p className="rounded-2xl border border-line bg-card p-4 text-lg">
        {first}
        {books.udhaarGivenPaise > 0 && <> {t("{credit} of new credit was given to customers.", v)}</>}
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

function ProfitCard({ books, t }: { books: PeriodBooks; t: T }) {
  const p = books.pnl;
  const margin = p.marginPct.toFixed(1);
  return (
    <Card>
      <CardHeader icon={<ChartIcon size={24} className="text-brand-dark" />} title={t("Profit")} />
      <dl className="divide-y divide-line">
        <Row label={t("Sales")} value={p.revenuePaise} note={t("including credit sales")} />
        <Row label={t("Cost of goods sold")} value={-p.cogsPaise} tone="muted" note={t("what the sold goods cost you")} />
        <Row label={t("Gross profit")} value={p.grossProfitPaise} strong note={p.grossEstimated ? t("{margin}% of sales · credit without items estimated", { margin }) : t("{margin}% of sales", { margin })} />
        <Row label={t("Rent, salary, electricity paid")} value={-p.fixedAllocationPaise} tone="muted" note={t("counted on the day you pay them")} />
        <Row label={t("Running costs")} value={-p.variableExpensesPaise} tone="muted" note={t("transport, packaging, repairs…")} />
        <Row label={p.netProfitPaise < 0 ? t("Net loss") : t("Net profit")} value={p.netProfitPaise} strong tone={p.netProfitPaise < 0 ? "red" : "green"} />
      </dl>
    </Card>
  );
}

function MoneyCard({ books, t }: { books: PeriodBooks; t: T }) {
  const { money } = books;
  const k = money.byKind;
  return (
    <Card>
      <CardHeader icon={<WalletIcon size={24} className="text-sky-700" />} title={t("Money")} />
      <dl className="divide-y divide-line">
        <Row label={t("Cash sales")} value={money.byAccount.cash.sales} tone="green" />
        <Row label={t("UPI sales")} value={money.byAccount.bank.sales} tone="green" />
        <Row label={t("Credit collected")} value={k.repayments} tone="green" note={t("customers paying back")} />
        <Row label={t("Paid to suppliers")} value={k.suppliers} />
        <Row label={t("Rent, salary, electricity paid")} value={k.fixed_costs} />
        <Row label={t("Other expenses")} value={k.expenses} />
        {k.owner !== 0 && <Row label={t("Owner took home")} value={k.owner} note={t("household expenses")} />}
        {k.other !== 0 && <Row label={t("Other")} value={k.other} note={t("equipment, loans…")} />}
        <Row label={t("Cash drawer")} value={money.closing.cash} strong note={t("was {amount} at the start", { amount: formatINR(money.opening.cash) })} />
        <Row label={t("Bank / UPI")} value={money.closing.bank} strong note={t("was {amount} at the start", { amount: formatINR(money.opening.bank) })} />
      </dl>
      {books.udhaarGivenPaise > 0 && (
        <p className="mt-3 rounded-xl bg-warn-soft p-3 text-base text-warn">
          {t("{amount} of sales went on credit: counted in sales, but no money came in yet.", { amount: formatINR(books.udhaarGivenPaise) })}
        </p>
      )}
    </Card>
  );
}

function FixedCostsCard({ books, t, locale }: { books: PeriodBooks; t: T; locale: Locale }) {
  if (!books.fixedCosts.length) return null;
  return (
    <Card>
      <CardHeader icon={<ReceiptIcon size={24} className="text-warn-mark" />} title={t("Monthly fixed costs")} />
      <ul className="divide-y divide-line">
        {books.fixedCosts.map((f) => (
          <li key={f.id} className="flex items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="font-semibold">{t(f.title)}</p>
              <p className="text-base text-muted">{t("Next due {date}", { date: formatDate(noon(f.nextDueOn), locale) })}</p>
            </div>
            <p className="num shrink-0 text-lg font-bold">{formatINR(f.amountPaise)}</p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

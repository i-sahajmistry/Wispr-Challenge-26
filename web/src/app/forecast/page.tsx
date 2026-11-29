import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import CashFan from "@/components/engine/CashFan";
import EngineOffline from "@/components/engine/EngineOffline";
import { AlertIcon, ChartIcon, ClockIcon, WalletIcon } from "@/components/ui/icons";
import { Badge, Card, CardHeader, PageTitle, Skeleton, StatCard } from "@/components/ui/kit";
import { getCashPosition } from "@/lib/engine/books";
import { inr, pct } from "@/lib/engine/fmt";
import { attempt, getForecast } from "@/lib/engine/advice";
import { formatRs, formatShortDate } from "@/lib/format";
import { getI18n } from "@/lib/i18n/server";
import { clockNow } from "@/lib/time";

export const metadata: Metadata = { title: "Survival Forecast · Dukaan CFO" };

export default function ForecastPage() {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <Suspense fallback={<><div className="grid gap-4 sm:grid-cols-3"><Skeleton className="h-32" /><Skeleton className="h-32" /><Skeleton className="h-32" /></div><Skeleton className="h-80" /><Skeleton className="h-96" /></>}>
        <Forecast />
      </Suspense>
    </main>
  );
}

async function Forecast() {
  await connection();
  const { t, locale } = await getI18n();
  const [r, position] = await Promise.all([attempt(getForecast()), getCashPosition(clockNow(), 14)]);
  const title = <PageTitle title={t("Survival forecast")} subtitle={t("The next 30 days: how much cash you will have, what will run out, and when trouble may come.")} />;
  if (!r.ok) return <>{title}<EngineOffline message={r.error} /></>;
  const f = r.data, c = f.cash, n = c.p50.length;
  const crunch = c.crunch_day;
  const low = f.stock.filter((s) => s.days_left < 7).sort((a, b) => a.days_left - b.days_left);
  const rest = f.stock.filter((s) => s.days_left >= 7).sort((a, b) => a.days_left - b.days_left).slice(0, 12);
  const when = (day: string) => formatShortDate(`${day}T12:00:00+05:30`, locale);
  return (
    <>
      {title}
      <section className="grid grid-cols-2 gap-3 sm:gap-4 [&>:last-child:nth-child(odd)]:col-span-2 sm:[&>:last-child:nth-child(odd)]:col-span-1 sm:grid-cols-2 xl:grid-cols-4" aria-label={t("Forecast summary")}>
        <StatCard icon={<WalletIcon size={30} />} tone="blue" label={t("Cash + bank today")} value={inr(c.now)} note={t("cash drawer and bank together")} />
        <StatCard icon={<ChartIcon size={30} />} tone="green" label={t("Likely in {n} days", { n })} value={inr(c.p50[n - 1])} note={t("range {low} to {high}", { low: inr(c.p10[n - 1]), high: inr(c.p90[n - 1]) })} />
        <StatCard icon={<AlertIcon size={30} />} tone={crunch ? "red" : "green"} label={t("Cash crunch risk")} value={crunch ? t("Day {n}", { n: crunch }) : t("None seen")} note={crunch ? t("cash may run out; see the red days below") : t("no day above 20% risk")} />
        <StatCard icon={<ClockIcon size={30} />} tone={f.score.score >= 70 ? "green" : f.score.score >= 40 ? "amber" : "red"} label={t("Survival score")} value={`${f.score.score}/100`} note={t("{cash} cash-out risk · {stock} a top seller runs out this week", { cash: pct(f.score.p_cashout), stock: pct(f.score.p_stockout_top5) })} />
      </section>

      <Card>
        <CardHeader icon={<ChartIcon size={26} />} title={t("Cash over the next 30 days")} />
        <CashFan {...c} t={t} locale={locale} />
        {crunch && (
          <p className="mt-3 rounded-xl bg-danger-soft p-3 text-base font-semibold text-danger">
            {t("Day {n} ({date}): cash may run out. Hold back non-essential buying and collect customer credit first.", { n: crunch, date: when(c.dates[crunch - 1]) })}
          </p>
        )}
        <p className="mt-3 text-sm text-muted">{t("Built from your last 60 days of sales, each customer's own repayment pattern, supplier due dates and fixed costs. {pct} of simulated months dipped below zero.", { pct: pct(f.score.p_cashout) })}</p>
      </Card>

      {position.dues.length > 0 && (
        <Card>
          <CardHeader icon={<ClockIcon size={26} />} title={t("Payments falling due (next 14 days)")} />
          <ul className="divide-y divide-line">
            {position.dues.map((d, i) => (
              <li key={i} className="flex items-center justify-between gap-3 py-3 text-base sm:text-lg">
                <span className="min-w-0"><b>{t(d.title)}</b> <span className="whitespace-nowrap text-muted">· {when(d.on)}</span></span>
                <b className="num">{formatRs(d.amountPaise)}</b>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <CardHeader title={t("Stock: what runs out, and when")} />
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm sm:text-base">
            <thead className="text-sm text-muted">
              <tr><th className="py-2 pr-2 sm:pr-3">{t("Product")}</th><th className="pr-2 sm:pr-3">{t("In stock")}</th><th className="pr-2 sm:pr-3"><span className="sm:hidden">{t("Next 7 days")}</span><span className="hidden sm:inline">{t("Next 7 days (likely range)")}</span></th><th className="pr-2 sm:pr-3">{t("Runs out")}</th><th>{t("Buy")}</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {[...low, ...rest].map((s) => (
                <tr key={s.id}>
                  <td className="py-3 pr-2 font-semibold sm:pr-3">{s.name}</td>
                  <td className="num pr-2 sm:pr-3">{Math.round(s.on_hand * 10) / 10}</td>
                  <td className="num pr-2 sm:pr-3">{Math.round(s.demand_7d)} <span className="hidden text-muted sm:inline">({Math.round(s.p10_7d)}–{Math.round(s.p90_7d)})</span></td>
                  <td className="pr-2 sm:pr-3">
                    {s.days_left < 1 ? <Badge tone="red">{t("Out now")}</Badge> : s.days_left < 4 ? <Badge tone="red">{s.stockout_on ? when(s.stockout_on) : t("soon")}</Badge> : s.days_left < 7 ? <Badge tone="amber">{s.stockout_on ? when(s.stockout_on) : t("this week")}</Badge> : <span className="text-muted">{s.days_left > 60 ? t("60+ days") : t("{n} days", { n: Math.round(s.days_left) })}</span>}
                  </td>
                  <td className="num font-semibold">{s.buy > 0 ? s.buy : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

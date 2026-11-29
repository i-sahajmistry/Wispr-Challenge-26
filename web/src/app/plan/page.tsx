import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import EngineOffline from "@/components/engine/EngineOffline";
import { CartIcon, ChartIcon, WalletIcon } from "@/components/ui/icons";
import { Badge, Card, CardHeader, PageTitle, Skeleton, StatCard } from "@/components/ui/kit";
import { inr, pct, qtyText } from "@/lib/engine/fmt";
import { attempt, getPlan } from "@/lib/engine/advice";
import { getI18n } from "@/lib/i18n/server";

export const metadata: Metadata = { title: "What to Buy · Dukaan CFO" };

export default function PlanPage({ searchParams }: PageProps<"/plan">) {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <Suspense fallback={<><Skeleton className="h-20" /><div className="grid gap-4 sm:grid-cols-3"><Skeleton className="h-32" /><Skeleton className="h-32" /><Skeleton className="h-32" /></div><Skeleton className="h-96" /></>}>
        <Plan searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Plan({ searchParams }: { searchParams: PageProps<"/plan">["searchParams"] }) {
  await connection();
  const { t, locale } = await getI18n();
  const sp = await searchParams;
  const asked = Number(Array.isArray(sp.budget) ? sp.budget[0] : sp.budget);
  const r = await attempt(getPlan(Number.isFinite(asked) && asked > 0 ? asked : undefined));
  const title = <PageTitle title={t("What should I buy?")} subtitle={t("Tell me your budget: I pick the stock that earns the most and keeps cash in hand.")} />;
  if (!r.ok) return <>{title}<EngineOffline message={r.error} /></>;
  const p = r.data;
  const chips = [...new Set([5000, 10000, 20000, p.default_budget].filter((b) => b > 0))].sort((a, b) => a - b);
  const left = p.budget - p.spend;
  return (
    <>
      {title}
      <Card>
        <form action="/plan" className="flex flex-wrap items-end gap-3">
          <label className="flex min-w-48 flex-1 flex-col gap-1 text-base font-semibold">
            {t("I have this much to spend (₹)")}
            <input name="budget" type="number" min={0} step={500} defaultValue={Math.round(p.budget)} className="num min-h-14 rounded-xl border border-line px-4 text-2xl font-bold" />
          </label>
          <button className="min-h-14 rounded-xl bg-brand px-6 text-lg font-bold text-white hover:bg-brand-dark">{t("Show the best basket")}</button>
        </form>
        <div className="mt-3 flex flex-wrap gap-2">
          {chips.map((b) => (
            <Link key={b} href={`/plan?budget=${b}`} className={`flex min-h-12 items-center rounded-full border px-5 text-base font-semibold ${Math.round(p.budget) === b ? "border-brand bg-brand text-white" : "border-line bg-card hover:border-brand"}`}>
              {b === p.default_budget ? t("{amount} · safe budget", { amount: inr(b) }) : inr(b)}
            </Link>
          ))}
        </div>
        <p className="mt-2 text-sm text-muted">{t("Safe budget = cash and bank today minus what is due in the next 7 days (supplier bills, rent, salary, running costs).")}</p>
      </Card>

      <section className="grid grid-cols-2 gap-3 sm:gap-4 [&>:last-child:nth-child(odd)]:col-span-2 sm:[&>:last-child:nth-child(odd)]:col-span-1 sm:grid-cols-3">
        <StatCard icon={<CartIcon size={30} />} tone="green" label={t("Spend on this basket")} value={inr(p.spend)} note={t("{amount} of the budget left over", { amount: inr(left) })} />
        <StatCard icon={<ChartIcon size={30} />} tone="green" label={t("Expected profit")} value={inr(p.expected_profit)} note={t("vs {amount} if you could buy everything", { amount: inr(p.ideal.expected_profit) })} />
        <StatCard icon={<WalletIcon size={30} />} tone={p.metrics.p_cashout > 0.1 ? "red" : "blue"} label={t("Cash left after paying today")} value={inr(p.cash_after)} note={p.on_credit > 0 ? t("{now} paid now, {credit} on supplier credit · {risk} chance of a crunch", { now: inr(p.pay_now), credit: inr(p.on_credit), risk: pct(p.metrics.p_cashout) }) : t("{now} paid now · {risk} chance of a crunch", { now: inr(p.pay_now), risk: pct(p.metrics.p_cashout) })} />
      </section>

      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <Card>
          <CardHeader icon={<CartIcon size={26} />} title={t("Buy these ({n})", { n: p.items.length })} />
          {p.cash_limited && p.items.length > 0 && <p className="mb-2 rounded-xl bg-page p-3 text-sm text-muted">{t("Less than your budget, so cash still covers the bills coming up.")}</p>}
          {p.items.length === 0 ? <p className="text-lg text-muted">{p.cash_limited ? t("Not safely right now: buying would leave cash short for the bills coming up. Collect udhaar first.") : t("Nothing is worth buying with this budget.")}</p> : (
            <ul className="divide-y divide-line">
              {p.items.map((i) => (
                <li key={i.id} className="flex items-start justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="text-lg font-bold">{i.name} <span className="text-brand-dark">× {qtyText(i.qty, i.unit, locale)}</span></p>
                    <p className="text-sm text-muted">
                      {i.cover_days < 1 ? t("Out of stock now") : t("{n} days of stock left", { n: i.cover_days })}
                      {i.pack > 1 ? ` · ${t("packs of {n}", { n: i.pack })}` : ""}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="num text-lg font-bold">{inr(i.cost)}</p>
                    {i.p_stockout > 0.3 && <Badge tone="red">{t("{risk} stock-out risk", { risk: pct(i.p_stockout) })}</Badge>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader title={t("Left out, and why")} />
          {p.dropped.length === 0 ? <p className="text-lg text-muted">{t("Nothing: the budget covers the ideal basket.")}</p> : (
            <ul className="divide-y divide-line">
              {p.dropped.slice(0, 10).map((d) => (
                <li key={d.id} className="py-3">
                  <p className="flex justify-between gap-2 text-base font-bold"><span>{d.name}</span><span className="num text-muted">{inr(d.cost)}</span></p>
                  <p className="text-sm text-muted">{d.reason}</p>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 rounded-xl bg-page p-3 text-sm text-muted">
            {t("Ideal basket: {spend} for {profit} profit. Your budget captures {share}% of that profit.", { spend: inr(p.ideal.spend), profit: inr(p.ideal.expected_profit), share: p.ideal.expected_profit > 0 ? Math.round((p.expected_profit / p.ideal.expected_profit) * 100) : 0 })}
          </p>
        </Card>
      </div>
    </>
  );
}

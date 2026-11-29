import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import EngineOffline from "@/components/engine/EngineOffline";
import { AlertIcon, CartIcon, CheckIcon, TruckIcon, WalletIcon } from "@/components/ui/icons";
import { Badge, Card, CardHeader, PageTitle, Skeleton } from "@/components/ui/kit";
import { inr, pct, qtyText } from "@/lib/engine/fmt";
import { attempt, runWhatIf, type Metrics, type Scenario, type WhatIf } from "@/lib/engine/advice";
import { getSupplierOptions } from "@/lib/engine/advice";
import type { Locale, T } from "@/lib/i18n/core";
import { getI18n } from "@/lib/i18n/server";

export const metadata: Metadata = { title: "What If · Dukaan CFO" };

const num = (v: string | string[] | undefined, d: number) => { const x = Number(Array.isArray(v) ? v[0] : v); return Number.isFinite(x) && x > 0 ? x : d; };
const str = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default function SimulatePage({ searchParams }: PageProps<"/simulate">) {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <Suspense fallback={<><Skeleton className="h-40" /><Skeleton className="h-96" /></>}>
        <Simulator searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Simulator({ searchParams }: { searchParams: PageProps<"/simulate">["searchParams"] }) {
  await connection();
  const { t, locale } = await getI18n();
  const sp = await searchParams;
  const kind = str(sp.s);
  const suppliers = await getSupplierOptions();
  let action: Scenario | null = null;
  const late = str(sp.late).trim().slice(0, 60);
  const from = str(sp.from).trim().slice(0, 60);
  if (kind === "shock") action = { type: "supplier_demand", amount: num(sp.amount, 8000), day: 1, delay_days: num(sp.delay, 10), ...(late ? { customer: late } : {}), ...(from ? { supplier: from } : {}) };
  if (kind === "scheme") action = { type: "scheme", sup: Math.max(0, Math.min(suppliers.length - 1, Math.round(Number(str(sp.sup)) || 0))), spend: num(sp.spend, 20000), disc: num(sp.disc, 10) / 100 };
  if (kind === "withdraw") action = { type: "withdraw", amount: num(sp.amount, 15000) };
  const r = action ? await attempt(runWhatIf(action)) : null;
  const field = "num min-h-12 w-full rounded-xl border border-line px-3 text-lg font-bold";
  const btn = "min-h-12 rounded-xl bg-brand px-5 text-base font-bold text-white hover:bg-brand-dark";
  return (
    <>
      <PageTitle title={t("What if…")} subtitle={t("Before making a big decision, see how your cash and profit will look over the next 30 days.")} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className={kind === "shock" ? "border-brand" : ""}>
          <CardHeader icon={<TruckIcon size={26} />} title={t("Supplier wants money")} />
          <form action="/simulate" className="flex flex-col gap-3">
            <input type="hidden" name="s" value="shock" />
            <label className="text-sm font-semibold">{t("Amount needed tomorrow (₹)")}<input name="amount" type="number" defaultValue={kind === "shock" ? num(sp.amount, 8000) : 8000} className={field} /></label>
            <label className="text-sm font-semibold">{t("Customer payments late by (days)")}<input name="delay" type="number" defaultValue={kind === "shock" ? num(sp.delay, 10) : 10} className={field} /></label>
            {kind === "shock" && late && <input type="hidden" name="late" value={late} />}
            {kind === "shock" && from && <input type="hidden" name="from" value={from} />}
            <button className={btn}>{t("Check it and give a recovery plan")}</button>
          </form>
        </Card>
        <Card className={kind === "scheme" ? "border-brand" : ""}>
          <CardHeader icon={<CartIcon size={26} />} title={t("Distributor discount offer")} />
          <form action="/simulate" className="flex flex-col gap-3">
            <input type="hidden" name="s" value="scheme" />
            <label className="text-sm font-semibold">{t("Supplier")}
              <select name="sup" defaultValue={str(sp.sup) || "0"} className="min-h-12 w-full rounded-xl border border-line bg-card px-3 text-lg font-bold">
                {suppliers.map((s) => <option key={s.id} value={s.index}>{s.name}</option>)}
              </select>
            </label>
            <div className="flex gap-3">
              <label className="flex-1 text-sm font-semibold">{t("Order (₹)")}<input name="spend" type="number" defaultValue={kind === "scheme" ? num(sp.spend, 20000) : 20000} className={field} /></label>
              <label className="w-24 text-sm font-semibold">{t("Discount %")}<input name="disc" type="number" defaultValue={kind === "scheme" ? num(sp.disc, 10) : 10} className={field} /></label>
            </div>
            <button className={btn}>{t("Should I take it?")}</button>
          </form>
        </Card>
        <Card className={kind === "withdraw" ? "border-brand" : ""}>
          <CardHeader icon={<WalletIcon size={26} />} title={t("Take money out for home")} />
          <form action="/simulate" className="flex flex-col gap-3">
            <input type="hidden" name="s" value="withdraw" />
            <label className="text-sm font-semibold">{t("Amount (₹)")}<input name="amount" type="number" defaultValue={kind === "withdraw" ? num(sp.amount, 15000) : 15000} className={field} /></label>
            <button className={btn}>{t("Can the shop afford it?")}</button>
          </form>
        </Card>
      </div>

      {r && !r.ok && <EngineOffline message={r.error} />}
      {r?.ok && <Result r={r.data} t={t} locale={locale} />}
      {!r && <p className="rounded-2xl border border-dashed border-line p-8 text-center text-lg text-muted">{t("Pick a question above. I will simulate the next 30 days of your shop 300 times and tell you the result.")}</p>}
    </>
  );
}

function Compare({ before, after, afterLabel, t }: { before: Metrics; after: Metrics; afterLabel: string; t: T }) {
  const rows: [keyof Metrics, string, (v: number) => string, boolean][] = [
    ["p_cashout", t("Chance of running out of cash"), pct, true],
    ["cash_at_risk", t("Worst-case cash gap"), inr, true],
    ["p10_cash", t("Cash in 30 days, bad case"), inr, false],
    ["profit", t("Expected gross profit (30 days, before rent and salary)"), inr, false],
    ["dead_stock", t("Likely to sit unsold or expire"), inr, true],
  ];
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-base">
        <thead className="text-sm text-muted"><tr><th className="py-2 text-left"></th><th className="py-2 text-right">{t("As things are")}</th><th className="py-2 text-right">{afterLabel}</th></tr></thead>
        <tbody className="divide-y divide-line">
          {rows.map(([k, label, f, lowerBetter]) => {
            const d = after[k] - before[k];
            const bad = Math.abs(d) > (k === "p_cashout" ? 0.02 : 50) && (lowerBetter ? d > 0 : d < 0);
            const good = Math.abs(d) > (k === "p_cashout" ? 0.02 : 50) && !bad;
            return (
              <tr key={k}>
                <td className="py-3 pr-2">{label}</td>
                <td className="num py-3 text-right text-muted">{f(before[k])}</td>
                <td className={`num py-3 text-right text-lg font-bold ${bad ? "text-danger" : good ? "text-brand-dark" : ""}`}>{f(after[k])}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Result({ r, t, locale }: { r: WhatIf; t: T; locale: Locale }) {
  const bad = r.verdict === "no-go" || r.verdict === "at-risk";
  const label = { go: t("Looks good, go ahead"), ok: t("You can manage this"), "no-go": t("Don't do this"), "at-risk": t("Cash may run short") }[r.verdict];
  const a = r.alternative;
  return (
    <>
      <Card className={bad ? "border-danger" : "border-brand"}>
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <span className={`flex items-center gap-2 rounded-full px-4 py-2 text-lg font-bold ${bad ? "bg-danger-soft text-danger" : "bg-brand-soft text-brand-dark"}`}>
            {bad ? <AlertIcon size={22} /> : <CheckIcon size={22} />} {label}
          </span>
          {r.notes.map((n, i) => <span key={i} className="text-base text-muted">{n}</span>)}
        </div>
        <Compare before={r.before} after={r.after} afterLabel={t("If it happens / you do it")} t={t} />
      </Card>
      {a && (
        <Card className="border-brand bg-brand-soft/40">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
            <Badge tone="green">{r.verdict === "at-risk" ? t("RECOVER") : t("BETTER PLAN")}</Badge>
            {a.liquidity_preserved ? <span className="text-lg font-bold text-brand-dark">{t("Cash protected: {amount}", { amount: inr(a.liquidity_preserved) })}</span> : null}
          </div>
          <p className="mb-4 text-xl font-bold">{a.label}</p>
          <Compare before={r.before} after={a.metrics} afterLabel={t("With this plan")} t={t} />
          {a.items.length > 0 && (
            <>
              <p className="mb-1 mt-5 text-lg font-bold">{t("Buy these in this plan")}</p>
              <ul className="divide-y divide-line">
                {a.items.slice(0, 12).map((i) => (
                  <li key={i.id} className="flex justify-between gap-3 py-2 text-base"><span><b>{i.name}</b> × {qtyText(i.qty, i.unit, locale)}</span><b className="num">{inr(i.cost)}</b></li>
                ))}
              </ul>
            </>
          )}
          <p className="mt-4 text-sm text-muted">{t("To collect: start with the oldest dues in")} <Link href="/customers" className="font-semibold text-brand-dark underline">{t("Customer Credit")}</Link>.</p>
        </Card>
      )}
    </>
  );
}

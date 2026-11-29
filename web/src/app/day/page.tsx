import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { AlertIcon, CartIcon, ClockIcon, SunIcon, TruckIcon, UsersIcon, WalletIcon } from "@/components/ui/icons";
import { Badge, Card, CardHeader, PageTitle, Skeleton } from "@/components/ui/kit";
import { getCashPosition } from "@/lib/engine/books";
import { formatDate, formatINR, formatQty, formatRs, formatWeekday } from "@/lib/format";
import { getI18n } from "@/lib/i18n/server";
import { getCustomers, getRestockBySupplier, getTodayOverview } from "@/lib/queries";
import { istDate, clockNow } from "@/lib/time";
import CloseDay from "./CloseDay";

export const metadata: Metadata = { title: "My Day · Dukaan CFO" };

const DAY = 86_400_000;

// A kirana day has four beats; the page highlights the one that is on now (India time).
// i18n keys: label, range and hint are translated at render (see lib/i18n/hi/shell.ts).
const STAGES = [
  { id: "morning", label: "Morning", range: "Before 12 pm", from: 0, hint: "Open: cash drawer, deliveries, dues" },
  { id: "afternoon", label: "Afternoon", range: "12 – 4 pm", from: 12, hint: "Quiet hours: restock, pay suppliers" },
  { id: "evening", label: "Evening", range: "4 – 8 pm", from: 16, hint: "Rush: sell, collect credit" },
  { id: "night", label: "Night", range: "After 8 pm", from: 20, hint: "Close: count the cash drawer" },
] as const;

const hourIst = (d: Date) => Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: "Asia/Kolkata" }).format(d)) % 24;

export default function DayPage() {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <Suspense fallback={<Skeleton className="h-[40rem]" />}>
        <Day />
      </Suspense>
    </main>
  );
}

async function Day() {
  await connection();
  const { t, locale } = await getI18n();
  const now = clockNow();
  const today = istDate(now);
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const [overview, cash, restock, customers] = await Promise.all([getTodayOverview(now), getCashPosition(now), getRestockBySupplier(), getCustomers()]);
  const stage = [...STAGES].reverse().find((s) => hourIst(now) >= s.from)!;
  const visiting = restock.filter((g) => g.visitDays.includes(weekday));
  const later = restock.filter((g) => !g.visitDays.includes(weekday));
  const slow = customers.filter((c) => c.balancePaise > 0 && now.getTime() - (c.lastPayment ? Date.parse(c.lastPayment) : 0) > 30 * DAY).slice(0, 4);
  const dueToday = cash.dues.filter((d) => d.on <= today);

  return (
    <>
      <PageTitle title={t("My Day")} subtitle={t("From opening the shop to closing the cash drawer, in one place.")} />
      <ol className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label={t("Today's rhythm")}>
        {STAGES.map((s) => (
          <li key={s.id} className={`rounded-2xl border p-4 ${s.id === stage.id ? "border-brand bg-brand text-white shadow-lg shadow-emerald-900/20" : "border-line bg-card"}`}>
            <p className="text-lg font-bold">{t(s.label)}</p>
            <p className={`text-sm ${s.id === stage.id ? "text-emerald-50" : "text-muted"}`}>{s.id === stage.id ? t("{range} · now", { range: t(s.range) }) : t(s.range)}</p>
            <p className={`mt-1 text-base ${s.id === stage.id ? "text-white" : "text-muted"}`}>{t(s.hint)}</p>
          </li>
        ))}
      </ol>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader icon={<SunIcon size={24} className="text-warn-mark" />} title={t("Morning: {weekday}, {date}", { weekday: formatWeekday(now, locale), date: formatDate(now, locale) })} />
          <dl className="grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-page p-4"><dt className="text-base text-muted">{t("Cash drawer (books)")}</dt><dd className="num text-2xl font-bold">{formatRs(cash.cashPaise)}</dd></div>
            <div className="rounded-xl bg-page p-4"><dt className="text-base text-muted">{t("Bank / UPI")}</dt><dd className="num text-2xl font-bold">{formatRs(cash.bankPaise)}</dd></div>
          </dl>
          <h3 className="mb-2 mt-5 flex items-center gap-2 font-bold"><TruckIcon size={20} /> {t("Who is delivering today")}</h3>
          {visiting.length === 0 ? (
            <p className="text-muted">{t("No suppliers today, or everything is in stock.")}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {visiting.map((g) => (
                <li key={g.supplierId} className="rounded-xl border border-line p-3">
                  <p className="font-semibold">{g.supplier} <span className="text-base font-normal text-muted">· {g.creditDays ? t("{n}-day credit", { n: g.creditDays }) : t("Pay on delivery")}</span></p>
                  <p className="text-base text-muted">
                    {t("Order: {items}", {
                      items:
                        g.items.slice(0, 5).map((i) => t("{name} ({qty} left)", { name: i.name, qty: formatQty(i.quantity, i.unit, locale) })).join(", ") +
                        (g.items.length > 5 ? ` ${t("+{n} more", { n: g.items.length - 5 })}` : ""),
                    })}
                  </p>
                </li>
              ))}
            </ul>
          )}
          {later.length > 0 && <p className="mt-3 text-base text-muted">{t("At the next visit: {list}", { list: later.map((g) => `${g.supplier} (${g.items.length})`).join(", ") })}</p>}
          <h3 className="mb-2 mt-5 flex items-center gap-2 font-bold"><AlertIcon size={20} /> {t("Due today")}</h3>
          {dueToday.length === 0 ? <p className="text-muted">{t("Nothing is due today. 👍")}</p> : (
            <ul className="divide-y divide-line">
              {dueToday.map((d, i) => <li key={i} className="flex justify-between py-2"><span>{t(d.title)}</span><b className="num">{formatRs(d.amountPaise)}</b></li>)}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader icon={<CartIcon size={24} className="text-brand-dark" />} title={t("During the day: so far")} href="/sell" linkLabel={t("New bill")} />
          <dl className="grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-page p-4"><dt className="text-base text-muted">{t("Sales")}</dt><dd className="num text-2xl font-bold">{formatRs(overview.salesPaise)}</dd><dd className="text-sm text-muted">{overview.bills === 1 ? t("1 bill") : t("{n} bills", { n: overview.bills })}</dd></div>
            <div className="rounded-xl bg-page p-4"><dt className="text-base text-muted">{t("Gross profit")}</dt><dd className="num text-2xl font-bold">{formatRs(overview.grossProfitPaise)}</dd></div>
            <div className="rounded-xl bg-page p-4"><dt className="text-base text-muted">{t("Cash + UPI received")}</dt><dd className="num text-2xl font-bold">{formatRs(overview.collectedPaise)}</dd></div>
            <div className="rounded-xl bg-page p-4"><dt className="text-base text-muted">{t("Credit given")}</dt><dd className="num text-2xl font-bold text-warn">{formatRs(overview.udharGivenPaise)}</dd></div>
          </dl>
          <p className="mt-3 text-base text-muted">
            {t("Yesterday by this time: {amount}", { amount: formatRs(overview.yesterdaySoFarPaise) })}
            {overview.yesterdaySoFarPaise > 0 && <> ({overview.salesPaise >= overview.yesterdaySoFarPaise ? "▲" : "▼"} {Math.abs(Math.round(((overview.salesPaise - overview.yesterdaySoFarPaise) / overview.yesterdaySoFarPaise) * 100))}%)</>}
          </p>
          <h3 className="mb-2 mt-5 flex items-center gap-2 font-bold"><UsersIcon size={20} /> {t("Ask these customers for payment this evening")}</h3>
          {slow.length === 0 ? <p className="text-muted">{t("No old credit pending. 👍")}</p> : (
            <ul className="divide-y divide-line">
              {slow.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-3 py-2">
                  <Link href={`/customers/${c.id}`} className="font-semibold hover:underline">{c.name}</Link>
                  <span className="flex items-center gap-2"><Badge tone="amber">{t("30+ days")}</Badge><b className="num">{formatINR(c.balancePaise)}</b></span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card className={stage.id === "night" ? "ring-2 ring-brand" : ""}>
        <CardHeader icon={<ClockIcon size={24} className="text-muted" />} title={t("Night: count the cash and close the day")} />
        <p className="mb-4 text-muted">{t("Count the cash drawer. If it differs from the books, we write the difference down so tomorrow starts true.")} <WalletIcon size={18} className="inline" /></p>
        <CloseDay expectedPaise={cash.cashPaise} />
      </Card>
    </>
  );
}

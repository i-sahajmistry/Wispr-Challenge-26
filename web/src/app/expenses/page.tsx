import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { AlertIcon, ReceiptIcon, TruckIcon } from "@/components/ui/icons";
import { Badge, Card, CardHeader, EmptyState, PageTitle, Skeleton, StatCard } from "@/components/ui/kit";
import { getFixedCosts, getPayables } from "@/lib/engine/books";
import { formatDate, formatRs, formatWhen } from "@/lib/format";
import { getI18n } from "@/lib/i18n/server";
import { getExpenseBreakdown, getRecentExpenses } from "@/lib/queries";
import { istDate, istDayStart, clockNow } from "@/lib/time";
import { AddExpense, PayButton } from "./ExpenseForms";

export const metadata: Metadata = { title: "Expenses · Dukaan CFO" };

const noon = (day: string) => new Date(`${day}T12:00:00+05:30`);

export default function ExpensesPage() {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <Suspense fallback={<Skeleton className="h-[40rem]" />}>
        <Expenses />
      </Suspense>
    </main>
  );
}

async function Expenses() {
  await connection();
  const { t, locale } = await getI18n();
  const now = clockNow();
  const today = istDate(now);
  const monthStart = `${today.slice(0, 7)}-01`;
  const [fixed, payables, breakdown, recent] = await Promise.all([
    getFixedCosts(),
    getPayables(now),
    getExpenseBreakdown(istDayStart(monthStart), now),
    getRecentExpenses(30),
  ]);
  const monthTotal = breakdown.reduce((s, b) => s + b.totalPaise, 0);
  const max = Math.max(...breakdown.map((b) => b.totalPaise), 1);
  // Supplier bills collapse to one row per supplier (the payment settles the oldest first).
  const suppliers = [...payables.bills.reduce((m, b) => m.set(b.supplierId, { id: b.supplierId, name: b.supplier, owed: (m.get(b.supplierId)?.owed ?? 0) + b.owedPaise, due: [m.get(b.supplierId)?.due, b.dueOn].filter(Boolean).sort()[0]! }), new Map<string, { id: string; name: string; owed: number; due: string }>()).values()].sort((a, b) => a.due.localeCompare(b.due));
  // Monthly bills and supplier dues in one list, soonest due first.
  const bills = [
    ...fixed.map((f) => ({ kind: "bill" as const, id: f.id, name: f.title, owed: f.amountPaise, due: f.nextDueOn })),
    ...suppliers.map((x) => ({ kind: "supplier" as const, id: x.id, name: x.name, owed: x.owed, due: x.due })),
  ].sort((a, b) => a.due.localeCompare(b.due) || b.owed - a.owed);

  return (
    <>
      <PageTitle title={t("Expenses")} subtitle={t("Everything you pay to run the shop. It all flows into your profit and cash.")} />
      <section aria-label={t("Expense summary")} className="grid grid-cols-2 gap-3 sm:gap-4 [&>:last-child:nth-child(odd)]:col-span-2 sm:[&>:last-child:nth-child(odd)]:col-span-1 sm:grid-cols-3">
        <StatCard href="/profit" icon={<ReceiptIcon size={30} />} tone="amber" label={t("Spent this month")} value={formatRs(monthTotal)} note={t("See the effect on profit →")} />
        <StatCard icon={<AlertIcon size={30} />} tone={fixed.length ? "blue" : "gray"} label={t("Monthly bills to pay")} value={formatRs(fixed.reduce((s, f) => s + f.amountPaise, 0))} note={t("{n} fixed costs set up", { n: fixed.length })} />
        <StatCard icon={<TruckIcon size={30} />} tone={payables.overduePaise > 0 ? "red" : "blue"} label={t("Owed to suppliers")} value={formatRs(payables.totalPaise)} note={payables.overduePaise > 0 ? t("{amount} is overdue", { amount: formatRs(payables.overduePaise) }) : t("Nothing overdue")} />
      </section>

      <AddExpense />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader icon={<AlertIcon size={24} className="text-warn-mark" />} title={t("Bills to pay")} />
          {bills.length === 0 ? (
            <EmptyState title={t("No bills yet. Fixed costs from setup and supplier bills from goods received show up here.")} />
          ) : (
            <ul className="divide-y divide-line">
              {bills.map((b) => (
                <li key={`${b.kind}-${b.id}`} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="font-semibold">
                      {b.kind === "bill" ? t(b.name) : b.name} {b.kind === "supplier" && <Badge tone="blue">{t("Supplier")}</Badge>}
                    </p>
                    <p className={`text-base ${b.due < today ? "font-semibold text-danger" : "text-muted"}`}>
                      {b.due < today ? t("Overdue since {date}", { date: formatDate(noon(b.due), locale) }) : t("Due {date}", { date: formatDate(noon(b.due), locale) })}
                    </p>
                  </div>
                  <div className="flex items-center gap-3"><b className="num text-lg">{formatRs(b.owed)}</b><PayButton kind={b.kind} id={b.id} owedPaise={b.owed} /></div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader icon={<ReceiptIcon size={24} className="text-muted" />} title={t("This month by type")} href="/profit" linkLabel={t("Profit & Cash")} />
          {breakdown.length === 0 ? (
            <EmptyState title={t("No expenses recorded this month.")} />
          ) : (
            <ul className="flex flex-col gap-3">
              {breakdown.map((b) => (
                <li key={b.category}>
                  <div className="flex justify-between text-base"><span className="font-medium capitalize">{t(b.category)}</span><b className="num">{formatRs(b.totalPaise)}</b></div>
                  <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-line"><div className="h-full rounded-full bg-brand" style={{ width: `${Math.max(4, (b.totalPaise / max) * 100)}%` }} /></div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card>
        <CardHeader icon={<ReceiptIcon size={24} className="text-muted" />} title={t("Recent expenses")} />
        {recent.length === 0 ? (
          <EmptyState title={t("Nothing recorded yet.")} />
        ) : (
          <ul className="divide-y divide-line">
            {recent.map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="font-semibold"><span className="capitalize">{t(e.category)}</span>{e.description ? ` · ${t(e.description)}` : ""}</p>
                  <p className="text-base text-muted">{formatWhen(e.at, now, locale)} · {e.method === "upi" ? t("Bank / UPI") : t("Cash drawer")}</p>
                </div>
                <b className="num text-lg">−{formatRs(e.amountPaise)}</b>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-4 text-base text-muted">
          <Link href="/reports" className="font-semibold text-brand-dark hover:underline">{t("Open reports →")}</Link>
        </p>
      </Card>
    </>
  );
}

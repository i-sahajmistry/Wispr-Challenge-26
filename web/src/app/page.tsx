import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import {
  AlertIcon,
  BoxIcon,
  CartIcon,
  ChartIcon,
  ClockIcon,
  ReceiptIcon,
  TruckIcon,
  UsersIcon,
  WalletIcon,
} from "@/components/ui/icons";
import Briefing from "@/components/engine/Briefing";
import VoiceChat from "@/components/VoiceChat";
import { voiceProviders } from "@/lib/voiceProviders";
import { Badge, Card, CardHeader, Skeleton, StatCard } from "@/components/ui/kit";
import { formatDate, formatINR, formatQty, formatRs, formatWhen, formatWeekday, PAYMENT_LABEL } from "@/lib/format";
import { getI18n } from "@/lib/i18n/server";
import type { T } from "@/lib/i18n/core";
import { getCashPosition, getPeriodBooks } from "@/lib/engine/books";
import { examplesFor } from "@/lib/examples";
import { getExampleNames, getLowStock, getRecentActivity, type Activity } from "@/lib/queries";
import { addDays, istDate } from "@/lib/time";

// i18n keys: titles and subtitles below are translated at render (see lib/i18n/hi/shell.ts).
const ACTIONS = [
  { href: "/sell", title: "Record a Sale", subtitle: "Make a new bill", icon: CartIcon, tone: "bg-brand-soft text-brand-dark" },
  { href: "/inventory", title: "Inventory", subtitle: "Shortfalls, dead stock and reordering", icon: BoxIcon, tone: "bg-info-soft text-sky-800" },
  { href: "/customers", title: "Customer Credit", subtitle: "Who owes how much", icon: UsersIcon, tone: "bg-warn-soft text-warn" },
  { href: "/expenses", title: "Expenses", subtitle: "Rent, bills and supplier payments", icon: ReceiptIcon, tone: "bg-violet-100 text-violet-800" },
  { href: "/reports", title: "Reports", subtitle: "Profit, forecast and what to buy", icon: ChartIcon, tone: "bg-brand-soft text-brand-dark" },
];

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <Suspense fallback={null}>
        <Header />
      </Suspense>

      <Suspense fallback={<Skeleton className="h-56" />}>
        <VoiceHero />
      </Suspense>

      <Suspense fallback={null}>
        <GettingStarted />
      </Suspense>

      <Suspense
        fallback={
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Skeleton className="h-32" />
            <Skeleton className="h-32" />
            <Skeleton className="h-32" />
            <Skeleton className="h-32" />
          </div>
        }
      >
        <Kpis />
      </Suspense>

      <Suspense fallback={<Skeleton className="h-64" />}>
        <Briefing />
      </Suspense>

      <Suspense fallback={<Skeleton className="h-64" />}>
        <Actions />
      </Suspense>

      <div className="grid gap-6 lg:grid-cols-2">
        <Suspense fallback={<Skeleton className="h-80" />}>
          <DuesCard />
        </Suspense>
        <Suspense fallback={<Skeleton className="h-80" />}>
          <LowStockCard />
        </Suspense>
      </div>
      <Suspense fallback={<Skeleton className="h-80" />}>
        <ActivityCard />
      </Suspense>
    </main>
  );
}

async function Header() {
  await connection();
  const { t, locale } = await getI18n();
  const now = new Date();
  return (
    <div className="flex flex-wrap items-end justify-between gap-2">
      <div>
        <h1 className="text-[28px] font-bold leading-tight sm:text-[32px]">{t("Welcome")} 👋</h1>
        <p className="text-lg text-muted">{t("Your shop's books, made simple.")}</p>
      </div>
      <p className="flex items-center gap-2 rounded-xl border border-line bg-card px-4 py-2 text-base font-medium text-muted">
        <ClockIcon size={20} />
        {formatWeekday(now, locale)}, {formatDate(now, locale)}
      </p>
    </div>
  );
}

async function Actions() {
  await connection();
  const { t } = await getI18n();
  return (
    <section aria-label={t("What do you want to do?")} className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {ACTIONS.map((a) => (
        <Link
          key={a.href}
          href={a.href}
          className="flex min-h-[140px] flex-col justify-between gap-4 rounded-2xl border border-line bg-card p-6 shadow-sm transition hover:-translate-y-0.5 hover:border-brand hover:shadow-md"
        >
          <span className={`flex h-14 w-14 items-center justify-center rounded-2xl ${a.tone}`}>
            <a.icon size={32} />
          </span>
          <span>
            <span className="block text-xl font-bold">{t(a.title)}</span>
            <span className="block text-base text-muted">{t(a.subtitle)}</span>
          </span>
        </Link>
      ))}
    </section>
  );
}

async function VoiceHero() {
  await connection();
  const { locale } = await getI18n();
  // The conversation happens right here on Home: no new page.
  return <VoiceChat embedded providers={voiceProviders()} examples={examplesFor(await getExampleNames(), locale)} />;
}

async function Kpis() {
  await connection();
  const { t } = await getI18n();
  const yesterday = addDays(istDate(), -1);
  const [books, cash, low] = await Promise.all([getPeriodBooks(yesterday, yesterday), getCashPosition(), getLowStock()]);
  const net = books.pnl.netProfitPaise;
  return (
    <section aria-label={t("Your shop at a glance")} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <StatCard
        href={`/profit?day=${yesterday}`}
        tone={net < 0 ? "red" : "green"}
        icon={<ChartIcon size={30} />}
        label={net < 0 ? t("Yesterday's loss") : t("Yesterday's profit")}
        value={formatRs(Math.abs(net))}
        note={t("on sales of {amount}", { amount: formatRs(books.pnl.revenuePaise) })}
      />
      <StatCard
        href="/profit"
        tone="blue"
        icon={<WalletIcon size={30} />}
        label={t("Cash available")}
        value={formatRs(cash.availablePaise)}
        note={t("Cash drawer {cash} · Bank {bank}", { cash: formatRs(cash.cashPaise), bank: formatRs(cash.bankPaise) })}
      />
      <StatCard
        href="/customers"
        tone="amber"
        icon={<UsersIcon size={30} />}
        label={t("Credit to collect")}
        value={formatRs(cash.receivablePaise)}
        note={cash.receivableCustomers === 1 ? t("from 1 customer") : t("from {n} customers", { n: cash.receivableCustomers })}
      />
      <StatCard
        href="/inventory?filter=low"
        tone={low.length > 0 ? "red" : "green"}
        icon={<AlertIcon size={30} />}
        label={t("Low stock items")}
        value={String(low.length)}
        note={low.length > 0 ? t("Order soon") : t("All stocked up")}
      />
    </section>
  );
}

const noon = (day: string) => new Date(`${day}T12:00:00+05:30`);

async function DuesCard() {
  await connection();
  const { t, locale } = await getI18n();
  const cash = await getCashPosition();
  const today = istDate();
  const short = cash.duePaise > cash.availablePaise;
  return (
    <Card>
      <CardHeader icon={<ReceiptIcon size={24} className="text-warn-mark" />} title={t("Due in the next 7 days")} href="/profit" linkLabel={t("Profit & cash")} />
      {cash.dues.length === 0 ? (
        <p className="py-6 text-center text-muted">{t("No payments due this week. 👍")}</p>
      ) : (
        <>
          <ul className="divide-y divide-line">
            {cash.dues.map((d, i) => (
              <li key={`${d.on}-${d.title}-${i}`} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="truncate font-semibold">{t(d.title)}</p>
                  <p className={`text-base ${d.on <= addDays(today, 1) ? "font-semibold text-danger" : "text-muted"}`}>
                    {d.on < today
                      ? t("Overdue since {date}", { date: formatDate(noon(d.on), locale) })
                      : d.on === today
                        ? t("Today · {date}", { date: formatDate(noon(d.on), locale) })
                        : d.on === addDays(today, 1)
                          ? t("Tomorrow · {date}", { date: formatDate(noon(d.on), locale) })
                          : formatDate(noon(d.on), locale)}
                  </p>
                </div>
                <p className="num shrink-0 text-lg font-bold">{formatRs(d.amountPaise)}</p>
              </li>
            ))}
          </ul>
          <p className={`mt-3 rounded-xl p-3 text-base ${short ? "bg-warn-soft text-warn" : "bg-brand-soft text-brand-dark"}`}>
            {short
              ? t("Total {due} · you have {cash} now, so this week's sales must cover the rest.", { due: formatRs(cash.duePaise), cash: formatRs(cash.availablePaise) })
              : t("Total {due} · you have {cash} now.", { due: formatRs(cash.duePaise), cash: formatRs(cash.availablePaise) })}
          </p>
        </>
      )}
    </Card>
  );
}

async function LowStockCard() {
  await connection();
  const { t, locale } = await getI18n();
  const low = await getLowStock(5);
  return (
    <Card>
      <CardHeader icon={<AlertIcon size={24} className="text-warn-mark" />} title={t("Low Stock Alerts")} href="/inventory?filter=low" />
      {low.length === 0 ? (
        <p className="py-6 text-center text-muted">{t("Everything is in stock. 👍")}</p>
      ) : (
        <ul className="divide-y divide-line">
          {low.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="truncate font-semibold">{p.name}</p>
                <p className={`num text-base font-medium ${p.quantity <= p.minStock / 3 ? "text-danger" : "text-warn"}`}>
                  {t("Only {qty} left", { qty: formatQty(p.quantity, p.unit, locale) })}
                </p>
              </div>
              <Badge tone={p.quantity <= p.minStock / 3 ? "red" : "amber"}>{t("Order soon")}</Badge>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// i18n keys: the labels below are translated at render (see lib/i18n/hi/shell.ts).
const ACTIVITY: Record<Activity["kind"], { icon: typeof CartIcon; dot: string; label: string }> = {
  sale: { icon: CartIcon, dot: "bg-brand", label: "Sale" },
  payment: { icon: WalletIcon, dot: "bg-sky-600", label: "Credit payment" },
  purchase: { icon: TruckIcon, dot: "bg-violet-600", label: "Stock received" },
  expense: { icon: ReceiptIcon, dot: "bg-warn-mark", label: "Expense" },
};

function activityLine(a: Activity, t: T) {
  if (a.kind === "sale") {
    const n = Number(a.detail);
    const items = !a.detail ? t("Goods on credit") : n === 1 ? t("1 item") : t("{n} items", { n: a.detail });
    return `${t(a.title)} · ${items} · ${t(PAYMENT_LABEL[a.method ?? ""] ?? "Cash")}`;
  }
  if (a.kind === "payment") return t("{name} paid back · {method}", { name: a.title, method: a.method === "upi" ? t("UPI") : t("Cash") });
  if (a.kind === "purchase") return t("From {supplier} · {n} items", { supplier: a.title, n: a.detail });
  return t(a.title);
}

async function ActivityCard() {
  await connection();
  const { t, locale } = await getI18n();
  const items = await getRecentActivity(6);
  return (
    <Card>
      <CardHeader icon={<ClockIcon size={24} className="text-muted" />} title={t("Recent Activity")} href="/sales" />
      <ol className="flex flex-col">
        {items.map((a) => {
          const meta = ACTIVITY[a.kind];
          const body = (
            <div className="flex items-start gap-3 py-3">
              <span className={`mt-2 h-3 w-3 shrink-0 rounded-full ${meta.dot}`} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{t(meta.label)}</p>
                <p className="truncate text-base text-muted">{activityLine(a, t)}</p>
              </div>
              <div className="shrink-0 text-right">
                <p className={`num font-bold ${a.kind === "expense" || a.kind === "purchase" ? "text-ink" : "text-brand-dark"}`}>
                  {a.kind === "expense" || a.kind === "purchase" ? "−" : "+"}
                  {formatINR(a.amountPaise)}
                </p>
                <p className="text-sm text-faint">{formatWhen(a.at, new Date(), locale)}</p>
              </div>
            </div>
          );
          return (
            <li key={`${a.kind}-${a.id}`} className="border-b border-line last:border-0">
              {a.href ? (
                <Link href={a.href} className="block rounded-lg hover:bg-page">
                  {body}
                </Link>
              ) : (
                body
              )}
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

/** A brand-new shop has no sales yet: three clear first steps instead of empty tiles. */
async function GettingStarted() {
  await connection();
  const { t } = await getI18n();
  if ((await getRecentActivity(1)).length > 0) return null;
  const steps = [
    { href: "/sell", title: t("Make your first bill"), hint: t("Tap products, choose cash or credit, save.") },
    { href: "/customers", title: t("Add your regular customers"), hint: t("Name and mobile number, so credit is never forgotten.") },
    { href: "/expenses", title: t("Add your monthly bills"), hint: t("Rent, salary and electricity, so profit is real.") },
  ];
  return (
    <Card className="border-emerald-200 bg-gradient-to-br from-emerald-50 to-white">
      <h2 className="text-xl font-bold">{t("Your shop is open. Three things to do first")}</h2>
      <ol className="mt-3 grid gap-3 md:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.href}>
            <Link href={s.href} className="flex h-full gap-3 rounded-xl border border-line bg-card p-4 hover:border-brand">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand text-lg font-bold text-white">{i + 1}</span>
              <span><span className="block font-semibold">{s.title}</span><span className="block text-base text-muted">{s.hint}</span></span>
            </Link>
          </li>
        ))}
      </ol>
    </Card>
  );
}

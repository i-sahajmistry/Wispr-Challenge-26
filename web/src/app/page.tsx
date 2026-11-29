import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import {
  AlertIcon,
  BoxIcon,
  CartIcon,
  CheckIcon,
  ChartIcon,
  ClockIcon,
  MicIcon,
  ReceiptIcon,
  TruckIcon,
  UsersIcon,
  WalletIcon,
} from "@/components/ui/icons";
import { Badge, Card, CardHeader, Skeleton, StatCard } from "@/components/ui/kit";
import { formatDate, formatINR, formatQty, formatRs, formatWhen, formatWeekday, PAYMENT_LABEL } from "@/lib/format";
import { getCashPosition, getPeriodBooks } from "@/lib/engine/books";
import { getBriefing } from "@/lib/engine/briefing";
import type { ActionKind } from "@/lib/engine/decisions";
import { getLowStock, getRecentActivity, type Activity } from "@/lib/queries";
import { addDays, istDate } from "@/lib/time";

const EXAMPLES = ["Aaj kitni sale hui?", "Maggi ka stock kitna hai?", "Sunita ka kitna udhaar hai?"];


export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-[28px] font-bold leading-tight sm:text-[32px]">Namaste! 👋</h1>
          <p className="text-lg text-muted">Apni dukaan ka hisaab, ab aur aasaan.</p>
        </div>
        <Suspense fallback={null}>
          <Today />
        </Suspense>
      </div>

      <VoiceHero />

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

      <Suspense fallback={<Skeleton className="h-96" />}>
        <BriefingCard />
      </Suspense>


      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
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

async function Today() {
  await connection();
  const now = new Date();
  return (
    <p className="flex items-center gap-2 rounded-xl border border-line bg-card px-4 py-2 text-base font-medium text-muted">
      <ClockIcon size={20} />
      {formatWeekday(now)}, {formatDate(now)}
    </p>
  );
}

function VoiceHero() {
  return (
    <section className="grid items-center gap-6 rounded-3xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-emerald-50 p-6 shadow-sm md:grid-cols-[auto_1fr] md:p-8">
      <div className="flex flex-col items-center gap-3">
        <Link
          href="/assistant?listen=1"
          aria-label="Tap and speak to Dukaan CFO"
          className="relative flex h-36 w-36 items-center justify-center rounded-full bg-brand text-white shadow-xl shadow-emerald-900/25 transition hover:scale-[1.03] hover:bg-brand-dark"
        >
          <span className="absolute inset-0 -z-0 animate-ping rounded-full bg-brand opacity-15" />
          <MicIcon size={64} className="relative" />
        </Link>
        <p className="text-xl font-bold">Tap and speak</p>
      </div>
      <div className="flex flex-col gap-3">
        <p className="text-[26px] font-bold leading-tight">Bas boliye… 🎙️</p>
        <p className="text-lg text-muted">Sale, stock ya udhaar: Hindi, Hinglish ya English mein boliye. Kuch bhi save karne se pehle hum aapse poochhenge.</p>
        <p className="mt-1 text-base font-semibold text-muted">Try saying:</p>
        <div className="flex flex-wrap gap-2">
          {EXAMPLES.map((q) => (
            <Link
              key={q}
              href={`/assistant?q=${encodeURIComponent(q)}`}
              className="flex min-h-12 items-center rounded-full border border-line bg-card px-4 text-base font-medium shadow-sm hover:border-brand"
            >
              “{q}”
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}

async function Kpis() {
  await connection();
  const yesterday = addDays(istDate(), -1);
  const [books, cash, low] = await Promise.all([getPeriodBooks(yesterday, yesterday), getCashPosition(), getLowStock()]);
  const net = books.pnl.netProfitPaise;
  return (
    <section aria-label="Your shop at a glance" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <StatCard
        href={`/profit?day=${yesterday}`}
        tone={net < 0 ? "red" : "green"}
        icon={<ChartIcon size={30} />}
        label={net < 0 ? "Yesterday's loss" : "Yesterday's profit"}
        value={formatRs(Math.abs(net))}
        note={`on sales of ${formatRs(books.pnl.revenuePaise)}`}
      />
      <StatCard
        href="/forecast"
        tone="blue"
        icon={<WalletIcon size={30} />}
        label="Cash available"
        value={formatRs(cash.availablePaise)}
        note={`Galla ${formatRs(cash.cashPaise)} · Bank ${formatRs(cash.bankPaise)}`}
      />
      <StatCard
        href="/customers"
        tone="amber"
        icon={<UsersIcon size={30} />}
        label="Udhar to collect"
        value={formatRs(cash.receivablePaise)}
        note={`from ${cash.receivableCustomers} customers`}
      />
      <StatCard
        href="/inventory?filter=low"
        tone={low.length > 0 ? "red" : "green"}
        icon={<AlertIcon size={30} />}
        label="Low stock items"
        value={String(low.length)}
        note={low.length > 0 ? "Order soon" : "All stocked up"}
      />
    </section>
  );
}

const ACTION_STYLE: Record<ActionKind, { icon: typeof CartIcon; className: string }> = {
  crunch: { icon: AlertIcon, className: "bg-danger-soft text-danger" },
  collect: { icon: UsersIcon, className: "bg-amber-100 text-amber-800" },
  pay: { icon: ReceiptIcon, className: "bg-warn-soft text-warn" },
  restock: { icon: TruckIcon, className: "bg-sky-100 text-sky-800" },
  overstock: { icon: BoxIcon, className: "bg-violet-100 text-violet-800" },
  expiry: { icon: ClockIcon, className: "bg-orange-100 text-orange-800" },
};

async function BriefingCard() {
  await connection();
  const { actions, cash } = await getBriefing();
  return (
    <Card>
      <CardHeader icon={<CheckIcon size={24} className="text-brand" />} title="Aaj kya karein" href={cash.crunch ? "/simulate" : "/plan"} linkLabel={cash.crunch ? "Plan for a surprise" : "Purchase plan"} />
      {actions.length === 0 ? (
        <p className="py-6 text-center text-muted">Aaj sab theek hai. Koi zaroori kaam nahi. 👍</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {actions.map((a, i) => {
            const style = ACTION_STYLE[a.kind];
            const Icon = style.icon;
            return (
              <li key={a.kind + a.title}>
                <Link href={a.href} className="flex items-start gap-3 rounded-2xl border border-line p-3 hover:border-brand sm:p-4">
                  <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${style.className}`} aria-hidden="true">
                    <Icon size={24} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-lg font-bold leading-snug">
                      <span className="sr-only">{i + 1}. </span>
                      {a.title}
                    </span>
                    <span className="mt-1 block text-base text-muted">{a.why}</span>
                  </span>
                  <span className="hidden shrink-0 self-center text-base font-semibold text-brand-dark sm:block">{a.linkLabel} →</span>
                </Link>
              </li>
            );
          })}
        </ol>
      )}
    </Card>
  );
}

const noon = (day: string) => new Date(`${day}T12:00:00+05:30`);

async function DuesCard() {
  await connection();
  const cash = await getCashPosition();
  const today = istDate();
  const short = cash.duePaise > cash.availablePaise;
  return (
    <Card>
      <CardHeader icon={<ReceiptIcon size={24} className="text-warn-mark" />} title="Due in the next 7 days" href="/forecast" linkLabel="Forecast" />
      {cash.dues.length === 0 ? (
        <p className="py-6 text-center text-muted">Is hafte koi payment nahi. 👍</p>
      ) : (
        <>
          <ul className="divide-y divide-line">
            {cash.dues.map((d, i) => (
              <li key={`${d.on}-${d.title}-${i}`} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="truncate font-semibold">{d.title}</p>
                  <p className={`text-base ${d.on <= addDays(today, 1) ? "font-semibold text-danger" : "text-muted"}`}>
                    {d.on < today ? "Overdue since " : d.on === today ? "Today · " : d.on === addDays(today, 1) ? "Tomorrow · " : ""}
                    {formatDate(noon(d.on))}
                  </p>
                </div>
                <p className="num shrink-0 text-lg font-bold">{formatRs(d.amountPaise)}</p>
              </li>
            ))}
          </ul>
          <p className={`mt-3 rounded-xl p-3 text-base ${short ? "bg-warn-soft text-warn" : "bg-brand-soft text-brand-dark"}`}>
            Total <b className="num">{formatRs(cash.duePaise)}</b> · you have <b className="num">{formatRs(cash.availablePaise)}</b> now
            {short ? ", so this week's sales must cover the rest." : "."}
          </p>
        </>
      )}
      <Link href="/suppliers" className="mt-3 flex min-h-12 items-center justify-center gap-2 rounded-xl border border-line text-base font-semibold hover:border-brand">
        Suppliers ka hisaab · payment likho
      </Link>
    </Card>
  );
}

async function LowStockCard() {
  await connection();
  const low = await getLowStock(5);
  return (
    <Card>
      <CardHeader icon={<AlertIcon size={24} className="text-warn-mark" />} title="Low Stock Alerts" href="/inventory?filter=low" />
      {low.length === 0 ? (
        <p className="py-6 text-center text-muted">Sab kuch stock mein hai. 👍</p>
      ) : (
        <ul className="divide-y divide-line">
          {low.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="truncate font-semibold">{p.name}</p>
                <p className={`num text-base font-medium ${p.quantity <= p.minStock / 3 ? "text-danger" : "text-warn"}`}>
                  Only {formatQty(p.quantity, p.unit)} left
                </p>
              </div>
              <Badge tone={p.quantity <= p.minStock / 3 ? "red" : "amber"}>Order soon</Badge>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const ACTIVITY: Record<Activity["kind"], { icon: typeof CartIcon; dot: string; label: string }> = {
  sale: { icon: CartIcon, dot: "bg-brand", label: "Sale" },
  payment: { icon: WalletIcon, dot: "bg-sky-600", label: "Udhar payment" },
  purchase: { icon: TruckIcon, dot: "bg-violet-600", label: "Stock received" },
  expense: { icon: ReceiptIcon, dot: "bg-warn-mark", label: "Expense" },
};

function activityLine(a: Activity) {
  if (a.kind === "sale") {
    const items = a.detail ? `${a.detail} item${a.detail === "1" ? "" : "s"}` : "Goods on credit";
    return `${a.title} · ${items} · ${PAYMENT_LABEL[a.method ?? ""] ?? ""}`;
  }
  if (a.kind === "payment") return `${a.title} paid back · ${a.method === "upi" ? "UPI" : "Cash"}`;
  if (a.kind === "purchase") return `From ${a.title} · ${a.detail} items`;
  return a.title;
}

async function ActivityCard() {
  await connection();
  const items = await getRecentActivity(6);
  return (
    <Card>
      <CardHeader icon={<ClockIcon size={24} className="text-muted" />} title="Recent Activity" href="/sales" />
      <ol className="flex flex-col">
        {items.map((a) => {
          const meta = ACTIVITY[a.kind];
          const body = (
            <div className="flex items-start gap-3 py-3">
              <span className={`mt-2 h-3 w-3 shrink-0 rounded-full ${meta.dot}`} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{meta.label}</p>
                <p className="truncate text-base text-muted">{activityLine(a)}</p>
              </div>
              <div className="shrink-0 text-right">
                <p className={`num font-bold ${a.kind === "expense" || a.kind === "purchase" ? "text-ink" : "text-brand-dark"}`}>
                  {a.kind === "expense" || a.kind === "purchase" ? "−" : "+"}
                  {formatINR(a.amountPaise)}
                </p>
                <p className="text-sm text-faint">{formatWhen(a.at)}</p>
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

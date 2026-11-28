import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { AlertIcon, CartIcon, ChartIcon, TruckIcon, WalletIcon } from "@/components/ui/icons";
import { Badge, Card, CardHeader, Skeleton, StatCard } from "@/components/ui/kit";
import type { BasketLine } from "@/lib/engine/optimizer";
import { getPlan, type Plan } from "@/lib/engine/plan";
import { formatQty, formatRs } from "@/lib/format";

export const metadata: Metadata = { title: "Purchase Plan · Dukaan CFO" };

const noon = (day: string) => new Date(`${day}T12:00:00+05:30`);
const dayFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" });
const when = (day: string) => dayFmt.format(noon(day));
const rs = (paise: number) => (paise < 0 ? `−${formatRs(-paise)}` : formatRs(paise));

export default function PlanPage({ searchParams }: PageProps<"/plan">) {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <Suspense
        fallback={
          <>
            <Skeleton className="h-16 w-1/2" />
            <Skeleton className="h-40" />
            <div className="grid gap-4 sm:grid-cols-3">
              <Skeleton className="h-32" />
              <Skeleton className="h-32" />
              <Skeleton className="h-32" />
            </div>
            <Skeleton className="h-96" />
          </>
        }
      >
        <PlanView searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

/** "₹10,000", "10000", "10k" → paise; anything else → null. */
function parseBudget(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const t = raw.trim().toLowerCase().replace(/[₹,\s]/g, "").replace(/rs\.?/, "");
  const m = t.match(/^(\d+(?:\.\d+)?)(k)?$/);
  if (!m) return null;
  const rupees = Number(m[1]) * (m[2] ? 1000 : 1);
  return rupees >= 0 && rupees <= 10_000_000 ? Math.round(rupees) * 100 : null;
}

async function PlanView({ searchParams }: { searchParams: PageProps<"/plan">["searchParams"] }) {
  await connection();
  const sp = await searchParams;
  const asked = parseBudget(sp.budget);
  const plan = await getPlan(asked);
  return (
    <>
      <div>
        <h1 className="text-[28px] font-bold leading-tight sm:text-[32px]">Purchase Plan</h1>
        <p className="text-lg text-muted">The best stock to buy for next week with the money you have</p>
      </div>
      <BudgetForm plan={plan} invalid={typeof sp.budget === "string" && sp.budget !== "" && asked === null} />
      <Verdict plan={plan} />
      <Summary plan={plan} />
      <div className="grid gap-6 lg:grid-cols-[3fr_2fr] [&>*]:min-w-0">
        <Orders plan={plan} />
        <div className="flex flex-col gap-6">
          <Compare plan={plan} />
          <Dropped plan={plan} />
        </div>
      </div>
      <HowItWorks plan={plan} />
    </>
  );
}

function BudgetForm({ plan, invalid }: { plan: Plan; invalid: boolean }) {
  const presets = [...new Set([plan.safePaise, 500_000, 1_000_000, 2_000_000])].filter((p) => p > 0).sort((a, b) => a - b);
  return (
    <Card>
      <form action="/plan" method="get" className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-1 flex-col gap-2">
          <label htmlFor="budget" className="text-lg font-semibold">
            How much can you spend on stock?
          </label>
          <div className="flex items-center rounded-xl border border-line bg-card focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/30">
            <span className="pl-4 text-xl font-bold text-muted">₹</span>
            <input
              id="budget"
              name="budget"
              inputMode="numeric"
              autoComplete="off"
              defaultValue={Math.round(plan.budgetPaise / 100)}
              aria-describedby="budget-help"
              aria-invalid={invalid || undefined}
              className="num min-h-14 w-full rounded-xl bg-transparent px-3 text-xl font-bold outline-none"
            />
          </div>
          <p id="budget-help" className={`text-base ${invalid ? "font-semibold text-danger" : "text-muted"}`}>
            {invalid ? "Please type an amount in rupees, like 10000." : `Safe to spend now: ${formatRs(plan.safePaise)} (keeps your ${formatRs(plan.bufferPaise)} cushion for ${plan.horizonDays} days).`}
          </p>
        </div>
        <button type="submit" className="flex min-h-14 items-center justify-center gap-2 rounded-xl bg-brand px-6 text-lg font-bold text-white hover:bg-brand-dark">
          <CartIcon size={22} /> Make plan
        </button>
      </form>
      <nav aria-label="Quick amounts" className="mt-3 flex flex-wrap gap-2">
        {presets.map((p) => (
          <Link
            key={p}
            href={`/plan?budget=${Math.round(p / 100)}`}
            aria-current={p === plan.budgetPaise ? "page" : undefined}
            className={`flex min-h-12 items-center rounded-full border px-5 text-base font-semibold ${p === plan.budgetPaise ? "border-brand bg-brand text-white" : "border-line bg-card hover:border-brand"}`}
          >
            {formatRs(p)}
            {p === plan.safePaise ? " · safe" : ""}
          </Link>
        ))}
      </nav>
    </Card>
  );
}

function Verdict({ plan }: { plan: Plan }) {
  if (plan.cut) {
    return (
      <p role="status" className="rounded-2xl border border-amber-200 bg-warn-soft p-4 text-lg">
        <b className="num">{formatRs(plan.cut.askedCostPaise)}</b> ka maal lene se {when(plan.cut.lowest.day)} ko paisa <b className="num">{rs(plan.cut.lowest.paise)}</b> reh jayega, cushion{" "}
        <b className="num">{formatRs(plan.bufferPaise)}</b> se kam. Isliye yeh plan <b className="num">{formatRs(plan.basket.costPaise)}</b> ka hai.
      </p>
    );
  }
  if (plan.safePaise === 0) {
    return (
      <p role="status" className="rounded-2xl border border-red-200 bg-danger-soft p-4 text-lg">
        Paisa pehle se tight hai: kuch na khareedein to bhi {when(plan.baseline.lowest.day)} ko <b className="num">{rs(plan.baseline.lowest.paise)}</b> reh jayega. Sirf zaroori maal lein, aur udhaar wasool karein.
      </p>
    );
  }
  return (
    <p role="status" className="rounded-2xl border border-line bg-card p-4 text-lg">
      <b className="num">{formatRs(plan.basket.costPaise)}</b> ka maal lene se is hafte lagbhag <b className="num">{formatRs(plan.basket.profitPaise)}</b> ka extra munafa, aur paisa sabse kam {when(plan.cash.lowest.day)} ko{" "}
      <b className="num">{rs(plan.cash.lowest.paise)}</b> rahega. 👍
    </p>
  );
}

function Summary({ plan }: { plan: Plan }) {
  const { basket, ideal } = plan;
  const share = ideal.profitPaise > 0 ? Math.round((basket.profitPaise / ideal.profitPaise) * 100) : 0;
  const tight = plan.cash.lowest.paise < plan.bufferPaise;
  return (
    <section aria-label="Summary" className="grid gap-4 sm:grid-cols-3">
      <StatCard icon={<CartIcon size={30} />} tone="blue" label="Spend on stock" value={formatRs(basket.costPaise)} note={`${basket.lines.length} items · ${plan.suppliers.length} suppliers`} />
      <StatCard icon={<ChartIcon size={30} />} tone="green" label="Extra profit this week" value={formatRs(basket.profitPaise)} note={`${share}% of what the full list would earn`} />
      <StatCard
        icon={<WalletIcon size={30} />}
        tone={plan.cash.lowest.paise < 0 ? "red" : tight ? "amber" : "green"}
        label={`Lowest cash, next ${plan.horizonDays} days`}
        value={rs(plan.cash.lowest.paise)}
        note={`${when(plan.cash.lowest.day)} · cushion ${formatRs(plan.bufferPaise)}`}
      />
    </section>
  );
}

/** "2 × 25 kg (50 kg)" or "6 packets". */
function qtyText(l: BasketLine) {
  if (l.packSize > 1) return `${l.packs} × ${formatQty(l.packSize, l.unit)} (${formatQty(l.qty, l.unit)})`;
  return formatQty(l.qty, l.unit);
}

function Orders({ plan }: { plan: Plan }) {
  return (
    <Card>
      <CardHeader icon={<TruckIcon size={24} className="text-sky-700" />} title="What to order" />
      {plan.suppliers.length === 0 ? (
        <p className="py-6 text-center text-muted">Abhi kuch khareedne ki zaroorat nahi, ya paisa nahi hai.</p>
      ) : (
        <div className="flex flex-col gap-5">
          {plan.suppliers.map((s) => (
            <section key={s.supplier} className="rounded-xl border border-line p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-lg font-bold">{s.supplier}</h3>
                <p className="num text-lg font-bold">{formatRs(s.costPaise)}</p>
              </div>
              <p className="text-base text-muted">
                Delivery {when(s.deliveryOn)} · {s.creditDays > 0 ? `pay by ${when(s.paysOn)} (${s.creditDays} days credit)` : "pay on delivery"}
              </p>
              <ul className="mt-2 divide-y divide-line">
                {s.lines.map((l) => (
                  <li key={l.id} className="flex items-start justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <p className="font-semibold">
                        {l.name} {l.essential && <span className="text-sm font-normal text-muted">· essential</span>}
                      </p>
                      <p className="text-base text-muted">
                        {qtyText(l)} · stocked {l.daysStockedWithout === l.daysStocked ? `${l.daysStocked}` : `${l.daysStockedWithout} → ${l.daysStocked}`} of 7 days
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="num font-bold">{formatRs(l.costPaise)}</p>
                      <p className="num text-sm text-brand-dark">+{formatRs(l.profitPaise)}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Card>
  );
}

function Compare({ plan }: { plan: Plan }) {
  const rows = [
    { label: "Full list (no money limit)", b: plan.ideal },
    { label: "Your plan", b: plan.basket },
  ];
  return (
    <Card>
      <CardHeader icon={<ChartIcon size={24} className="text-brand-dark" />} title="Full list vs your plan" />
      <dl className="divide-y divide-line">
        {rows.map((r) => (
          <div key={r.label} className="flex items-baseline justify-between gap-3 py-3">
            <dt>
              <span className="font-semibold">{r.label}</span>
              <span className="block text-sm text-muted">{r.b.lines.length} items</span>
            </dt>
            <dd className="text-right">
              <span className="num block text-lg font-bold">{formatRs(r.b.costPaise)}</span>
              <span className="num block text-sm text-brand-dark">+{formatRs(r.b.profitPaise)} profit</span>
            </dd>
          </div>
        ))}
      </dl>
      {plan.basket.costPaise < plan.ideal.costPaise && plan.basket.costPaise > 0 && (
        <p className="mt-2 text-base text-muted">
          {Math.round((plan.basket.costPaise / plan.ideal.costPaise) * 100)}% of the money brings {Math.round((plan.basket.profitPaise / Math.max(1, plan.ideal.profitPaise)) * 100)}% of the profit: the fastest-selling staples come first.
        </p>
      )}
    </Card>
  );
}

function Dropped({ plan }: { plan: Plan }) {
  const cut = plan.dropped.filter((d) => d.costPaise > 0).sort((a, b) => b.valuePaise - a.valuePaise);
  const stocked = plan.dropped.filter((d) => d.costPaise === 0);
  if (!cut.length && !stocked.length) return null;
  return (
    <Card>
      <CardHeader icon={<AlertIcon size={24} className="text-warn-mark" />} title="Not in this plan" />
      {stocked.length > 0 && (
        <div className="mb-3">
          <Badge tone="gray">Don&apos;t buy: too much stock</Badge>
          <ul className="mt-1 text-base">
            {stocked.map((d) => (
              <li key={d.id} className="py-1">
                {d.name} <span className="text-muted">· {d.reason.replace("Too much stock already ", "")}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {cut.length > 0 && (
        <div>
          <Badge tone="amber">Left for later (less profit per ₹)</Badge>
          <ul className="mt-1 divide-y divide-line text-base">
            {cut.slice(0, 8).map((d) => (
              <li key={d.id} className="flex justify-between gap-3 py-2">
                <span className="min-w-0">
                  {d.name}
                  <span className="block text-sm text-muted">{d.reason.replace("Less profit per rupee ", "").replace(/[()]/g, "")}</span>
                </span>
                <span className="num shrink-0 text-muted">{formatRs(d.costPaise)}</span>
              </li>
            ))}
          </ul>
          {cut.length > 8 && <p className="pt-2 text-sm text-muted">+ {cut.length - 8} smaller items</p>}
        </div>
      )}
    </Card>
  );
}

function HowItWorks({ plan }: { plan: Plan }) {
  return (
    <section className="rounded-2xl border border-line bg-card p-5 text-base text-muted">
      <h2 className="mb-2 text-lg font-bold text-ink">How this plan is made</h2>
      <ul className="list-disc space-y-1 pl-5">
        <li>For every product and every number of packs, we work out the extra sales it brings in the week after delivery (from the forecast), times its margin. Essentials (milk, atta, rice…) get extra weight, because running out sends customers elsewhere.</li>
        <li>We subtract what stock costs to keep: money tied up, milk and bread that may expire, and anything beyond a month of sales.</li>
        <li>Then we pick the mix with the most profit that fits your budget: an exact calculation, not a guess.</li>
        <li>
          Finally we check cash for {plan.horizonDays} days, paying each supplier on their own terms. If the plan would take cash below the {formatRs(plan.bufferPaise)} cushion, we spend less.
        </li>
      </ul>
    </section>
  );
}

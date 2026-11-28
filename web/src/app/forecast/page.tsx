import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { CashChart, type CashPoint } from "@/components/CashChart";
import { AlertIcon, BoxIcon, ChartIcon, ClockIcon, ReceiptIcon, TruckIcon, WalletIcon } from "@/components/ui/icons";
import { Badge, Card, CardHeader, Skeleton, StatCard } from "@/components/ui/kit";
import type { ProductForecast } from "@/lib/engine/demand";
import { BUFFER_DAYS, getForecast, type Forecast } from "@/lib/engine/forecast";
import { formatQty, formatRs } from "@/lib/format";
import { addDays } from "@/lib/time";

export const metadata: Metadata = { title: "7-Day Forecast · Dukaan CFO" };

const HORIZONS = [7, 15, 30] as const;
const noon = (day: string) => new Date(`${day}T12:00:00+05:30`);
const dayFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" });
const longFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "short" });
const shortFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric" });
/** −₹1,319 with a real minus, kept on one line. */
const rs = (paise: number) => (paise < 0 ? `−${formatRs(-paise)}` : formatRs(paise));
/** "Sun, 29 Nov" */
const when = (day: string) => dayFmt.format(noon(day));

function relative(day: string, today: string) {
  const diff = Math.round((Date.parse(day) - Date.parse(today)) / 86_400_000);
  return diff <= 0 ? "today" : diff === 1 ? "tomorrow" : when(day);
}

export default function ForecastPage({ searchParams }: PageProps<"/forecast">) {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <Suspense
        fallback={
          <>
            <Skeleton className="h-16 w-1/2" />
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Skeleton className="h-32" />
              <Skeleton className="h-32" />
              <Skeleton className="h-32" />
              <Skeleton className="h-32" />
            </div>
            <Skeleton className="h-96" />
          </>
        }
      >
        <Dashboard searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Dashboard({ searchParams }: { searchParams: PageProps<"/forecast">["searchParams"] }) {
  await connection();
  const sp = await searchParams;
  const horizon = HORIZONS.find((h) => String(h) === sp.days) ?? 7;
  const f = await getForecast(horizon);

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-bold leading-tight sm:text-[32px]">{horizon}-Day Forecast</h1>
          <p className="text-lg text-muted">Cash, payments and stock for the coming days</p>
        </div>
        <nav aria-label="How far ahead" className="flex flex-wrap gap-2">
          {HORIZONS.map((h) => (
            <Link
              key={h}
              href={h === 7 ? "/forecast" : `/forecast?days=${h}`}
              aria-current={h === horizon ? "page" : undefined}
              className={`flex min-h-12 items-center rounded-full border px-5 text-base font-semibold ${h === horizon ? "border-brand bg-brand text-white" : "border-line bg-card hover:border-brand"}`}
            >
              {h} days
            </Link>
          ))}
        </nav>
      </div>

      <Summary f={f} />

      <Card>
        <CardHeader icon={<WalletIcon size={24} className="text-brand-dark" />} title="Cash each night (galla + bank)" />
        <CashChart points={chartPoints(f)} bufferPaise={f.cash.bufferPaise} />
      </Card>

      <div className="grid gap-6 lg:grid-cols-2 [&>*]:min-w-0">
        <DuesCard f={f} />
        <StockActions f={f} />
      </div>

      <AllProducts f={f} />
      <HowItWorks f={f} />
    </>
  );
}

function chartPoints(f: Forecast): CashPoint[] {
  const label = (title: string, paise: number) => `${title} ${formatRs(paise)}`;
  return [
    { label: "Now", title: "Right now", expectedPaise: f.cash.startPaise, lowPaise: f.cash.startPaise, events: [] },
    ...f.cash.days.map((d) => ({
      label: shortFmt.format(noon(d.day)),
      title: `${longFmt.format(noon(d.day))}, night`,
      expectedPaise: d.closingPaise,
      lowPaise: d.lowClosingPaise,
      events: d.events.map((e) => label(e.title, e.amountPaise)),
    })),
  ];
}

function Summary({ f }: { f: Forecast }) {
  const { cash, demand } = f;
  const tight = cash.lowest.paise < cash.bufferPaise;
  const crunch = cash.crunch;
  const outItems = demand.products.filter((p) => p.status === "out");
  const due = cash.totals.billsPaise;
  return (
    <>
      <section aria-label="Summary" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          icon={<WalletIcon size={30} />}
          tone={cash.lowest.paise < 0 ? "red" : tight ? "amber" : "green"}
          label="Lowest cash"
          value={rs(cash.lowest.paise)}
          note={`${relative(cash.lowest.day, f.today)} night · now ${formatRs(cash.startPaise)}`}
        />
        <StatCard icon={<ReceiptIcon size={30} />} tone="blue" label={`Bills due in ${f.horizon} days`} value={formatRs(due)} note="suppliers, rent, salary, bijli" />
        <StatCard
          icon={<AlertIcon size={30} />}
          tone={outItems.length ? "red" : "green"}
          label="Will run out before delivery"
          value={String(outItems.length)}
          note={outItems.length ? outItems.slice(0, 3).map((p) => p.name.replace(/ \(.*\)$/, "")).join(", ") : "All covered till the next delivery"}
        />
        <StatCard icon={<BoxIcon size={30} />} tone={demand.lockedPaise > 0 ? "amber" : "green"} label="Money stuck in extra stock" value={formatRs(demand.lockedPaise)} note="stock beyond 2 weeks of sales" />
      </section>
      <p className={`rounded-2xl border p-4 text-lg ${crunch ? "border-red-200 bg-danger-soft" : "border-line bg-card"}`}>
        Agle {f.horizon} din mein <b className="num">{formatRs(cash.totals.inPaise)}</b> aane ki ummeed hai aur <b className="num">{formatRs(cash.totals.outPaise)}</b> jaane wala hai.{" "}
        {crunch ? (
          <>
            <b>{relative(crunch.day, f.today) === "today" ? "Aaj" : when(crunch.day)}</b> ko paisa <b className="num whitespace-nowrap">{rs(crunch.paise)}</b> reh jayega, safety cushion{" "}
            <b className="num">{formatRs(cash.bufferPaise)}</b> se kam
            {crunch.events.length > 0 && <> ({crunch.events.slice(0, 2).map((e) => plainName(e.title)).join(" aur ")} ki payment)</>}.
            {cash.lowest.day !== crunch.day && <> Sabse kam {when(cash.lowest.day)} ko: <b className="num whitespace-nowrap text-danger">{rs(cash.lowest.paise)}</b>.</>}
          </>
        ) : (
          <>
            Sabse kam paisa {when(cash.lowest.day)} ko <b className="num">{rs(cash.lowest.paise)}</b> hoga, cushion se upar. 👍
          </>
        )}
      </p>
    </>
  );
}

/** "Amul Distributor (Kapoor Agencies) · new stock (3 Dec)" → "Amul Distributor" */
const plainName = (title: string) => title.split(" · ")[0].replace(/ \(.*\)$/, "");

const KIND_TONE = { supplier: "blue", restock: "gray", fixed: "amber", owner: "gray" } as const;
const KIND_LABEL = { supplier: "Supplier bill", restock: "Usual restock", fixed: "Monthly", owner: "Ghar kharch" } as const;

function DuesCard({ f }: { f: Forecast }) {
  const days = f.cash.days.filter((d) => d.events.some((e) => e.kind !== "restock"));
  return (
    <Card>
      <CardHeader icon={<ClockIcon size={24} className="text-warn-mark" />} title="Payments, day by day" />
      {days.length === 0 ? (
        <p className="py-6 text-center text-muted">Koi badi payment nahi. 👍</p>
      ) : (
        <ol className="divide-y divide-line">
          {days.map((d) => {
            const low = d.closingPaise < f.cash.bufferPaise;
            return (
              <li key={d.day} className="py-3">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="font-bold">{d.day === f.today ? "Today" : when(d.day)}</p>
                  <p className={`num text-base ${low ? "font-bold text-danger" : "text-muted"}`}>night: {rs(d.closingPaise)}</p>
                </div>
                <ul className="mt-1 flex flex-col gap-1">
                  {d.events.filter((e) => e.kind !== "restock").map((e, i) => (
                    <li key={`${e.title}-${i}`} className="flex items-center justify-between gap-3">
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="shrink-0 whitespace-nowrap">
                          <Badge tone={KIND_TONE[e.kind]}>{KIND_LABEL[e.kind]}</Badge>
                        </span>
                        <span className="truncate">{e.title}</span>
                      </span>
                      <span className="num shrink-0 font-semibold">{formatRs(e.amountPaise)}</span>
                    </li>
                  ))}
                </ul>
                {d.restockPaise > 0 && <p className="mt-1 text-sm text-muted">+ {formatRs(d.restockPaise)} for usual stock ({d.events.filter((e) => e.kind === "restock").map((e) => plainName(e.title)).join(", ")})</p>}
              </li>
            );
          })}
        </ol>
      )}
      {f.lateCustomers.length > 0 && (
        <p className="mt-3 rounded-xl bg-warn-soft p-3 text-base text-warn">
          Late on udhaar: {f.lateCustomers.slice(0, 3).map((c) => `${c.name} (${formatRs(c.owedPaise)})`).join(", ")}. Counted at half their usual pace.
        </p>
      )}
    </Card>
  );
}

/** "2 packs of 25 kg (50 kg)" or "6 packets". */
function orderText(p: ProductForecast) {
  if (p.packSize > 1) return `${p.order.packs} × ${formatQty(p.packSize, p.unit)} (${formatQty(p.order.qty, p.unit)})`;
  return formatQty(p.order.qty, p.unit);
}

const perDayText = (p: ProductForecast) => `sells ~${formatQty(Math.round(p.perDay * 10) / 10, p.unit)}/day`;

function StockActions({ f }: { f: Forecast }) {
  const { products } = f.demand;
  const out = products.filter((p) => p.status === "out");
  // Daily deliveries (milk, bread) are routine; the rest is worth a look, soonest first.
  const daily = (p: ProductForecast) => p.nextDelivery === addDays(f.today, 1) && p.followingDelivery === addDays(f.today, 2);
  const orderAll = products.filter((p) => p.status === "order" && !daily(p) && p.runsOutOn !== null && p.runsOutOn <= (p.followingDelivery ?? f.today));
  const order = orderAll.slice(0, 6);
  const excess = products.filter((p) => p.excess);
  const expiry = products.filter((p) => p.expiry && p.expiry.costPaise >= 10_000);
  return (
    <Card>
      <CardHeader icon={<TruckIcon size={24} className="text-sky-700" />} title="Stock: what to do" href="/plan" linkLabel="Purchase plan" />
      <div className="flex flex-col gap-5">
        {out.length > 0 && (
          <Group title="Will run out before the next delivery" tone="red">
            {out.map((p) => (
              <Item key={p.id} name={p.name} right={formatRs(p.order.costPaise)}>
                {formatQty(p.stock, p.unit)} left, {perDayText(p)}: runs out <b>{relative(p.runsOutOn!, f.today)}</b>. Next delivery {p.nextDelivery ? relative(p.nextDelivery, f.today) : "—"}
                {p.supplier ? ` (${p.supplier})` : ""}. Order {orderText(p)}.
                {p.shortfall.profitPaise > 0 && <> About {formatRs(p.shortfall.profitPaise)} profit lost till then.</>}
              </Item>
            ))}
          </Group>
        )}
        {order.length > 0 && (
          <Group title="Order on the next delivery" tone="amber">
            {order.map((p) => (
              <Item key={p.id} name={p.name} right={formatRs(p.order.costPaise)}>
                {formatQty(p.stock, p.unit)} left, lasts till {when(p.runsOutOn!)}. Order {orderText(p)} for {p.nextDelivery ? when(p.nextDelivery) : "the next delivery"}.
              </Item>
            ))}
            {orderAll.length > order.length && <li className="py-2 text-base text-muted">+ {orderAll.length - order.length} more in &ldquo;All products&rdquo; below</li>}
          </Group>
        )}
        {excess.length > 0 && (
          <Group title="Too much stock: don't buy" tone="gray">
            {excess.map((p) => (
              <Item key={p.id} name={p.name} right={formatRs(p.excess!.lockedPaise)}>
                {formatQty(p.stock, p.unit)} in stock = {p.coverDays === null ? "not selling lately" : `${Math.round(p.coverDays)} days of sales`}. {formatRs(p.excess!.lockedPaise)} stuck beyond 2 weeks.
              </Item>
            ))}
          </Group>
        )}
        {expiry.length > 0 && (
          <Group title="May expire unsold" tone="amber">
            {expiry.map((p) => (
              <Item key={p.id} name={p.name} right={formatRs(p.expiry!.costPaise)}>
                About {formatQty(Math.round(p.expiry!.units), p.unit)} may not sell {p.expiry!.on === f.today ? "today, its last day" : `before ${when(p.expiry!.on)} ends`}. Sell older stock first, or offer a small discount.
              </Item>
            ))}
          </Group>
        )}
        {!out.length && !order.length && !excess.length && !expiry.length && <p className="py-6 text-center text-muted">Stock theek hai. 👍</p>}
      </div>
    </Card>
  );
}

function Group({ title, tone, children }: { title: string; tone: "red" | "amber" | "gray"; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-1">
        <Badge tone={tone}>{title}</Badge>
      </h3>
      <ul className="divide-y divide-line">{children}</ul>
    </section>
  );
}

function Item({ name, right, children }: { name: string; right: string; children: React.ReactNode }) {
  return (
    <li className="flex items-start justify-between gap-3 py-3">
      <div className="min-w-0">
        <p className="font-semibold">{name}</p>
        <p className="text-base text-muted">{children}</p>
      </div>
      <p className="num shrink-0 text-lg font-bold">{right}</p>
    </li>
  );
}

const STATUS: Record<ProductForecast["status"], { label: string; tone: "red" | "amber" | "gray" | "green" }> = {
  out: { label: "Order now", tone: "red" },
  order: { label: "Order", tone: "amber" },
  excess: { label: "Too much", tone: "gray" },
  ok: { label: "OK", tone: "green" },
};

function AllProducts({ f }: { f: Forecast }) {
  return (
    <Card>
      <details>
        <summary className="flex min-h-12 cursor-pointer items-center gap-2 text-xl font-bold">
          <ChartIcon size={24} className="text-brand-dark" />
          All products: next 7 days
        </summary>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-base">
            <thead className="text-sm text-muted">
              <tr>
                <th className="py-2 pr-3 font-semibold">Product</th>
                <th className="py-2 pr-3 text-right font-semibold">In stock</th>
                <th className="py-2 pr-3 text-right font-semibold">Will sell (7 days)</th>
                <th className="py-2 pr-3 font-semibold">Runs out</th>
                <th className="py-2 pr-3 font-semibold">Next delivery</th>
                <th className="py-2 font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {f.demand.products.map((p) => (
                <tr key={p.id}>
                  <td className="py-2 pr-3">
                    {p.name}
                    {p.essential && <span className="ml-1 text-sm text-muted">· essential</span>}
                  </td>
                  <td className="num py-2 pr-3 text-right">{formatQty(p.stock, p.unit)}</td>
                  <td className="num py-2 pr-3 text-right">
                    {Math.round(p.week.expected)}
                    <span className="text-sm text-muted">
                      {" "}
                      ({Math.round(p.week.low)}–{Math.round(p.week.high)})
                    </span>
                  </td>
                  <td className={`py-2 pr-3 ${p.status === "out" ? "font-semibold text-danger" : ""}`}>{p.runsOutOn ? relative(p.runsOutOn, f.today) : p.perDay > 0 ? "30+ days" : "not selling"}</td>
                  <td className="py-2 pr-3 text-muted">{p.nextDelivery ? when(p.nextDelivery) : "—"}</td>
                  <td className="py-2">
                    <Badge tone={STATUS[p.status].tone}>
                      {STATUS[p.status].label}
                      {p.order.qty > 0 ? ` ${orderText(p)}` : ""}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </Card>
  );
}

function HowItWorks({ f }: { f: Forecast }) {
  const better = f.accuracy.naiveWape > 0 ? Math.round((1 - f.accuracy.wape / f.accuracy.naiveWape) * 100) : 0;
  const busiest = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][f.seasonality.weekday.indexOf(Math.max(...f.seasonality.weekday))];
  return (
    <section className="rounded-2xl border border-line bg-card p-5 text-base text-muted">
      <h2 className="mb-2 text-lg font-bold text-ink">How this is worked out</h2>
      <ul className="list-disc space-y-1 pl-5">
        <li>
          Every number comes from your own records: last 12 weeks of sales, stock, udhaar and bills. A normal day sells about <b className="num">{formatRs(f.salesPerDayPaise)}</b>; {busiest} is the busiest day.
          Festival weeks (Diwali, Dussehra) are not treated as normal days.
        </li>
        <li>Days when a product was (nearly) out of stock are left out, so low sales from an empty shelf don&apos;t hide real demand.</li>
        <li>
          Cash assumes the usual: today&apos;s sales pace, customers paying back at their own speed, regular restocking on each supplier&apos;s terms, and every bill paid on its due date. The safety cushion is{" "}
          {BUFFER_DAYS} days of running costs and pay-on-delivery stock.
        </li>
        {f.accuracy.scored > 0 && (
          <li>
            Checked on the last 2 weeks ({when(f.accuracy.from)} – {when(f.accuracy.to)}): product forecasts were {better}% closer to actual sales than going by &ldquo;same as last week&rdquo;.
          </li>
        )}
      </ul>
    </section>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { CashChart, type CashPoint } from "@/components/CashChart";
import { AlertIcon, CartIcon, ChartIcon, CheckIcon, PhoneIcon, TruckIcon, WalletIcon } from "@/components/ui/icons";
import { Badge, Card, CardHeader, Skeleton, StatCard } from "@/components/ui/kit";
import type { CashEvent } from "@/lib/engine/cashflow";
import { CALLS_COUNTED, isEmpty, type Scenario } from "@/lib/engine/scenario";
import { getSimulation, type Simulation } from "@/lib/engine/simulate";
import { formatRs, parseRupees } from "@/lib/format";

export const metadata: Metadata = { title: "What If · Dukaan CFO" };

const noon = (day: string) => new Date(`${day}T12:00:00+05:30`);
const dayFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" });
const shortFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric" });
const longFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "short" });
const when = (day: string) => dayFmt.format(noon(day));
const rs = (paise: number) => (paise < 0 ? `−${formatRs(-paise)}` : formatRs(paise));

type Params = Awaited<PageProps<"/simulate">["searchParams"]>;
const one = (v: Params[string]) => (Array.isArray(v) ? v[0] : v);
const int = (v: Params[string], max: number) => {
  const n = Number(one(v));
  return Number.isFinite(n) && n > 0 ? Math.min(max, Math.round(n)) : 0;
};

/** The surprise, from the address bar (so every scenario is a link the owner can share or revisit). */
function scenarioFrom(sp: Params): Scenario {
  const s: Scenario = {};
  const sup = one(sp.sup);
  const amt = parseRupees(one(sp.amt));
  if (sup && amt) s.supplier = { name: sup, amountPaise: amt, inDays: Math.min(14, int(sp.in, 14)) };
  const late = int(sp.late, 30);
  if (late) s.late = { days: late, customerId: one(sp.who) || undefined };
  const slow = int(sp.slow, 90);
  if (slow) s.salesDown = slow / 100;
  const take = parseRupees(one(sp.take));
  if (take) s.withdrawalPaise = take;
  return s;
}

function query(sp: Params, change: Record<string, string | null>) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) if (typeof one(v) === "string" && one(v) !== "") q.set(k, one(v)!);
  for (const [k, v] of Object.entries(change)) {
    if (v === null) q.delete(k);
    else q.set(k, v);
  }
  const s = q.toString();
  return s ? `/simulate?${s}` : "/simulate";
}

export default function SimulatePage({ searchParams }: PageProps<"/simulate">) {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <Suspense
        fallback={
          <>
            <Skeleton className="h-16 w-1/2" />
            <Skeleton className="h-40" />
            <Skeleton className="h-96" />
          </>
        }
      >
        <SimulateView searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function SimulateView({ searchParams }: { searchParams: PageProps<"/simulate">["searchParams"] }) {
  await connection();
  const sp = await searchParams;
  const scenario = scenarioFrom(sp);
  const empty = isEmpty(scenario);
  const sim = await getSimulation(parseRupees(one(sp.budget)), scenario, !empty && one(sp.recover) === "1");
  const lateName = scenario.late?.customerId ? sim.customers.find((c) => c.id === scenario.late!.customerId)?.name : null;
  return (
    <>
      <div>
        <h1 className="text-[28px] font-bold leading-tight sm:text-[32px]">What if…?</h1>
        <p className="text-lg text-muted">Test a surprise before it happens, and get a plan to stay safe</p>
      </div>
      <Pick sim={sim} sp={sp} scenario={scenario} />
      {empty ? (
        <p className="rounded-2xl border border-line bg-card p-4 text-lg">
          Abhi ke plan (<b className="num">{formatRs(sim.planned.costPaise)}</b> ka maal) ke saath paisa sabse kam {when(sim.before.lowest.day)} ko <b className="num">{rs(sim.before.lowest.paise)}</b> rahega. Upar se koi
          surprise chuniye.
        </p>
      ) : (
        <>
          <Verdict sim={sim} scenario={scenario} lateName={lateName} />
          <Summary sim={sim} />
          <ChartCard sim={sim} />
          {sim.recovery ? (
            <div className="grid gap-6 lg:grid-cols-2 [&>*]:min-w-0">
              <Calls sim={sim} />
              <Revised sim={sim} />
            </div>
          ) : (
            sim.after.verdict !== "ok" && (
              <Link
                href={query(sp, { recover: "1" })}
                className="flex min-h-16 items-center justify-center gap-3 rounded-2xl bg-brand px-6 text-xl font-bold text-white shadow-lg shadow-emerald-900/20 hover:bg-brand-dark"
              >
                <CheckIcon size={26} /> Recover: make a safe plan
              </Link>
            )
          )}
        </>
      )}
      <HowItWorks sim={sim} />
    </>
  );
}

function Pick({ sim, sp, scenario }: { sim: Simulation; sp: Params; scenario: Scenario }) {
  const sharma = sim.suppliers.find((s) => s.startsWith("Sharma")) ?? sim.suppliers[0];
  const mohan = sim.customers.find((c) => c.name === "Mohan Singh") ?? sim.customers.find((c) => c.late);
  const budget = one(sp.budget);
  const keep: Record<string, string> = budget ? { budget } : {};
  const presets: { label: string; q: Record<string, string> }[] = [
    { label: `${sharma.split(" ")[0]} kal ₹8,000 maang raha hai`, q: { sup: sharma, amt: "8000", in: "1" } },
    ...(mohan ? [{ label: `…aur ${mohan.name} ka payment late`, q: { sup: sharma, amt: "8000", in: "1", late: "14", who: mohan.id } }] : []),
    { label: "Udhaar 7 din late", q: { late: "7" } },
    { label: "Sales 20% kam", q: { slow: "20" } },
    { label: "Ghar ke liye ₹5,000", q: { take: "5000" } },
  ];
  const current = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (k === "budget" || k === "recover" || !one(v) ? [] : [[k, one(v)!]]))).toString();
  const s = scenario;
  return (
    <Card>
      <h2 className="text-lg font-semibold">Pick a surprise</h2>
      <nav aria-label="Surprises" className="mt-2 flex flex-wrap gap-2">
        {presets.map((p) => {
          const active = new URLSearchParams(p.q).toString() === current;
          return (
            <Link
              key={p.label}
              href={`/simulate?${new URLSearchParams({ ...p.q, ...keep })}`}
              aria-current={active ? "page" : undefined}
              className={`flex min-h-12 items-center rounded-full border px-4 text-base font-semibold ${active ? "border-brand bg-brand text-white" : "border-line bg-card hover:border-brand"}`}
            >
              “{p.label}”
            </Link>
          );
        })}
      </nav>
      <details className="mt-3" open={!isEmpty(s) && !presets.some((p) => new URLSearchParams(p.q).toString() === current)}>
        <summary className="flex min-h-12 cursor-pointer items-center text-base font-semibold text-brand-dark">Make your own surprise</summary>
        <form action="/simulate" method="get" className="mt-2 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {budget && <input type="hidden" name="budget" value={budget} />}
          <div className="flex flex-col gap-1">
            <label htmlFor="sup" className="font-semibold">
              Supplier asks for money
            </label>
            <select id="sup" name="sup" defaultValue={s.supplier?.name ?? ""} className="min-h-12 rounded-xl border border-line bg-card px-3 text-base">
              <option value="">Nobody</option>
              {sim.suppliers.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="amt" className="font-semibold">
              How much (₹)
            </label>
            <input id="amt" name="amt" inputMode="numeric" defaultValue={s.supplier ? Math.round(s.supplier.amountPaise / 100) : ""} placeholder="8000" className="num min-h-12 rounded-xl border border-line bg-card px-3 text-base" />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="in" className="font-semibold">
              When
            </label>
            <select id="in" name="in" defaultValue={String(s.supplier?.inDays ?? 1)} className="min-h-12 rounded-xl border border-line bg-card px-3 text-base">
              <option value="0">Today</option>
              <option value="1">Tomorrow</option>
              <option value="2">In 2 days</option>
              <option value="3">In 3 days</option>
              <option value="7">In a week</option>
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="late" className="font-semibold">
              Udhaar comes late by
            </label>
            <select id="late" name="late" defaultValue={String(s.late?.days ?? 0)} className="min-h-12 rounded-xl border border-line bg-card px-3 text-base">
              <option value="0">Not late</option>
              <option value="3">3 days</option>
              <option value="7">7 days</option>
              <option value="14">14 days</option>
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="who" className="font-semibold">
              Whose udhaar
            </label>
            <select id="who" name="who" defaultValue={s.late?.customerId ?? ""} className="min-h-12 rounded-xl border border-line bg-card px-3 text-base">
              <option value="">Everyone</option>
              {sim.customers.slice(0, 15).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({formatRs(c.owedPaise)})
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="slow" className="font-semibold">
              Sales fall by
            </label>
            <select id="slow" name="slow" defaultValue={String(Math.round((s.salesDown ?? 0) * 100))} className="min-h-12 rounded-xl border border-line bg-card px-3 text-base">
              <option value="0">No change</option>
              <option value="10">10%</option>
              <option value="20">20%</option>
              <option value="30">30%</option>
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="take" className="font-semibold">
              Money taken out today (₹)
            </label>
            <input id="take" name="take" inputMode="numeric" defaultValue={s.withdrawalPaise ? Math.round(s.withdrawalPaise / 100) : ""} placeholder="0" className="num min-h-12 rounded-xl border border-line bg-card px-3 text-base" />
          </div>
          <div className="flex items-end sm:col-span-2 lg:col-span-2">
            <button type="submit" className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand px-6 text-lg font-bold text-white hover:bg-brand-dark sm:w-auto">
              <ChartIcon size={22} /> See what happens
            </button>
          </div>
        </form>
      </details>
      <p className="mt-3 text-base text-muted">
        Testing with your purchase plan of <b className="num">{formatRs(sim.planned.costPaise)}</b> ({sim.planned.items} items).{" "}
        <Link href={`/plan${budget ? `?budget=${budget}` : ""}`} className="font-semibold text-brand-dark underline">
          Change plan
        </Link>
      </p>
    </Card>
  );
}

function describe(s: Scenario, lateName: string | null | undefined) {
  const parts: string[] = [];
  if (s.supplier) parts.push(`${s.supplier.name.split(" ")[0]} ko ${s.supplier.inDays === 0 ? "aaj" : s.supplier.inDays === 1 ? "kal" : `${s.supplier.inDays} din mein`} ${formatRs(s.supplier.amountPaise)}`);
  if (s.late) parts.push(`${lateName ?? "sabka"} udhaar ${s.late.days} din late`);
  if (s.salesDown) parts.push(`sales ${Math.round(s.salesDown * 100)}% kam`);
  if (s.withdrawalPaise) parts.push(`ghar ke liye ${formatRs(s.withdrawalPaise)}`);
  return parts.join(", ");
}

function Verdict({ sim, scenario, lateName }: { sim: Simulation; scenario: Scenario; lateName: string | null | undefined }) {
  const a = sim.after;
  const what = describe(scenario, lateName);
  if (sim.recovery) {
    const r = sim.recovery;
    const ok = r.cash.verdict === "ok";
    return (
      <p role="status" className={`rounded-2xl border p-4 text-lg ${ok ? "border-emerald-200 bg-brand-soft" : "border-amber-200 bg-warn-soft"}`}>
        <b>Recover plan:</b>{" "}
        {r.calls.length > 0 && (
          <>
            {r.calls.length <= 2 ? r.calls.map((c) => c.name).join(" aur ") : `${r.calls.length} logon`} se udhaar maangiye (lagbhag <b className="num">{formatRs(r.expectPaise)}</b>),{" "}
          </>
        )}
        {r.basket.costPaise < sim.planned.costPaise ? (
          <>
            maal <b className="num">{formatRs(r.basket.costPaise)}</b> ka lijiye (<span className="num">{formatRs(sim.planned.costPaise)}</span> ki jagah).{" "}
          </>
        ) : (
          <>maal ka plan wahi rakhiye. </>
        )}
        Isse paisa sabse kam {when(r.cash.lowest.day)} ko <b className="num">{rs(r.cash.lowest.paise)}</b> rahega: <b className="num">{formatRs(Math.max(0, r.preservedPaise))}</b> bacha.
        {ok ? " 👍" : " Phir bhi tight hai: sirf zaroori maal lein."}
      </p>
    );
  }
  if (a.verdict === "ok") {
    return (
      <p role="status" className="rounded-2xl border border-emerald-200 bg-brand-soft p-4 text-lg">
        {what}: phir bhi paisa sabse kam {when(a.lowest.day)} ko <b className="num">{rs(a.lowest.paise)}</b> rahega, cushion se upar. Ghabraiye mat. 👍
      </p>
    );
  }
  const gap = sim.bufferPaise - a.lowest.paise;
  return (
    <p role="status" className="rounded-2xl border border-red-200 bg-danger-soft p-4 text-lg">
      {what}: {when(a.crunch?.day ?? a.lowest.day)} ko paisa{" "}
      {a.verdict === "short" ? (
        <>
          <b className="num">{rs(a.lowest.paise)}</b> ho jayega, {a.shortDays} din bills ke liye paisa kam padega.
        </>
      ) : (
        <>
          sirf <b className="num">{rs(a.crunch?.paise ?? a.lowest.paise)}</b> rahega, cushion <b className="num">{formatRs(sim.bufferPaise)}</b> se <b className="num">{formatRs(gap)}</b> kam.
        </>
      )}{" "}
      Recover dabaiye.
    </p>
  );
}

function Summary({ sim }: { sim: Simulation }) {
  const tone = (paise: number) => (paise < 0 ? "red" : paise < sim.bufferPaise ? "amber" : "green");
  const r = sim.recovery;
  return (
    <section aria-label="Summary" className="grid gap-4 sm:grid-cols-3">
      <StatCard icon={<WalletIcon size={30} />} tone={tone(sim.before.lowest.paise)} label="Lowest cash: no surprise" value={rs(sim.before.lowest.paise)} note={when(sim.before.lowest.day)} />
      <StatCard icon={<AlertIcon size={30} />} tone={tone(sim.after.lowest.paise)} label="With the surprise" value={rs(sim.after.lowest.paise)} note={`${when(sim.after.lowest.day)} · cushion ${formatRs(sim.bufferPaise)}`} />
      {r ? (
        <StatCard icon={<CheckIcon size={30} />} tone={tone(r.cash.lowest.paise)} label="After Recover" value={rs(r.cash.lowest.paise)} note={`${formatRs(Math.max(0, r.preservedPaise))} cash preserved`} />
      ) : (
        <StatCard
          icon={<ChartIcon size={30} />}
          tone={sim.after.shortDays > 0 ? "red" : "blue"}
          label="Days short of money"
          value={String(sim.after.shortDays)}
          note={sim.after.shortDays > 0 ? "Bills can't all be paid" : `of the next ${sim.horizonDays} days`}
        />
      )}
    </section>
  );
}

function points(start: number, main: Simulation["after"]["days"], second: Simulation["after"]["days"]): CashPoint[] {
  const ev = (e: CashEvent) => `${e.title} ${formatRs(e.amountPaise)}`;
  return [
    { label: "Now", title: "Right now", expectedPaise: start, lowPaise: start, events: [] },
    ...main.map((d, i) => ({ label: shortFmt.format(noon(d.day)), title: `${longFmt.format(noon(d.day))}, night`, expectedPaise: d.closingPaise, lowPaise: second[i].closingPaise, events: d.events.map(ev) })),
  ];
}

function ChartCard({ sim }: { sim: Simulation }) {
  const r = sim.recovery;
  const labels = r
    ? { main: "After Recover", second: "With the surprise, no action", mainShort: "after recover", secondShort: "no action" }
    : { main: "With the surprise", second: "Without it", mainShort: "with surprise", secondShort: "without" };
  return (
    <Card>
      <CardHeader icon={<WalletIcon size={24} className="text-sky-700" />} title={`Cash each night, next ${sim.horizonDays} days`} />
      <CashChart points={r ? points(sim.cashNowPaise, r.cash.days, sim.after.days) : points(sim.cashNowPaise, sim.after.days, sim.before.days)} bufferPaise={sim.bufferPaise} labels={labels} />
    </Card>
  );
}

function Calls({ sim }: { sim: Simulation }) {
  const r = sim.recovery!;
  return (
    <Card>
      <CardHeader icon={<PhoneIcon size={24} className="text-amber-700" />} title="Call today for udhaar" href="/customers" linkLabel="Khata" />
      {r.calls.length === 0 ? (
        <p className="py-4 text-muted">Udhaar maangne ki zaroorat nahi: maal ka plan chhota karna kaafi hai.</p>
      ) : (
        <>
          <ul className="divide-y divide-line">
            {r.calls.map((c) => (
              <li key={c.id}>
                <Link href={`/customers/${c.id}`} className="flex items-center justify-between gap-3 py-3 hover:bg-page">
                  <span className="min-w-0">
                    <span className="block font-semibold">
                      {c.name} {c.late && <Badge tone="red">Late</Badge>}
                    </span>
                    <span className="block text-base text-muted">Owes {formatRs(c.owedPaise)} · ask for {formatRs(c.askPaise)}</span>
                  </span>
                  <span className="num shrink-0 text-right font-bold text-brand-dark">~{formatRs(c.expectPaise)}</span>
                </Link>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-base text-muted">
            Expected <b className="num">{formatRs(r.expectPaise)}</b> by tomorrow if they pay as usual. To be safe, the plan counts only{" "}
            <b className="num">{formatRs(r.expectPaise * CALLS_COUNTED)}</b> of it.
          </p>
        </>
      )}
    </Card>
  );
}

function Revised({ sim }: { sim: Simulation }) {
  const r = sim.recovery!;
  const same = r.basket.costPaise >= sim.planned.costPaise;
  return (
    <Card>
      <CardHeader icon={<CartIcon size={24} className="text-sky-700" />} title="Revised purchase" href="/plan" linkLabel="Plan" />
      <p className="text-lg">
        {same ? (
          <>
            Keep the plan: <b className="num">{formatRs(r.basket.costPaise)}</b>.
          </>
        ) : (
          <>
            Buy <b className="num">{formatRs(r.basket.costPaise)}</b> instead of <span className="num">{formatRs(sim.planned.costPaise)}</span>
            <span className="text-muted"> · profit {formatRs(r.basket.profitPaise)} instead of {formatRs(sim.planned.profitPaise)}</span>
          </>
        )}
      </p>
      {r.suppliers.length > 0 && (
        <ul className="mt-3 divide-y divide-line">
          {r.suppliers.map((s) => (
            <li key={s.supplier} className="flex items-start justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="flex items-center gap-2 font-semibold">
                  <TruckIcon size={18} className="shrink-0 text-muted" /> {s.supplier}
                </span>
                <span className="block text-base text-muted">
                  {s.lines.length} item{s.lines.length === 1 ? "" : "s"} · {when(s.deliveryOn)} · {s.creditDays > 0 ? `pay by ${when(s.paysOn)}` : "pay on delivery"}
                </span>
              </span>
              <span className="num shrink-0 font-bold">{formatRs(s.costPaise)}</span>
            </li>
          ))}
        </ul>
      )}
      {r.delayed.length > 0 && (
        <div className="mt-3">
          <Badge tone="amber">Buy later</Badge>
          <ul className="mt-1 text-base">
            {r.delayed
              .sort((a, b) => b.costPaise - a.costPaise)
              .slice(0, 6)
              .map((d) => (
                <li key={d.id} className="flex justify-between gap-3 py-1">
                  <span className="min-w-0">{d.name}</span>
                  <span className="num shrink-0 text-muted">{formatRs(d.costPaise)}</span>
                </li>
              ))}
          </ul>
          {r.delayed.length > 6 && <p className="text-sm text-muted">+ {r.delayed.length - 6} smaller items</p>}
        </div>
      )}
    </Card>
  );
}

function HowItWorks({ sim }: { sim: Simulation }) {
  return (
    <section className="rounded-2xl border border-line bg-card p-5 text-base text-muted">
      <h2 className="mb-2 text-lg font-bold text-ink">How this works</h2>
      <ul className="list-disc space-y-1 pl-5">
        <li>We run the same cash forecast twice for {sim.horizonDays} days: as usual, and with the surprise. A supplier asking early moves their open bills to that day; anything beyond them is extra.</li>
        <li>Recover first finds whom to call for udhaar: the most money expected per call, until the gap is covered. Regular payers usually pay when asked; late ones less often. In case some don&apos;t pay, the plan counts only half of it.</li>
        <li>Then it re-plans the purchase: the most profit that still keeps the {formatRs(sim.bufferPaise)} cushion every night. Essentials and fast sellers come first; the rest waits for the next order.</li>
        <li>&quot;Cash preserved&quot; is how much higher the lowest night is after Recover than with the surprise alone.</li>
      </ul>
    </section>
  );
}

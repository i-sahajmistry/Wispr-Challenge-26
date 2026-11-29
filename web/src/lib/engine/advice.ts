import "server-only";
import { cache } from "react";
import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { getLocale } from "@/lib/i18n/server";
import { projectCash, type CashInput, type CashProjection } from "./cashflow";
import { creditLimits, customerParams, loadCreditBook, receivablesOf } from "./credit";
import { briefing as buildActions } from "./decisions";
import { deliveries } from "./demand";
import { cashInputFor, demandFor, loadShop, type Shop } from "./forecast";
import { phi, simulate, type Arrival, type Owed, type Sim, type SimProduct } from "./montecarlo";
import { basketBySupplier, droppedFrom, type Basket } from "./optimizer";
import { planner } from "./plan";
import { applyScenario } from "./scenario";
import { getOfferCheck, getSimulation } from "./simulate";
import { clockNow } from "@/lib/time";

// The shop's decisions as the screens and the voice assistant ask for them: briefing, forecast, buying plan,
// what-ifs, udhaar collections and credit limits. All computed here, in TypeScript, from the books: the engine
// modules (demand, cashflow, optimizer, plan, scenario, credit) do the work and this file shapes the answers
// (rupees, selling units). Risk comes from the Monte Carlo (montecarlo.ts): chance cash runs out, cash at risk, a survival score.

/** Fewer trading days than this and a forecast would be a guess dressed as advice. */
const MIN_TRADING_DAYS = 7;

/** A shop that just opened: say so instead of showing numbers built on nothing. */
export class NotEnoughHistory extends Error {
  constructor(days: number) {
    super(`Not enough sales yet: ${days} of ${MIN_TRADING_DAYS} trading days recorded. Keep recording bills and forecasts, buying plans and the briefing switch on by themselves.`);
  }
}

async function requireHistory() {
  const db = await getDb();
  const { rows } = (await db.execute(sql`select count(distinct (created_at at time zone 'Asia/Kolkata')::date) as d from sales`)) as unknown as { rows: { d: string }[] };
  const days = Number(rows[0]?.d ?? 0);
  if (days < MIN_TRADING_DAYS) throw new NotEnoughHistory(days);
}

// ---- Response types (rupees; the pages format them) ---------------------------------------------

export type Line = { sku: number; id: string; name: string; qty: number; cost: number; cover_days: number; p_stockout: number; pack: number; unit: string };
export type Action = { priority: "high" | "medium" | "opportunity"; kind: string; impact: number; title: string; detail: string };
export type Score = { score: number; p_cashout: number; p_stockout_top5: number; safe_withdrawal: number; cash_at_risk: number };
export type Metrics = { profit: number; p_cashout: number; cash_at_risk: number; p10_cash: number; dead_stock: number; lost_sales: number; p_stockout: number; inventory: number };

export type Briefing = {
  score: Score;
  actions: Action[];
  basket: Line[];
  receivables: { total: number; overdue: number; top: { customer: string; amount: number; age: number; usual: number; overdue: boolean; pd: number }[] };
};
export type Forecast = {
  cash: { now: number; p10: number[]; p50: number[]; p90: number[]; p_short: number[]; dates: string[]; crunch_day: number | null };
  stock: { id: string; name: string; on_hand: number; demand_7d: number; p10_7d: number; p90_7d: number; days_left: number; stockout_on: string | null; buy: number }[];
  score: Score;
};
export type Plan = {
  budget: number; default_budget: number; spend: number; expected_profit: number; cash_after: number; pay_now: number; on_credit: number; items: Line[];
  /** The budget would buy more, but that would leave cash short for bills. */
  cash_limited: boolean;
  dropped: { id: string; name: string; ideal_qty: number; got_qty: number; cost: number; reason: string }[];
  ideal: { spend: number; expected_profit: number }; metrics: Metrics; cash_path: { p10: number[]; p50: number[]; p90: number[] };
};
export type WhatIf = {
  verdict: "go" | "no-go" | "ok" | "at-risk"; before: Metrics; after: Metrics; notes: string[]; recommend?: string;
  alternative: {
    label: string; items: Line[]; metrics: Metrics; liquidity_preserved?: number;
    /** The recovery steps, for replies in the owner's language. */
    steps?: { calls: string[]; collect: number; supplier: string; split: { now: number; rest: number; on: string } | null; defer: string[] };
  } | null;
};
export type Collections = {
  total: number; overdue: number;
  customers: { id: string; customer: string; amount: number; age: number; usual: number; overdue: boolean; pd: number; expected: number }[];
};
export type Credit = { customers: { id: string; customer: string; p_default: number; expected_profit_per_rupee: number; limit: number }[] };

export type Scenario =
  | { type: "scheme"; sup: number; spend: number; disc: number }
  | { type: "supplier_demand"; amount: number; day: number; delay_days: number; /** Only this customer pays late (else everyone). */ customer?: string; /** Who is asking, for the advice text. */ supplier?: string }
  | { type: "withdraw"; amount: number }
  | { type: "clear"; sku: string; discount: number };

// ---- helpers ------------------------------------------------------------------------------------

const rupees = (paise: number) => paise / 100;
const r2 = (x: number) => Math.round(x * 100) / 100;
const dayOffset = (from: string, to: string) => Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000));

/** One look at the shop: the books, the 30-day demand, the best basket the cash allows, and the simulated cash with it. */
async function look(now = clockNow()) {
  await requireHistory();
  const [shop, book] = await Promise.all([loadShop(now), loadCreditBook(now)]);
  const p = planner(shop);
  const forecasts = p.demand.products;
  const byId = new Map(shop.history.map((h) => [h.id, h]));

  // What the Monte Carlo needs: each product's daily demand and dispersion, and how every customer pays.
  const products: SimProduct[] = forecasts.map((f) => {
    const h = byId.get(f.id)!;
    return { id: f.id, mu: f.daily, variance: f.sigma ** 2, stock: Math.max(0, f.stock), costPaise: f.costPaise, pricePaise: f.pricePaise, leadDays: deliveries(shop.today, h.supplier?.visitDays)[0], creditDays: h.supplier?.creditDays ?? 0 };
  });
  const credit = customerParams(book);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const newCredit = { mu: credit.byCustomer.length ? avg(credit.byCustomer.map((c) => c.mu)) : Math.log(12), sd: credit.sd, pd: credit.byCustomer.length ? avg(credit.byCustomer.map((c) => c.pd)) : 0.02 };
  const owedFor = (input: CashInput): Owed[] => {
    const hold = new Map(input.customers.map((c) => [c.name, c.holdDays ?? 0]));
    return book.customers.flatMap((c, i) => c.open.map((o) => ({ amountPaise: o.amount, age: Math.max(1, dayOffset(o.issued, book.today)), mu: credit.byCustomer[i].mu, sd: credit.sd, pd: credit.byCustomer[i].pd, delay: hold.get(c.name) ?? 0 })));
  };
  const arrivalsOf = (b: Basket): Arrival[] => b.lines.map((l) => ({ id: l.id, day: dayOffset(shop.today, l.deliveryOn), qty: l.qty }));
  const baseSales = shop.salesPerDayPaise;
  /** Plays `input` (a cash input, maybe with a what-if applied) with `arrivals` bought, many times over. */
  const run = (input: CashInput, arrivals: Arrival[], o: { paths?: number; extra?: Arrival[] } = {}) =>
    simulate(input, products, [...arrivals, ...(o.extra ?? [])], owedFor(input), { paths: o.paths, newCredit: { ...newCredit, delay: Math.max(0, ...input.customers.map((c) => c.holdDays ?? 0)) }, demandScale: baseSales > 0 ? input.salesPerDayPaise / baseSales : 1 });

  const cashWith = (b: Basket): CashProjection => projectCash(p.inputWith(b));
  const safe = p.safeBudget(cashWith);
  const { basket } = p.fit(safe, cashWith, safe);
  const baseInput = cashInputFor(shop, p.demand, 30, basketBySupplier(basket));
  const sim = run(baseInput, arrivalsOf(basket));
  const cash30 = projectCash(baseInput);

  const lines = (b: Basket) => b.lines.map((l) => {
    const f = forecasts.find((x) => x.id === l.id)!;
    return lineOf(l, byId.get(l.id), f.perDay, f.sigma, f.stock, forecasts.indexOf(f));
  });
  const metrics = (s: Sim): Metrics => ({
    profit: rupees(s.profitPaise),
    p_cashout: s.pCashout,
    cash_at_risk: rupees(s.cashAtRiskPaise),
    p10_cash: rupees(s.worstPaise),
    dead_stock: rupees(forecasts.reduce((t, f) => t + (f.excess?.lockedPaise ?? 0), 0)),
    lost_sales: rupees(s.lostProfitPaise),
    p_stockout: s.pStockoutTop5,
    inventory: rupees(shop.history.reduce((t, h) => t + Math.max(0, h.stock) * h.costPaise, 0)),
  });

  // The most that can leave the till today with the chance of running dry staying under 5%, in ₹500 steps.
  const ids = shop.customers.map((c) => c.id);
  const drawOk = (steps: number) => run(applyScenario(baseInput, { withdrawalPaise: steps * 50_000 }, ids), arrivalsOf(basket), { paths: 150 }).pCashout <= 0.05;
  let lo = 0, hi = Math.floor(Math.max(0, cash30.startPaise) / 50_000);
  if (sim.pCashout <= 0.05) while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (drawOk(mid)) lo = mid; else hi = mid - 1; }
  const m = metrics(sim);
  const score: Score = {
    score: Math.round(100 * (1 - Math.min(1, m.p_cashout + 0.3 * m.p_stockout))),
    p_cashout: r2(m.p_cashout),
    p_stockout_top5: r2(m.p_stockout),
    safe_withdrawal: lo * 500,
    cash_at_risk: Math.round(m.cash_at_risk),
  };
  return { now, shop, p, safe, basket, baseInput, cash30, sim, forecasts, products, lines, metrics, run, arrivalsOf, score };
}

const lineOf = (l: Basket["lines"][number], f: Shop["history"][number] | undefined, perDay: number, sigma: number, stock: number, sku: number): Line => {
  const cover = perDay > 0 ? (stock + l.qty) / perDay : 99;
  const z = sigma > 0 ? (stock + l.qty - 7 * perDay) / (sigma * Math.sqrt(7)) : 9;
  return { sku, id: l.id, name: l.name, qty: l.qty, cost: rupees(l.costPaise), cover_days: r2(cover), p_stockout: r2(1 - phi(z)), pack: l.packSize, unit: f?.unit ?? l.unit };
};

/** Suppliers in alphabetical order, as the what-if screens number them. */
export async function getSupplierOptions() {
  const db = await getDb();
  const { rows } = (await db.execute(sql`select id, name from suppliers order by name`)) as unknown as { rows: { id: string; name: string }[] };
  return rows.map((s, i) => ({ index: i, id: s.id, name: s.name }));
}

const band = (s: Sim) => ({ p10: s.days.map((d) => Math.round(rupees(d.p10))), p50: s.days.map((d) => Math.round(rupees(d.p50))), p90: s.days.map((d) => Math.round(rupees(d.p90))) });

const PRIORITY: Record<string, Action["priority"]> = { crunch: "high", pay: "high", collect: "medium", restock: "medium", overstock: "opportunity", expiry: "opportunity" };

/** One engine run per request, shared by the briefing and the survival score in the menu. */
const lookNow = cache(() => look());

/** The survival score alone (the menu shows it on every screen). */
export async function getScore(): Promise<Score> {
  return (await lookNow()).score;
}

export async function getBriefing(language?: "en" | "hi"): Promise<Briefing> {
  const lang = language ?? (await getLocale());
  const x = await lookNow();
  const demand15 = demandFor(x.shop, 15);
  const cash15 = projectCash(cashInputFor(x.shop, demand15, 15));
  const actions = buildActions({ today: x.shop.today, demand: demand15, cash: cash15, customers: x.shop.customers, bills: x.shop.payables.bills.map((b) => ({ supplier: b.supplier, dueOn: b.dueOn, owedPaise: b.owedPaise })) });
  const owed = receivablesOf(await loadCreditBook(x.now));
  return {
    score: x.score,
    actions: actions.map((a) => ({ priority: a.kind === "collect" && x.score.p_cashout > 0.1 ? "high" : PRIORITY[a.kind], kind: a.kind, impact: Math.round(rupees(a.amountPaise)), title: lang === "hi" ? a.hi : a.title, detail: a.why })),
    basket: x.lines(x.basket),
    receivables: {
      total: Math.round(rupees(owed.reduce((s, o) => s + o.amountPaise, 0))),
      overdue: Math.round(rupees(owed.filter((o) => o.overdue).reduce((s, o) => s + o.amountPaise, 0))),
      top: owed.slice(0, 5).map((o) => ({ customer: o.name, amount: rupees(o.amountPaise), age: o.age, usual: o.usual, overdue: o.overdue, pd: r2(o.pd) })),
    },
  };
}

export async function getForecast(): Promise<Forecast> {
  const x = await look();
  return {
    cash: {
      now: Math.round(rupees(x.cash30.startPaise)),
      ...band(x.sim),
      p_short: x.sim.days.map((d) => r2(d.pShort)),
      dates: x.sim.days.map((d) => d.day),
      crunch_day: x.cash30.crunch ? x.sim.days.findIndex((d) => d.day === x.cash30.crunch!.day) : null,
    },
    stock: x.forecasts
      .map((f) => ({ id: f.id, name: f.name, on_hand: f.stock, demand_7d: f.week.expected, p10_7d: f.week.low, p90_7d: f.week.high, days_left: f.coverDays ?? 999, stockout_on: f.runsOutOn, buy: f.order.qty }))
      .sort((a, b) => a.days_left - b.days_left),
    score: x.score,
  };
}

/** Everyone whose name is what was said, or starts with it ("Mohan" → Mohan Singh and Mohan Lal Sharma). */
function matching<T extends { name: string }>(list: T[], said: string): T[] {
  const s = said.trim().toLowerCase();
  if (!s) return [];
  const exact = list.filter((c) => c.name.toLowerCase() === s);
  return exact.length ? exact : list.filter((c) => c.name.toLowerCase().startsWith(s) || c.name.toLowerCase().split(/\s+/).includes(s));
}
const onlyMatch = <T extends { name: string }>(list: T[], said: string) => { const m = matching(list, said); return m.length === 1 ? m[0] : undefined; };

/** The shop's supplier called `said` ("Sharma" → "Sharma Traders"). */
function supplierName(shop: Shop, said?: string) {
  if (!said) return null;
  const names = [...new Set(shop.history.filter((h) => h.supplier).map((h) => h.supplier!.name))].map((name) => ({ name }));
  return onlyMatch(names, said)?.name ?? null;
}

const dayText = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

export async function getPlan(budget?: number): Promise<Plan> {
  const x = await look();
  const cashWith = (b: Basket) => projectCash(x.p.inputWith(b));
  const ask = budget === undefined ? x.safe : Math.round(budget * 100);
  const fit = x.p.fit(ask, cashWith, x.safe);
  const groups = x.p.bySupplier(fit.basket);
  const payNow = groups.filter((g) => g.creditDays === 0).reduce((s, g) => s + g.costPaise, 0);
  const sim = x.run(cashInputFor(x.shop, x.p.demand, 30, basketBySupplier(fit.basket)), x.arrivalsOf(fit.basket));
  return {
    budget: rupees(ask),
    default_budget: rupees(x.safe),
    spend: rupees(fit.basket.costPaise),
    expected_profit: rupees(fit.basket.profitPaise),
    cash_after: rupees(x.shop.balances.cash + x.shop.balances.bank - payNow),
    pay_now: rupees(payNow),
    on_credit: rupees(fit.basket.costPaise - payNow),
    items: x.lines(fit.basket),
    cash_limited: fit.basket.costPaise < fit.asked.costPaise,
    dropped: droppedFrom(fit.basket, x.p.ideal, x.p.options, fit.asked).map((d) => ({ id: d.id, name: d.name, ideal_qty: x.p.ideal.lines.find((l) => l.id === d.id)?.qty ?? 0, got_qty: fit.basket.lines.find((l) => l.id === d.id)?.qty ?? 0, cost: rupees(d.costPaise), reason: d.reason })),
    ideal: { spend: rupees(x.p.ideal.costPaise), expected_profit: rupees(x.p.ideal.profitPaise) },
    metrics: x.metrics(sim),
    cash_path: band(sim),
  };
}

export async function runWhatIf(action: Scenario): Promise<WhatIf> {
  const x = await look();
  const base = x.metrics(x.sim);
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const inrText = (v: number) => `₹${Math.round(v).toLocaleString("en-IN")}`;

  if (action.type === "scheme") {
    const sup = (await getSupplierOptions())[action.sup];
    const o = await getOfferCheck(sup?.name ?? null, Math.round((action.spend * 100) / (1 - action.disc)), Math.round(action.disc * 100));
    // The offer replaces that supplier's usual order: its goods arrive tomorrow, in proportion to what would sell in a month.
    const mine = x.forecasts.filter((f) => f.supplierId && (!o.runs.supplierId || f.supplierId === o.runs.supplierId));
    const need = new Map(mine.map((f) => [f.id, Math.max(0, f.daily.reduce((a, b) => a + b, 0) - Math.max(0, f.stock))]));
    const needPaise = mine.reduce((t, f) => t + need.get(f.id)! * f.costPaise, 0);
    const offerRun = (input: CashInput, list: number) => {
      const share = needPaise > 0 ? Math.min(1, o.runs.usefulOf(list) / needPaise) : 0;
      const rest = x.arrivalsOf(x.basket).filter((a) => !mine.some((f) => f.id === a.id));
      return x.run(input, rest, { extra: mine.map((f) => ({ id: f.id, day: 1, qty: Math.round(need.get(f.id)! * share) })) });
    };
    const full = x.metrics(offerRun(o.runs.full, Math.round((action.spend * 100) / (1 - action.disc))));
    // Worth it on the numbers AND safe for cash: the simulation must not add more than 5 points of cash-out risk.
    const verdict = o.verdict === "take" && full.p_cashout <= base.p_cashout + 0.05 ? "go" : "no-go";
    const alt = o.part.listPaise >= 100_000
      ? { label: `Negotiate: take ${inrText(rupees(o.part.listPaise))} of the offer at the same ${Math.round(action.disc * 100)}% off`, items: [] as Line[], metrics: { ...x.metrics(offerRun(o.runs.part, o.part.listPaise)) } }
      : null;
    const after = { ...full, profit: base.profit + rupees(o.full.gainPaise) };
    if (alt) alt.metrics = { ...alt.metrics, profit: base.profit + rupees(o.part.gainPaise) };
    return {
      verdict, before: base, after, alternative: alt, recommend: verdict === "no-go" ? alt?.label : undefined,
      notes: [
        `${inrText(rupees(o.full.extraPaise))} of this basket is more than a month's sales: expected to sit unsold (holding cost ${inrText(rupees(o.full.holdingPaise))}).`,
        `Saves ${inrText(rupees(o.full.savedPaise))}; cash-out risk goes ${pct(base.p_cashout)} -> ${pct(after.p_cashout)}; worst-case gap ${inrText(after.cash_at_risk)}.`,
      ],
    };
  }

  if (action.type === "clear") {
    const f = x.forecasts.find((p) => p.id === action.sku || p.name.toLowerCase() === action.sku.toLowerCase());
    if (!f) throw new Error("Product not found.");
    // A markdown lifts demand with price elasticity 0.5; sales are capped by what is on the shelf. Re-simulate with that product re-priced.
    const lift = (1 - action.discount) ** -0.5;
    const sim = simulate(x.baseInput, x.products.map((p) => (p.id === f.id ? { ...p, mu: p.mu.map((m) => m * lift), variance: p.variance * lift ** 2, pricePaise: p.pricePaise * (1 - action.discount) } : p)), x.arrivalsOf(x.basket), [], { newCredit: { mu: Math.log(12), sd: 0.5, pd: 0.02 } });
    const baseline = simulate(x.baseInput, x.products, x.arrivalsOf(x.basket), [], { newCredit: { mu: Math.log(12), sd: 0.5, pd: 0.02 } });
    const units = (mu: number) => Math.min(Math.max(0, f.stock), mu * 30);
    const freed = rupees((units(f.perDay * lift) * f.pricePaise * (1 - action.discount)) - units(f.perDay) * f.pricePaise);
    const after = { ...x.metrics(sim), dead_stock: Math.max(0, base.dead_stock - rupees(Math.max(0, units(f.perDay * lift) - units(f.perDay)) * f.costPaise)) };
    return {
      verdict: sim.profitPaise >= baseline.profitPaise || f.excess ? "go" : "no-go",
      before: base, after: { ...after, profit: base.profit + rupees(sim.profitPaise - baseline.profitPaise) },
      notes: [`${Math.round(action.discount * 100)}% off ${f.name}: about ${Math.round(units(f.perDay * lift))} units in a month instead of ${Math.round(units(f.perDay))}, ${freed >= 0 ? "bringing in" : "costing"} ${inrText(Math.abs(freed))} ${freed >= 0 ? "more cash" : "of cash"}.`],
      alternative: null,
    };
  }

  // "Mohan ka payment late hoga": only Mohan pays late, and he is not on the list of people to call.
  // A first name two customers share ("Mohan"): both are treated as late, and neither is called.
  const late = action.type === "supplier_demand" && action.customer ? matching(x.shop.customers, action.customer) : [];
  const scenario = action.type === "withdraw" ? { withdrawalPaise: Math.round(action.amount * 100) } : { supplier: { name: "Supplier", amountPaise: Math.round(action.amount * 100), inDays: action.day }, late: { days: action.delay_days, customerIds: late.map((c) => c.id) } };
  const asker = action.type === "supplier_demand" ? (supplierName(x.shop, action.supplier) ?? "the supplier") : "the supplier";
  const sim = await getSimulation(null, scenario, action.type === "supplier_demand");
  const arrivals = x.arrivalsOf(sim.runs.planned);
  const before = x.metrics(x.run(sim.runs.beforeInput, arrivals)), after = x.metrics(x.run(sim.runs.afterInput, arrivals));
  const notes = action.type === "supplier_demand"
    ? [`${inrText(action.amount)} due in ${action.day} day(s); ${late.length ? `${late.map((c) => c.name).join(" or ")} pays` : "collections slip by"} ${action.delay_days} days${late.length ? " late" : ""}.`, `Cash-out risk goes ${pct(before.p_cashout)} -> ${pct(after.p_cashout)}; worst-case gap ${inrText(after.cash_at_risk)}.`]
    : [`Taking out ${inrText(action.amount)}: cash-out risk goes ${pct(before.p_cashout)} -> ${pct(after.p_cashout)}.`];
  const rec = sim.recovery;
  const alt = rec && sim.runs.recoveryInput && sim.runs.recoveryBasket
    ? { label: `Recovery plan: ${[
        rec.calls.length ? `call ${rec.calls.slice(0, 3).map((c) => c.name).join(", ")} for ${inrText(rupees(rec.expectPaise))}` : "",
        rec.split ? (rec.split.nowPaise > 0 ? `pay ${asker} ${inrText(rupees(rec.split.nowPaise))} now and ${inrText(rupees(rec.split.restPaise))} on ${dayText(rec.split.restOn)}` : `ask ${asker} to wait until ${dayText(rec.split.restOn)}`) : "",
        rec.delayed.length ? `defer ${rec.delayed.slice(0, 4).map((d) => d.name).join(", ")}` : "keep buying as planned",
      ].filter(Boolean).join("; ")}`, items: [] as Line[], metrics: x.metrics(x.run(sim.runs.recoveryInput, x.arrivalsOf(sim.runs.recoveryBasket))), liquidity_preserved: Math.round(rupees(rec.preservedPaise)),
        steps: { calls: rec.calls.slice(0, 3).map((c) => c.name), collect: Math.round(rupees(rec.expectPaise)), supplier: asker, split: rec.split ? { now: Math.round(rupees(rec.split.nowPaise)), rest: Math.round(rupees(rec.split.restPaise)), on: rec.split.restOn } : null, defer: rec.delayed.slice(0, 4).map((d) => d.name) } }
    : null;
  const verdict = action.type === "supplier_demand" ? (after.p_cashout > 0.1 ? "at-risk" : "ok") : after.p_cashout > before.p_cashout + 0.05 ? "no-go" : "go";
  return { verdict, before, after, notes, alternative: alt, recommend: alt && (verdict === "no-go" || verdict === "at-risk") ? alt.label : undefined };
}

export async function getCollections(): Promise<Collections> {
  await requireHistory();
  const owed = receivablesOf(await loadCreditBook());
  return {
    total: Math.round(rupees(owed.reduce((s, o) => s + o.amountPaise, 0))),
    overdue: Math.round(rupees(owed.filter((o) => o.overdue).reduce((s, o) => s + o.amountPaise, 0))),
    customers: owed
      .map((o) => ({ id: o.id, customer: o.name, amount: rupees(o.amountPaise), age: o.age, usual: o.usual, overdue: o.overdue, pd: r2(o.pd), expected: Math.round(rupees(o.expectedPaise)) }))
      .sort((a, b) => Number(b.overdue) - Number(a.overdue) || b.expected - a.expected),
  };
}

export async function getCredit(): Promise<Credit> {
  await requireHistory();
  return { customers: creditLimits(await loadCreditBook()).map((c) => ({ id: c.id, customer: c.name, p_default: r2(c.pd), expected_profit_per_rupee: Math.round(c.perRupee * 10_000) / 10_000, limit: rupees(c.limitPaise) })) };
}

/** Run an engine call and keep "not enough history yet" as data, so a page can show a waiting card. Any other failure (database, bug) is thrown. */
export async function attempt<T>(p: Promise<T>): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try { return { ok: true, data: await p }; } catch (e) {
    if (e instanceof NotEnoughHistory) return { ok: false, error: e.message };
    throw e;
  }
}

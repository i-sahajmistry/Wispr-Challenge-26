import "server-only";
import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { getLocale } from "@/lib/i18n/server";
import { buildSnapshot } from "./snapshot";

// Client for the Python decision engine (engine/ + api.py `/v1/*`). The web app owns the data; the
// engine is stateless: every call sends a fresh snapshot of the books and gets decisions back.

const ENGINE_URL = (process.env.ENGINE_URL?.trim() || "http://127.0.0.1:8000").replace(/\/+$/, "");
const TIMEOUT_MS = Number(process.env.ENGINE_TIMEOUT_MS) || 30_000;

/** Thrown when the engine can't be reached, so pages can say "start the engine" instead of crashing. */
export class EngineDown extends Error {
  constructor(detail: string) {
    super(`The decision engine is not reachable at ${ENGINE_URL} (${detail}). Start it with: uvicorn api:app --port 8000`);
  }
}

/** Fewer trading days than this and a forecast would be a guess dressed as advice. */
const MIN_TRADING_DAYS = 7;

/** A shop that just opened: say so instead of showing numbers built on nothing. */
export class NotEnoughHistory extends Error {
  constructor(days: number) {
    super(`Not enough sales yet: ${days} of ${MIN_TRADING_DAYS} trading days recorded. Keep recording bills and forecasts, buying plans and the briefing switch on by themselves.`);
  }
}

async function call<T>(path: string, extra: Record<string, unknown> = {}): Promise<T> {
  const db = await getDb();
  const { rows } = (await db.execute(sql`select count(distinct (created_at at time zone 'Asia/Kolkata')::date) as d from sales`)) as unknown as { rows: { d: string }[] };
  if (Number(rows[0]?.d ?? 0) < MIN_TRADING_DAYS) throw new NotEnoughHistory(Number(rows[0]?.d ?? 0));
  const [snapshot, lang] = await Promise.all([buildSnapshot(), getLocale()]);
  let res: Response;
  try {
    res = await fetch(`${ENGINE_URL}/v1/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ snapshot, lang, ...extra }),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw new EngineDown(e instanceof Error ? e.message : "network error");
  }
  if (!res.ok) throw new Error(`Engine error ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as T;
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
  dropped: { id: string; name: string; ideal_qty: number; got_qty: number; cost: number; reason: string }[];
  ideal: { spend: number; expected_profit: number }; metrics: Metrics; cash_path: { p10: number[]; p50: number[]; p90: number[] };
};
export type WhatIf = {
  verdict: "go" | "no-go" | "ok" | "at-risk"; before: Metrics; after: Metrics; notes: string[]; recommend?: string;
  alternative: { label: string; items: Line[]; metrics: Metrics; liquidity_preserved?: number } | null;
};
export type Collections = {
  total: number; overdue: number;
  customers: { id: string; customer: string; amount: number; age: number; usual: number; overdue: boolean; pd: number; expected: number }[];
};
export type Credit = { customers: { id: string; customer: string; p_default: number; expected_profit_per_rupee: number; limit: number }[] };

export type Scenario =
  | { type: "scheme"; sup: number; spend: number; disc: number }
  | { type: "supplier_demand"; amount: number; day: number; delay_days: number }
  | { type: "withdraw"; amount: number }
  | { type: "clear"; sku: string; discount: number };

export const getBriefing = () => call<Briefing>("briefing");
export const getForecast = () => call<Forecast>("forecast");
export const getPlan = (budget?: number) => call<Plan>("plan", budget === undefined ? {} : { budget });
export const runWhatIf = (action: Scenario) => call<WhatIf>("whatif", { action });
export const getCollections = () => call<Collections>("collections");
export const getCredit = () => call<Credit>("credit");

/** Run an engine call and keep "engine unreachable" as data, so a page can show an offline card. Any other failure (database, bug) is thrown, not mislabelled. */
export async function attempt<T>(p: Promise<T>): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try { return { ok: true, data: await p }; } catch (e) {
    if (e instanceof EngineDown || e instanceof NotEnoughHistory) return { ok: false, error: e.message };
    throw e;
  }
}

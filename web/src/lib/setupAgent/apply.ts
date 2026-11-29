import "server-only";
import { z } from "zod";
import type { Starter } from "@/app/setup/Wizard";
import { nextDueDate } from "@/lib/services/onboarding";
import { COST_KINDS, UNITS, norm, type Draft, type DraftCost, type DraftProduct } from "./draft";

const num = z.number().finite().min(0).max(100_000_000);
const str = z.string().trim().max(120);

/** What the LLM may change, as one tool call. Everything optional: only what was said. */
export const OpsSchema = z.object({
  reply: z.string().trim().min(1).max(600),
  shop: z.object({ name: str.optional(), city: str.optional(), phone: str.optional() }).optional(),
  cash: z.object({ drawer: num.optional(), bank: num.optional() }).optional(),
  upsert_products: z.array(z.object({ name: str.min(1), buy: num.optional(), qty: num.optional(), unit: z.enum(UNITS).optional(), category: str.optional(), supplier: str.optional() })).max(60).optional(),
  remove_products: z.array(str).max(60).optional(),
  /** The owner accepts the suggested buying prices for these products ("*" = all). */
  use_standard_prices: z.array(str).max(60).optional(),
  upsert_suppliers: z.array(z.object({ name: str.min(1), phone: str.optional(), credit_days: num.max(365).optional() })).max(20).optional(),
  remove_suppliers: z.array(str).max(20).optional(),
  upsert_costs: z.array(z.object({ kind: z.enum(COST_KINDS), title: str.optional(), amount: num.optional(), day_of_month: z.number().int().min(1).max(31).optional() })).max(10).optional(),
  remove_costs: z.array(str).max(10).optional(),
  clear_all: z.boolean().optional(),
  finish: z.enum(["none", "ask", "confirm", "cancel"]).optional(),
  reply_language: z.enum(["en", "hi"]).optional(),
});
export type Ops = z.infer<typeof OpsSchema>;

const COST_TITLE: Record<DraftCost["kind"], string> = { rent: "Shop rent", salary: "Helper salary", electricity: "Electricity bill", other: "Other cost" };

/** The catalogue entry a spoken product name refers to: exact name/alias first, then a contained name. */
export function findStarter(name: string, starters: Starter[]): Starter | undefined {
  const n = norm(name);
  if (!n) return undefined;
  const exact = starters.find((s) => norm(s.name) === n || s.aliases.some((a) => norm(a) === n));
  if (exact) return exact;
  const loose = starters.filter((s) => norm(s.name).includes(n) || (n.length >= 4 && n.includes(norm(s.name))));
  return loose.length === 1 ? loose[0] : undefined;
}

const sameName = (a: string, b: string) => norm(a) === norm(b);
const titleCase = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());

/** Applies one turn's changes to the draft. Pure, deterministic, and never throws on odd input. */
export function applyOps(draft: Draft, ops: Ops, starters: Starter[]): Draft {
  const d: Draft = ops.clear_all
    ? { shop: { name: "", city: "", phone: "" }, cash: { drawer: null, bank: null }, products: [], suppliers: [], costs: [] }
    : structuredClone(draft);

  if (ops.shop) {
    if (ops.shop.name) d.shop.name = ops.shop.name;
    if (ops.shop.city) d.shop.city = ops.shop.city;
    if (ops.shop.phone) {
      const digits = ops.shop.phone.replace(/\D/g, "");
      if (digits.length >= 10) d.shop.phone = digits.slice(-10);
    }
  }
  if (ops.cash) {
    if (ops.cash.drawer !== undefined) d.cash.drawer = ops.cash.drawer;
    if (ops.cash.bank !== undefined) d.cash.bank = ops.cash.bank;
  }

  for (const p of ops.upsert_products ?? []) {
    const starter = findStarter(p.name, starters);
    const name = starter?.name ?? titleCase(p.name);
    const at = d.products.findIndex((x) => sameName(x.name, name));
    const base: DraftProduct = at >= 0
      ? d.products[at]
      : starter
        ? { name, category: starter.category, unit: starter.unit, buy: starter.buy, sell: 0, qty: Math.max(starter.min * 2, 0) }
        : { name, category: "General", unit: "packet", buy: 0, sell: 0, qty: 0 };
    const next: DraftProduct = {
      ...base,
      ...(p.buy !== undefined && { buy: p.buy, buySet: true }),
      ...(p.qty !== undefined && { qty: p.qty, stocked: true }),
      ...(p.unit && !starter && { unit: p.unit }),
      ...(p.category && !starter && { category: titleCase(p.category) }),
      ...(p.supplier && { supplier: p.supplier }),
    };
    if (at >= 0) d.products[at] = next;
    else d.products.push(next);
  }
  for (const r of ops.use_standard_prices ?? []) {
    const all = r.trim() === "*";
    const starter = all ? undefined : findStarter(r, starters);
    d.products = d.products.map((x) => (all || norm(x.name) === norm(r) || (starter && sameName(x.name, starter.name)) ? (x.buy > 0 ? { ...x, buySet: true } : x) : x));
  }
  for (const r of ops.remove_products ?? []) {
    const n = norm(r);
    const starter = findStarter(r, starters);
    d.products = d.products.filter((x) => !(norm(x.name) === n || (starter && sameName(x.name, starter.name)) || (n.length >= 4 && norm(x.name).includes(n))));
  }

  for (const s of ops.upsert_suppliers ?? []) {
    const at = d.suppliers.findIndex((x) => sameName(x.name, s.name));
    const next = { ...(at >= 0 ? d.suppliers[at] : { name: titleCase(s.name), creditDays: 0 }), ...(s.phone && { phone: s.phone.replace(/\D/g, "").slice(-10) }), ...(s.credit_days !== undefined && { creditDays: Math.round(s.credit_days) }) };
    if (at >= 0) d.suppliers[at] = next;
    else d.suppliers.push(next);
  }
  for (const r of ops.remove_suppliers ?? []) {
    const gone = (n: string) => sameName(n, r) || (norm(r).length >= 4 && norm(n).includes(norm(r)));
    d.suppliers = d.suppliers.filter((x) => !gone(x.name));
    d.products = d.products.map((x) => (x.supplier && gone(x.supplier) ? { ...x, supplier: undefined } : x));
  }

  for (const c of ops.upsert_costs ?? []) {
    const title = c.title?.trim() || COST_TITLE[c.kind];
    const at = d.costs.findIndex((x) => (c.kind !== "other" ? x.kind === c.kind : sameName(x.title, title)));
    const base: DraftCost = at >= 0 ? d.costs[at] : { kind: c.kind, title, amount: 0 };
    const next: DraftCost = { ...base, ...(c.title && { title }), ...(c.amount !== undefined && { amount: c.amount }), ...(c.day_of_month && { dueOn: nextDueDate(c.day_of_month) }) };
    if (at >= 0) d.costs[at] = next;
    else d.costs.push(next);
  }
  for (const r of ops.remove_costs ?? []) d.costs = d.costs.filter((x) => !(x.kind === r || sameName(x.title, r)));

  return d;
}

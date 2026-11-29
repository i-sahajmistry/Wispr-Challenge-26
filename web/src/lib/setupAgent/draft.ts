// The shop being set up by voice: staged in the browser and sent with every turn, written to the
// database only after the owner confirms. Pure types and helpers, safe for client and server.

export const UNITS = ["kg", "litre", "packet", "piece", "bottle", "dozen"] as const;
export type Unit = (typeof UNITS)[number];
export const COST_KINDS = ["rent", "salary", "electricity", "other"] as const;
export type CostKind = (typeof COST_KINDS)[number];

/** buySet / stocked: the owner actually gave (or accepted) that value; until then it is only a suggestion. */
export type DraftProduct = { name: string; category: string; unit: Unit; buy: number; sell: number; qty: number; supplier?: string; buySet?: boolean; stocked?: boolean };
export type DraftSupplier = { name: string; phone?: string; creditDays: number };
export type DraftCost = { kind: CostKind; title: string; amount: number; dueOn?: string };
export type Draft = {
  shop: { name: string; city: string; phone: string };
  /** null = not answered yet (so the assistant asks once); 0 = "nothing". */
  cash: { drawer: number | null; bank: number | null };
  products: DraftProduct[];
  suppliers: DraftSupplier[];
  costs: DraftCost[];
};

export const emptyDraft = (): Draft => ({ shop: { name: "", city: "", phone: "" }, cash: { drawer: null, bank: null }, products: [], suppliers: [], costs: [] });

export type Block = { kind: "shop" | "city" | "products" | "buy" | "stock" | "date"; name?: string };

/** What still blocks opening the shop. Empty = ready. */
export function blockers(d: Draft): Block[] {
  const out: Block[] = [];
  if (!d.shop.name.trim()) out.push({ kind: "shop" });
  if (!d.shop.city.trim()) out.push({ kind: "city" });
  if (d.products.length === 0) out.push({ kind: "products" });
  for (const p of d.products) {
    if (!(p.buy > 0 && p.buySet)) out.push({ kind: "buy", name: p.name });
    if (!p.stocked) out.push({ kind: "stock", name: p.name });
  }
  for (const c of d.costs) if (c.amount > 0 && !c.dueOn) out.push({ kind: "date", name: c.title });
  return out;
}

/** English wording, for the assistant's instructions. */
export const blockText = (b: Block) =>
  ({ shop: "shop name", city: "city", products: "at least one product", buy: `buying price of ${b.name}`, stock: `stock in hand of ${b.name}`, date: `due date of ${b.name}` })[b.kind];

/** Optional things the assistant should still ask about once. */
export function unasked(d: Draft): string[] {
  const out: string[] = [];
  if (d.cash.drawer === null && d.cash.bank === null) out.push("opening cash in drawer and bank");
  if (d.suppliers.length === 0) out.push("suppliers");
  if (d.costs.length === 0) out.push("monthly costs (rent, salary, electricity)");
  return out;
}

export const norm = (s: string) => s.toLowerCase().normalize("NFC").replace(/[^a-z0-9ऀ-ॿ]+/g, "");

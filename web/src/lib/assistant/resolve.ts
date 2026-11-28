import "server-only";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { hasPhrase, matchScore, normalize } from "./text";

// Matches names as spoken ("cheeni", "चीनी", "Mohan") to products and customers in the database.

export type CatalogEntry = { id: string; name: string; keys: string[] };
export type Catalog = { products: CatalogEntry[]; customers: CatalogEntry[]; suppliers: CatalogEntry[] };

/** Names and aliases of active products and all customers, normalized for matching. */
export async function loadCatalog(): Promise<Catalog> {
  const db = await getDb();
  const [products, customers, suppliers] = await Promise.all([
    db.select({ id: schema.products.id, name: schema.products.name, aliases: schema.products.aliases }).from(schema.products).where(eq(schema.products.isActive, true)),
    db.select({ id: schema.customers.id, name: schema.customers.name, aliases: schema.customers.aliases }).from(schema.customers),
    db.select({ id: schema.suppliers.id, name: schema.suppliers.name }).from(schema.suppliers),
  ]);
  return { products: products.map(productEntry), customers: customers.map(customerEntry), suppliers: suppliers.map(supplierEntry) };
}

type Row = { id: string; name: string; aliases: string[] | null };
const entry = (r: Row, extra: string[] = []): CatalogEntry => ({
  id: r.id,
  name: r.name,
  // The full name, the name without brackets/sizes ("Cheeni (loose)" → "cheeni"), and every alias.
  keys: Array.from(new Set([r.name, r.name.replace(/\(.*?\)|\d+\s*(g|kg|ml|l)\b/gi, ""), ...(r.aliases ?? []), ...extra].map(normalize).filter(Boolean))),
});
export const productEntry = (r: Row) => entry(r);
/** A customer's first name alone is a key too ("Sunita" → Sunita Verma). */
export const customerEntry = (r: Row) => entry(r, [r.name.split(" ")[0]]);
/** Suppliers are usually called by their first word ("Sharma", "Agarwal", "Amul"). */
export const supplierEntry = (r: { id: string; name: string }) => entry({ ...r, aliases: [] }, [r.name.split(" ")[0], r.name.replace(/\(.*?\)/g, "")]);

export type Match =
  | { status: "found"; entry: CatalogEntry }
  | { status: "ambiguous"; options: CatalogEntry[] }
  | { status: "none"; suggestions: CatalogEntry[] };

const ACCEPT = 0.78;

/** Find one entry for a spoken name. Several equally good matches → ambiguous ("which Mohan?"). */
export function resolve(spoken: string, entries: CatalogEntry[]): Match {
  const q = normalize(spoken);
  if (!q) return { status: "none", suggestions: [] };
  const scored = entries
    .map((entry) => ({ entry, score: Math.max(...entry.keys.map((k) => matchScore(q, k))) }))
    .sort((a, b) => b.score - a.score);
  const best = scored[0];
  if (!best || best.score < ACCEPT) return { status: "none", suggestions: scored.filter((s) => s.score >= 0.55).slice(0, 2).map((s) => s.entry) };
  const close = scored.filter((s) => s.score >= ACCEPT && best.score - s.score < 0.03);
  if (close.length > 1) return { status: "ambiguous", options: close.slice(0, 4).map((s) => s.entry) };
  return { status: "found", entry: best.entry };
}

/**
 * Names that appear word-for-word in a sentence (used by the keyword fallback, which has no LLM to
 * pull names out), with the words that matched. Longer matches win, so "sarson ka tel" doesn't also
 * count as plain "tel".
 */
// Names that are also everyday words ("diya" the clay lamp, "diya" = gave). The keyword parser can't
// tell them apart, so it never takes them as names; the LLM, which reads the whole sentence, can.
const EVERYDAY_WORDS = new Set(["diya", "diye", "di", "liya", "liye", "lena", "dena", "kal", "aaj", "sab", "ek", "do"]);

/** Long vowels folded, so a name typed or heard in Devanagari ("राहुल" → "raahul") meets "rahul". */
const fold = (s: string) => s.replace(/aa/g, "a").replace(/ee/g, "i").replace(/oo/g, "u");

export function findMentions(text: string, entries: CatalogEntry[]): { entry: CatalogEntry; key: string }[] {
  const t = normalize(text);
  const folded = /[ऀ-ॿ]/.test(text) ? fold(t) : null;
  const hits: { entry: CatalogEntry; key: string }[] = [];
  for (const entry of entries) {
    const usable = entry.keys.filter((k) => k.length >= 3 && !EVERYDAY_WORDS.has(k));
    let key: string | undefined = usable.filter((k) => hasPhrase(t, k)).sort((a, b) => b.length - a.length)[0];
    if (!key && folded) {
      // The words as they appear in the sentence, so later lookups by key still find them.
      const k = usable.filter((k) => fold(k).length >= 4 && hasPhrase(folded, fold(k))).sort((a, b) => b.length - a.length)[0];
      if (k) key = spanOf(t, fold(k)) ?? undefined;
    }
    if (key) hits.push({ entry, key });
  }
  hits.sort((a, b) => b.key.length - a.key.length);
  const kept: typeof hits = [];
  for (const h of hits) if (!kept.some((k) => hasPhrase(k.key, h.key))) kept.push(h);
  // Back in the order they were said.
  return kept.sort((a, b) => ` ${t} `.indexOf(` ${a.key} `) - ` ${t} `.indexOf(` ${b.key} `));
}

/** The run of words in `t` that folds to `target` ("raahul" for "rahul"). */
function spanOf(t: string, target: string): string | null {
  const words = t.split(" ");
  const n = target.split(" ").length;
  for (let i = 0; i + n <= words.length; i++) {
    const span = words.slice(i, i + n).join(" ");
    if (fold(span) === target) return span;
  }
  return null;
}

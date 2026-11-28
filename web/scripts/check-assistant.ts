// Checks the assistant's keyword fallback (used when no LLM key is set) and the name resolver,
// without the database: the catalog is built from the seed data. Run: npm run assistant:check
import { parseWithRules, type IntentName } from "../src/lib/assistant/intent";
import { customerEntry, findMentions, productEntry, resolve, type Catalog } from "../src/lib/assistant/resolve";
import { CUSTOMERS, PRODUCTS } from "../src/lib/db/seed-data";

const catalog: Catalog = {
  products: PRODUCTS.map((p) => productEntry({ id: p.name, name: p.name, aliases: p.aliases })),
  customers: CUSTOMERS.map((c) => customerEntry({ id: c.name, name: c.name, aliases: c.aliases ?? [] })),
};

let failed = 0;
const check = (ok: boolean, label: string, detail: string) => {
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${label}${ok ? "" : `   → ${detail}`}`);
};

// Spoken names → catalog entries (Roman spellings, Devanagari, typos, first names).
const names: [string, "products" | "customers", string | string[] | null][] = [
  ["maggi", "products", "Maggi Masala Noodles 70g"],
  ["chini", "products", "Cheeni (loose)"],
  ["चीनी", "products", "Cheeni (loose)"],
  ["मैगी", "products", "Maggi Masala Noodles 70g"],
  ["sarson ka tel", "products", "Fortune Mustard Oil 1L"],
  ["सरसों का तेल", "products", "Fortune Mustard Oil 1L"],
  ["doodh", "products", "Amul Taaza Milk 500ml"],
  ["parle g", "products", "Parle-G Biscuit"],
  ["Parle-G", "products", "Parle-G Biscuit"],
  ["surf exel", "products", "Surf Excel 1kg"],
  ["chawal", "products", "Chawal (Sona Masoori, loose)"],
  ["pepsi", "products", null],
  ["Sunita", "customers", "Sunita Verma"],
  ["sunita verma", "customers", "Sunita Verma"],
  ["Mohan", "customers", ["Mohan Lal", "Mohan Singh"]],
  ["Deepak", "customers", "Deepak Yadav"],
  ["Ramesh", "customers", null],
];
for (const [spoken, kind, expected] of names) {
  const m = resolve(spoken, catalog[kind]);
  const got = m.status === "found" ? m.entry.name : m.status === "ambiguous" ? m.options.map((o) => o.name) : null;
  check(JSON.stringify(got) === JSON.stringify(expected), `resolve "${spoken}"`, `got ${JSON.stringify(got)}`);
}

// Whole sentences through the keyword parser.
const sentences: [string, IntentName, Partial<{ products: string[]; customer: string | null; period: string | null }>][] = [
  ["Aaj kitni sale hui?", "sales_summary", { period: "today" }],
  ["kal ki sale batao", "sales_summary", { period: "yesterday" }],
  ["How much did we sell this month?", "sales_summary", { period: "this_month" }],
  ["Is hafte pichhle hafte se zyada hua?", "compare_periods", { period: "this_week" }],
  ["Pichhle mahine ki kamai kitni thi?", "sales_summary", { period: "last_month" }],
  ["This month vs last month", "compare_periods", { period: "this_month" }],
  ["Maggi kitni bachi hai?", "check_stock", { products: ["Maggi Masala Noodles 70g"] }],
  ["चीनी कितनी बची है", "check_stock", { products: ["Cheeni (loose)"] }],
  ["Kya khatam hone wala hai?", "low_stock", {}],
  ["Sunita ka kitna udhaar hai?", "check_balance", { customer: "Sunita Verma" }],
  ["Kis kis ka udhaar baaki hai?", "pending_udhar", {}],
  ["Dukaan ka haal batao", "business_summary", {}],
  ["2 kilo chawal aur ek Maggi becha", "record_sale", {}],
  ["Is mahine kitni sale hogi?", "forecast_revenue", {}],
  ["Kya mangwana hai?", "restock_suggestions", {}],
  ["Namaste", "greeting", {}],
];
for (const [text, intent, fields] of sentences) {
  const products = findMentions(text, catalog.products).map((p) => p.name);
  const customer = findMentions(text, catalog.customers)[0]?.name ?? null;
  const got = parseWithRules(text, { products, customer });
  const wrong = Object.entries(fields).filter(([k, v]) => JSON.stringify(got[k as keyof typeof got]) !== JSON.stringify(v));
  check(got.intent === intent && !wrong.length, `rules "${text}"`, `${got.intent} ${JSON.stringify({ products: got.products, customer: got.customer, period: got.period })}`);
}

console.log(failed ? `\n${failed} failed` : "\nAll passed");
process.exit(failed ? 1 : 0);

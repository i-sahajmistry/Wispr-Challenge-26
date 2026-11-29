// Checks the assistant's keyword fallback (used when no LLM key is set) and the name resolver,
// without the database: the catalog is built from the seed data. Run: npm run assistant:check
import { parseTextWithRules, quickAnswer, wasSaid, type Intent, type IntentName, type Item } from "../src/lib/assistant/intent";
import { customerEntry, productEntry, resolve, supplierEntry, type Catalog } from "../src/lib/assistant/resolve";
import { verifyEntry } from "../src/lib/assistant/verify";
import { saySizes } from "../src/lib/speech/hinglish";
import { CUSTOMERS, PRODUCTS, SUPPLIERS } from "../src/lib/db/seed-data";

const catalog: Catalog = {
  products: PRODUCTS.map((p) => productEntry({ id: p.name, name: p.name, aliases: p.aliases })),
  customers: CUSTOMERS.map((c) => customerEntry({ id: c.name, name: c.name, aliases: c.aliases ?? [] })),
  suppliers: Object.values(SUPPLIERS).map((s) => supplierEntry({ id: s.name, name: s.name })),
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
const sentences: [string, IntentName, Partial<{ products: string[]; customer: string | null; period: string | null; amount_rupees: number | null; supplier: string | null }>][] = [
  ["Aaj kitni sale hui?", "sales_summary", { period: "today" }],
  ["kal ki sale batao", "sales_summary", { period: "yesterday" }],
  ["How much did we sell this month?", "sales_summary", { period: "this_month" }],
  ["Is hafte pichhle hafte se zyada hua?", "compare_periods", { period: "this_week" }],
  ["Pichhle mahine ki kamai kitni thi?", "profit_summary", { period: "last_month" }],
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
  ["Sharma ko kya order karun?", "restock_suggestions", { supplier: "Sharma Traders" }],
  ["Cheeni kab khatam hogi?", "stock_runout", { products: ["Cheeni (loose)"] }],
  ["Kal kitna kamaya?", "profit_summary", { period: "yesterday" }],
  ["Aaj ka munafa kitna hai?", "profit_summary", { period: "today" }],
  ["What was the profit this week?", "profit_summary", { period: "this_week" }],
  ["Galle mein kitna paisa hai?", "cash_position", {}],
  ["Bank mein kitna hai?", "cash_position", {}],
  ["How much cash do I have?", "cash_position", {}],
  ["Agle hafte paisa kam padega?", "cash_forecast", {}],
  ["Rent ke time paisa hoga?", "cash_forecast", {}],
  ["10000 mein kya kharidun?", "purchase_plan", { amount_rupees: 10000 }],
  ["₹5,000 ka budget hai, kya lun?", "purchase_plan", { amount_rupees: 5000 }],
  ["Kitne ka maal le sakta hoon?", "purchase_plan", { amount_rupees: null }],
  ["Kal kitna kharch kar sakta hoon?", "purchase_plan", { amount_rupees: null }],
  ["Mohan ka kitna paisa baaki hai?", "check_balance", {}],
  ["Namaste", "greeting", {}],
];
for (const [text, intent, fields] of sentences) {
  const got = parseTextWithRules(text, catalog);
  const wrong = Object.entries(fields).filter(([k, v]) => JSON.stringify(got[k as keyof typeof got]) !== JSON.stringify(v));
  check(got.intent === intent && !wrong.length, `rules "${text}"`, `${got.intent} ${JSON.stringify({ products: got.products, customer: got.customer, period: got.period })}`);
}

// Entries through the keyword parser: intent, items with quantities, customer, money.
type EntryFields = Partial<{ items: [string, number | null][]; customer: string | null; amount_rupees: number | null; payment_method: string | null; stock_change: string | null }>;
const entries: [string, IntentName, EntryFields][] = [
  ["2 kilo chawal aur ek Maggi becha", "record_sale", { items: [["Chawal (Sona Masoori, loose)", 2], ["Maggi Masala Noodles 70g", 1]] }],
  ["3 Parle-G UPI se", "record_sale", { items: [["Parle-G Biscuit", 3]], payment_method: "upi" }],
  ["Sunita ko 2 Parle-G udhaar diye", "record_sale", { items: [["Parle-G Biscuit", 2]], customer: "Sunita Verma" }],
  ["Ramesh ko 500 ka saamaan udhaar diya", "record_credit", { customer: "Ramesh", amount_rupees: 500 }],
  ["Sunita ne 200 rupaye diye", "record_payment", { customer: "Sunita Verma", amount_rupees: 200 }],
  ["Sharma se 20 kilo cheeni aayi", "add_stock", { items: [["Cheeni (loose)", 20]] }],
  ["2 ande toot gaye", "adjust_stock", { items: [["Eggs", 2]], stock_change: "reduce" }],
  ["Naya customer Kavita", "add_customer", {}],
  ["Mohan Singh ko 300 ka udhaar diya", "record_credit", { items: [], customer: "Mohan Singh", amount_rupees: 300 }],
  ["Rahul ne 70 ka saamaan kharida", "record_sale", { items: [], customer: "Rahul Kashyap", amount_rupees: 70 }],
  ["राहुल ने ₹70 का सामान खरीदा है।", "record_sale", { items: [], customer: "Rahul Kashyap", amount_rupees: 70 }],
  ["राहुल ने ₹70 का उधार लिया है।", "record_credit", { customer: "Rahul Kashyap", amount_rupees: 70 }],
];
for (const [text, intent, fields] of entries) {
  const got = parseTextWithRules(text, catalog);
  const view = { items: got.items.map((i) => [i.name, i.quantity]), customer: got.customer, amount_rupees: got.amount_rupees, payment_method: got.payment_method, stock_change: got.stock_change };
  const wrong = Object.entries(fields).filter(([k, v]) => JSON.stringify(view[k as keyof typeof view]) !== JSON.stringify(v));
  check(got.intent === intent && !wrong.length, `entry "${text}"`, `${got.intent} ${JSON.stringify(view)}`);
}

// Changing what's already recorded, through the keyword parser.
type ChangeFields = Partial<{ product: string | null; price: number | null; cost: number | null; min_stock: number | null; customer: string | null; entry_kind: string | null }>;
const changes: [string, IntentName | "not_a_change", ChangeFields][] = [
  ["Maggi ka rate 15 kar do", "update_product", { product: "Maggi Masala Noodles 70g", price: 15, cost: null }],
  ["Cheeni ka khareed daam 42 karo", "update_product", { product: "Cheeni (loose)", cost: 42, price: null }],
  ["Parle-G 10 se kam ho to batana", "update_product", { product: "Parle-G Biscuit", min_stock: 10 }],
  ["Surf Excel stock se hata do", "remove_product", { product: "Surf Excel 1kg" }],
  ["Pichli entry cancel karo", "undo_entry", { customer: null, entry_kind: null }],
  ["Galat entry ho gayi, hata do", "undo_entry", { customer: null }],
  ["Sunita ka aakhri udhaar hatao", "undo_entry", { customer: "Sunita Verma", entry_kind: "credit" }],
  ["Deepak ka last payment galat tha, hata do", "undo_entry", { customer: "Deepak Yadav", entry_kind: "payment" }],
  ["Maggi ka rate kya hai?", "not_a_change", {}],
  ["sarson ka tel hata do, sirf 3 kilo chawal", "not_a_change", {}],
  ["Sunita ne 200 rupaye diye", "not_a_change", {}],
  ["Maggi asal mein 30 hai", "not_a_change", {}],
];
const CHANGE_INTENTS: string[] = ["update_product", "remove_product", "undo_entry"];
for (const [text, intent, fields] of changes) {
  const got = parseTextWithRules(text, catalog);
  const view = { product: got.items[0]?.name ?? null, price: got.items[0]?.price_rupees ?? null, cost: got.items[0]?.cost_rupees ?? null, min_stock: got.min_stock, customer: got.customer, entry_kind: got.entry_kind };
  const wrong = Object.entries(fields).filter(([k, v]) => JSON.stringify(view[k as keyof typeof view]) !== JSON.stringify(v));
  const ok = intent === "not_a_change" ? !CHANGE_INTENTS.includes(got.intent) : got.intent === intent && !wrong.length;
  check(ok, `change "${text}"`, `${got.intent} ${JSON.stringify(view)}`);
}

// Suppliers: the shop paying them, deliveries paid later, and taking an entry back.
type SupplierFields = Partial<{ supplier: string | null; amount: number | null; method: string | null; days_ago: number | null; due_in_days: number | null; entry_kind: string | null }>;
const supplierCases: [string, IntentName, SupplierFields][] = [
  ["Sharma ko 5000 diye", "pay_supplier", { supplier: "Sharma Traders", amount: 5000, days_ago: null }],
  ["kal Agarwal ko 2000 UPI se bheje", "pay_supplier", { supplier: "Agarwal Wholesale", amount: 2000, method: "upi", days_ago: 1 }],
  ["3 din pehle Verma ko 1500 diye", "pay_supplier", { supplier: "Verma FMCG Distributors", amount: 1500, days_ago: 3 }],
  ["Sharma ko 2000 advance diye", "pay_supplier", { supplier: "Sharma Traders", amount: 2000 }],
  ["Agarwal se 20 kilo cheeni aayi, 15 din baad denge", "add_stock", { supplier: "Agarwal Wholesale", due_in_days: 15 }],
  ["Sharma se 50 Parle-G aaye, agle hafte dunga", "add_stock", { due_in_days: 7 }],
  ["Sharma se 50 Parle-G aaye, paise pehle hi de diye", "add_stock", { method: "cash", due_in_days: null }],
  ["Sharma ka aakhri payment hatao", "undo_entry", { supplier: "Sharma Traders", entry_kind: "payment" }],
  ["Agarwal se aaya pichla maal cancel karo", "undo_entry", { supplier: "Agarwal Wholesale", entry_kind: "delivery" }],
  ["Sunita ne 200 rupaye diye", "record_payment", { supplier: null }],
  ["Sharma Traders ka udhaar chuka diya", "pay_supplier", { supplier: "Sharma Traders", amount: null }],
  ["Sharma Traders का उधार चुका दिया है।", "pay_supplier", { supplier: "Sharma Traders", amount: null }],
  ["शर्मा ट्रेडर्स को 5000 दिए", "pay_supplier", { supplier: "Sharma Traders", amount: 5000 }],
];
for (const [text, intent, fields] of supplierCases) {
  const got = parseTextWithRules(text, catalog);
  const view = { supplier: got.supplier, amount: got.amount_rupees, method: got.payment_method, days_ago: got.days_ago, due_in_days: got.due_in_days, entry_kind: got.entry_kind };
  const wrong = Object.entries(fields).filter(([k, v]) => JSON.stringify(view[k as keyof typeof view]) !== JSON.stringify(v));
  check(got.intent === intent && !wrong.length, `supplier "${text}"`, `${got.intent} ${JSON.stringify(view)}`);
}

// The CFO: today's actions, whom to collect from, what-ifs, expenses and money taken home.
type CfoFields = Partial<{ supplier: string | null; customer: string | null; amount: number | null; in_days: number | null; discount: number | null; late: number | null; down: number | null; take: number | null; category: string | null; method: string | null }>;
const cfoCases: [string, IntentName, CfoFields][] = [
  ["Aaj kya karna chahiye?", "morning_briefing", {}],
  ["What should I do today?", "morning_briefing", {}],
  ["Kisse paise lene hain?", "collections", {}],
  ["Kis se udhaar maangu?", "collections", {}],
  ["Sharma kal 8000 maang raha hai", "what_if", { supplier: "Sharma Traders", amount: 8000, in_days: 1, late: null }],
  ["Sharma kal 8,000 maang raha hai, aur Mohan ka payment late hoga", "what_if", { supplier: "Sharma Traders", amount: 8000, in_days: 1, late: 14, customer: "Mohan" }],
  ["Distributor 20000 ka maal 10% chhoot pe de raha hai, lun?", "what_if", { amount: 20000, discount: 10 }],
  ["Agarwal 15000 ka maal 8 percent discount pe de raha hai", "what_if", { supplier: "Agarwal Wholesale", amount: 15000, discount: 8 }],
  ["Udhaar 7 din late aaye to?", "what_if", { late: 7, amount: null }],
  ["Sale 20% kam ho gayi to kya hoga?", "what_if", { down: 20 }],
  ["Agar ghar ke liye 5000 nikalun to?", "what_if", { take: 5000, amount: null }],
  ["300 bijli ka bill diya", "record_expense", { amount: 300, category: "electricity" }],
  ["Rent 12000 de diya UPI se", "record_expense", { amount: 12000, category: "rent", method: "upi" }],
  ["Auto ka bhada 150 diya", "record_expense", { amount: 150, category: "transport" }],
  ["Ghar ke liye 2000 nikale", "owner_withdrawal", { amount: 2000 }],
  ["Sharma ko 5000 diye", "pay_supplier", {}],
  ["Sunita ne 200 rupaye diye", "record_payment", {}],
];
for (const [text, intent, fields] of cfoCases) {
  const got = parseTextWithRules(text, catalog);
  const view = { supplier: got.supplier, customer: got.customer, amount: got.amount_rupees, in_days: got.in_days, discount: got.discount_pct, late: got.late_days, down: got.sales_down_pct, take: got.withdrawal_rupees, category: got.expense_category, method: got.payment_method };
  const wrong = Object.entries(fields).filter(([k, v]) => JSON.stringify(view[k as keyof typeof view]) !== JSON.stringify(v));
  check(got.intent === intent && !wrong.length, `cfo "${text}"`, `${got.intent} ${JSON.stringify(view)}`);
}

// Names: a first name two customers share stays as said (the draft then offers both); a
// customer's surname is not a supplier ("Sunita Verma" vs Verma FMCG).
const sameNames: [string, IntentName, string | null, string | null][] = [
  ["Mohan ne udhaar wapis diya", "record_payment", "Mohan", null],
  ["Mohan Singh ne 200 diye", "record_payment", "Mohan Singh", null],
  ["Sunita Verma ne udhaar wapis diya", "record_payment", "Sunita Verma", null],
  ["Sunita Verma ne 300 diye", "record_payment", "Sunita Verma", null],
];
for (const [text, intent, customer, supplier] of sameNames) {
  const got = verifyEntry(parseTextWithRules(text, catalog), text, text, catalog);
  check(got.intent === intent && got.customer === customer && (got.supplier ?? null) === supplier, `names "${text}"`, `${got.intent} customer=${got.customer} supplier=${got.supplier}`);
}

// Undo: a kind of entry the LLM guessed but the owner didn't say is dropped.
for (const [text, kind] of [["Pichli entry cancel karo", null], ["Pichla bill cancel karo", "sale"], ["Sunita ka aakhri udhaar hatao", "credit"]] as const) {
  const got = verifyEntry({ ...parseTextWithRules(text, catalog), intent: "undo_entry", entry_kind: "sale" }, text, text, catalog);
  check(got.entry_kind === kind, `undo kind "${text}"`, `got ${got.entry_kind}`);
}

// "Haan" / "nahi" to a preview, without the LLM.
const quick: [string, "confirm" | "cancel" | null][] = [
  ["haan", "confirm"], ["Haan, save karo", "confirm"], ["theek hai", "confirm"], ["ok", "confirm"], ["हाँ", "confirm"],
  ["nahi", "cancel"], ["cancel", "cancel"], ["rehne do", "cancel"],
  ["haan ji, save kar do", "confirm"], ["nahi rehne do", "cancel"], ["mat karo", "cancel"],
  ["nahi, 3 kilo", null], ["haan aur ek Maggi bhi", null], ["do", null], ["kal ki sale", null],
];
for (const [text, expected] of quick) check(quickAnswer(text) === expected, `quick "${text}"`, `got ${quickAnswer(text)}`);

// Numbers the LLM may fill in: only ones the owner said count.
const said: [number, string, boolean][] = [
  [42, "Sharma se 20 kilo cheeni aayi 42 rupaye kilo", true],
  [840, "Sharma se 20 kilo cheeni aayi 42 rupaye kilo", false],
  [2.5, "dhai kilo atta", true],
  [500, "paanch sau ka saamaan", true],
  [84, "nahi, 2 kilo chawal", false],
];
for (const [n, text, expected] of said) check(wasSaid(n, text) === expected, `wasSaid ${n} in "${text}"`, `got ${!expected}`);

// Repairs to an LLM reading before drafting.
const item = (name: string, quantity: number | null, extra: Partial<Item> = {}): Item => ({ name, quantity, unit: null, price_rupees: null, cost_rupees: null, total_rupees: null, ...extra });
const llm = (over: Partial<Intent>): Intent => ({ ...parseTextWithRules("namaste", catalog), intent: "record_sale", ...over });
const repairs: [string, string, Intent, (i: Intent) => boolean][] = [
  ["adds an item the LLM dropped", "3 kilo chawal aur 1 litre sarson ka tel, UPI se", llm({ items: [item("chawal", 3, { unit: "kilo" })], payment_method: "upi" }), (i) => i.items.length === 2 && i.items[1].name === "Fortune Mustard Oil 1L"],
  ["keeps a removal", "sarson ka tel hata do, sirf 3 kilo chawal", llm({ items: [item("chawal", 3)] }), (i) => i.items.length === 1],
  ["drops a price that wasn't said", "nahi, 2 kilo chawal", llm({ items: [item("chawal", 2, { price_rupees: 84, total_rupees: 84 })], paid_rupees: 269 }), (i) => i.items[0].price_rupees === null && i.items[0].total_rupees === null && i.paid_rupees === null],
  ["part-paid udhaar with items is a sale", "2 kilo cheeni 50 rupaye kilo, 100 diye baaki Mohan Singh ke khaate mein", llm({ intent: "record_credit", items: [item("cheeni", 2, { price_rupees: 50 })], customer: "Mohan Singh", amount_rupees: 100 }), (i) => i.intent === "record_sale" && i.payment_method === "credit" && i.paid_rupees === 100],
  ["takes the payment way said now", "haan theek hai par UPI se tha", llm({ items: [item("chawal", 2, { unit: "kilo" })], payment_method: "cash" }), (i) => i.payment_method === "upi"],
  ["stock paid in cash", "Agarwal se 12 sarson ka tel aaya, cash mein diya", llm({ intent: "add_stock", items: [item("sarson ka tel", 12)], supplier: "Agarwal" }), (i) => i.payment_method === "cash"],
  ["fills a stock count from the sentence", "Maggi asal mein 30 hai", llm({ intent: "adjust_stock", items: [item("Maggi", null)], stock_change: "set" }), (i) => i.items[0].quantity === 30],
  ["drops a new price that wasn't said", "Maggi ka rate badha do", llm({ intent: "update_product", items: [item("Maggi", null, { price_rupees: 16 })] }), (i) => i.items[0].price_rupees === null],
  ["keeps a new price that was said", "Maggi ka rate 15 kar do", llm({ intent: "update_product", items: [item("Maggi", null, { price_rupees: 15 })] }), (i) => i.items[0].price_rupees === 15],
  ["names the product the LLM left out", "Surf Excel stock se hata do", llm({ intent: "remove_product", items: [], products: ["Surf Excel"] }), (i) => i.items.length === 1],
  ["drops a reorder level that wasn't said", "Parle-G ka alert badha do", llm({ intent: "update_product", items: [item("Parle-G", null)], min_stock: 20 }), (i) => i.min_stock === null],
  ["a customer buying is not a payment", "राहुल ने ₹70 का सामान खरीदा है।", llm({ intent: "record_payment", customer: "Rahul", amount_rupees: 70 }), (i) => i.intent === "record_sale" && i.payment_method === null],
  ["a payment stays a payment", "Deepak ne 200 rupaye diye", llm({ intent: "record_payment", customer: "Deepak", amount_rupees: 200 }), (i) => i.intent === "record_payment"],
  ["paying a supplier is not udhaar", "Sharma ko 5000 diye", llm({ intent: "record_credit", customer: "Sharma", amount_rupees: 5000 }), (i) => i.intent === "pay_supplier" && i.supplier === "Sharma Traders"],
  ["settling a supplier's udhaar is paying them", "Sharma Traders का उधार चुका दिया है।", llm({ intent: "record_payment", supplier: "Sharma Traders", customer: null }), (i) => i.intent === "pay_supplier" && i.supplier === "Sharma Traders"],
  ["a customer settling stays a customer payment", "Sunita ne udhaar chuka diya", llm({ intent: "record_payment", customer: "Sunita" }), (i) => i.intent === "record_payment"],
  ["fills items the LLM left empty", "2 ande toot gaye", llm({ intent: "adjust_stock", items: [], stock_change: "set" }), (i) => i.items.length === 1 && i.items[0].quantity === 2 && i.stock_change === "reduce"],
];
for (const [label, text, intent, ok] of repairs) {
  const got = verifyEntry(intent, text, text, catalog);
  check(ok(got), `verify: ${label}`, JSON.stringify({ intent: got.intent, items: got.items.map((i) => [i.name, i.quantity, i.price_rupees]), paid: got.paid_rupees, pm: got.payment_method, sc: got.stock_change }));
}

// Pack sizes read as words by the voice, not letters ("70g" was heard as "7 0 ghi").
const sizes: [string, boolean, string][] = [
  ["Maggi Masala Noodles 70g: 30 packet bacha hai.", true, "Maggi Masala Noodles 70 ग्राम: 30 packet bacha hai."],
  ["Amul Taaza Milk 500ml", true, "Amul Taaza Milk 500 मिलीलीटर"],
  ["Fortune Mustard Oil 1L, Surf Excel 1kg", true, "Fortune Mustard Oil 1 लीटर, Surf Excel 1 किलो"],
  ["Maggi Masala Noodles 70g", false, "Maggi Masala Noodles 70 grams"],
  ["2 kilo chawal, Parle-G, ₹70", true, "2 kilo chawal, Parle-G, ₹70"],
];
for (const [text, hindi, expected] of sizes) check(saySizes(text, hindi) === expected, `voice "${text}"`, saySizes(text, hindi));

console.log(failed ? `\n${failed} failed` : "\nAll passed");
process.exit(failed ? 1 : 0);

import "server-only";
import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { getDb, schema, type Executor } from "@/lib/db";
import { formatINR as inr, lineTotalPaise, roundQty } from "@/lib/money";
import { removeExpense, recordExpense } from "@/lib/services/expenses";
import { normalizeMobile } from "@/lib/phone";
import { getExpenseBreakdown, getInventory } from "@/lib/queries";
import { addCustomer, getCustomerBalance, recordCredit, recordPayment, removeLedgerEntry } from "@/lib/services/customers";
import { ServiceError } from "@/lib/services/errors";
import { addProduct, addStock, reduceStock, removeProduct, setStock, updateProduct, type ProductChanges } from "@/lib/services/inventory";
import { getCashPosition } from "@/lib/engine/books";
import { recordCashEntry, recordSupplierPayment } from "@/lib/services/cash";
import { recordPurchase } from "@/lib/services/purchases";
import { cancelPurchase, removeSupplierPayment, supplierBalance } from "@/lib/services/suppliers";
import { moneyIn } from "@/lib/payCheck";
import { addDays, istDate, istDayStart, istRange, clockNow } from "@/lib/time";
import { cancelSale, priceBill, recordSale } from "@/lib/services/sales";
import { pick, qty, rs, spoken, type AssistantReply, type Card, type Lang, type Option } from "./answer";
import { EXPENSE_CATEGORIES, type ExpenseCategory, type Intent, type IntentName, type Item } from "./intent";
import { resolve, type Catalog, type CatalogEntry } from "./resolve";
import { normalize } from "./text";

// Voice entries: a message becomes a checked draft (names matched, prices looked up, stock and
// balances checked), shown as a preview. Nothing is written until the owner confirms; the draft
// waits in pending_actions and runs exactly once.

type Unit = (typeof schema.unitEnum.enumValues)[number];
type SaleLine = { productId: string; name: string; unit: Unit; quantity: number; unitPricePaise: number; stockAfter: number; minStock: number };
type StockLine = { productId: string; name: string; unit: Unit; quantity: number; unitCostPaise: number; oldCostPaise: number; supplierId: string | null; stockAfter: number };
type AdjustLine = { productId: string; name: string; unit: Unit; mode: "reduce" | "increase" | "set"; quantity: number; current: number; stockAfter: number };

type ActionBody =
  | { type: "sale"; lang: Lang; customerId: string | null; newCustomer: string | null; newCustomerPhone?: string | null; setPhone?: string | null; customerName: string | null; items: SaleLine[]; method: "cash" | "upi" | "credit" | "mixed"; paidPaise: number | null }
  | { type: "credit"; lang: Lang; customerId: string | null; newCustomer: string | null; newCustomerPhone?: string | null; setPhone?: string | null; customerName: string; amountPaise: number }
  | { type: "payment"; lang: Lang; customerId: string; customerName: string; amountPaise: number; method: "cash" | "upi"; allowAdvance: boolean }
  | { type: "payments"; lang: Lang; lines: { customerId: string; customerName: string; amountPaise: number; method: "cash" | "upi"; allowAdvance: boolean }[] }
  | { type: "payments_undo"; lang: Lang; ids: string[]; what: string }
  | { type: "withdrawal"; lang: Lang; amountPaise: number; account: "cash" | "bank" }
  | { type: "stock_in"; lang: Lang; supplierName: string | null; items: StockLine[]; paidPaise: number | null; method?: "cash" | "upi"; updateCost: boolean; dueInDays?: number | null }
  | { type: "adjust"; lang: Lang; items: AdjustLine[] }
  | { type: "customer"; lang: Lang; name: string; phone: string | null }
  | { type: "expense"; lang: Lang; category: ExpenseCategory; amountPaise: number; method: "cash" | "upi"; note: string | null }
  | { type: "expense_undo"; lang: Lang; id: string; what: string }
  | { type: "product"; lang: Lang; name: string; unit: Unit; sellingPricePaise: number; purchasePricePaise: number; costGuessed: boolean; openingQty: number; minStock: number }
  | { type: "product_update"; lang: Lang; productId: string; name: string; changes: ProductChanges }
  | { type: "product_remove"; lang: Lang; productId: string; name: string }
  | { type: "undo"; lang: Lang; target: "sale" | "ledger"; id: string; customerId: string | null; customerName: string | null; what: string }
  | { type: "supplier_payment"; lang: Lang; supplierId: string; supplierName: string; amountPaise: number; method: "cash" | "upi"; at: string | null }
  | { type: "supplier_undo"; lang: Lang; kind: "payment" | "delivery"; id: string; supplierId: string; supplierName: string; what: string };

/** `then`: more the owner asked in the same breath, offered once this one is saved ("Sharma ko 5000 diye aur 20 kilo cheeni aayi"). */
export type Action = ActionBody & { then?: string };

export type Draft = { action: Action; preview: AssistantReply } | { reply: AssistantReply };

export const WRITE_INTENTS = new Set(["record_sale", "record_credit", "record_payment", "add_stock", "adjust_stock", "add_customer", "add_product", "update_product", "remove_product", "undo_entry", "pay_supplier", "record_expense", "record_withdrawal"]);

const paise = (rupees: number) => Math.round(rupees * 100);

/** Safety net when the parser left the payment out: "udhaar pe diya" is never a cash sale. */
function saidMethod(text: string): "credit" | "upi" | null {
  const t = normalize(text);
  if (/\b(udhaa?r|udhar|credit|khaate|khate)\b/.test(t)) return "credit";
  if (/\b(upi|gpay|phonepe|paytm|online)\b/.test(t)) return "upi";
  return null;
}
const SAVE_Q = (lang: Lang) => pick(lang, "सेव कर दूँ?", "Shall I save it?");

/** Buttons for paying part of a balance: half of it, or another amount typed in. */
function partOptions(lang: Lang, owedPaise: number, sayPaid: (rupees: number) => string, start: string): Option[] {
  const half = Math.round(owedPaise / 2 / 1000) * 10; // rupees, to the nearest 10
  return [
    ...(half >= 10 && half * 100 < owedPaise ? [{ label: pick(lang, `सिर्फ़ ${rs(half * 100)} दिए`, `Only ${rs(half * 100)} paid`), say: sayPaid(half) }] : []),
    { label: pick(lang, "दूसरी रकम लिखो", "Type another amount"), say: start, fill: true },
  ];
}

// --- Lookups ------------------------------------------------------------------------------------

type ProductRow = typeof schema.products.$inferSelect;
async function productsById(ids: string[]): Promise<Map<string, ProductRow>> {
  if (!ids.length) return new Map();
  const db = await getDb();
  const rows = await db.select().from(schema.products).where(inArray(schema.products.id, ids));
  return new Map(rows.map((p) => [p.id, p]));
}

/** "Mohan ko 500 udhaar" → "Mohan Singh ko 500 udhaar": the sentence again with the full name, for "which one?" buttons. */
function withName(text: string, said: string, full: string) {
  const i = text.toLowerCase().indexOf(said.toLowerCase());
  return i >= 0 ? text.slice(0, i) + full + text.slice(i + said.length) : `${text} (${full})`;
}

function whichOne(lang: Lang, said: string, options: CatalogEntry[], text: string, kind: "customer" | "product"): AssistantReply {
  const names = options.map((o) => o.name);
  return {
    reply:
      kind === "customer"
        ? pick(lang, `${said} नाम के ${names.length} ग्राहक हैं: ${names.join(", ")}। कौन-सा?`, `There are ${names.length} customers called ${said}: ${names.join(", ")}. Which one?`)
        : pick(lang, `"${said}" से ${names.length} चीज़ें मिलती हैं: ${names.map(spoken).join(", ")}। कौन-सी?`, `"${said}" could be ${names.map(spoken).join(", ")}. Which one?`),
    options: options.map((o) => ({ label: spoken(o.name), say: withName(text, said, o.name) })),
  };
}

/** Converts what was said ("500 gram", "ek darjan") into the product's own unit. */
function toProductUnit(quantity: number, said: string | null, unit: Unit): number {
  const u = (said ?? "").toLowerCase();
  if (unit === "kg" && /^(g|gm|gram|grams)$/.test(u)) return quantity / 1000;
  if (unit === "litre" && /^(ml|millilitre)$/.test(u)) return quantity / 1000;
  if (unit === "piece" && /^(dozen|darjan)$/.test(u)) return quantity * 12;
  return quantity;
}

/** Match every spoken item to a product; the first problem (unknown or unclear name) stops the draft. */
async function resolveItems(items: Item[], catalog: Catalog, lang: Lang, text: string): Promise<{ ok: true; lines: { product: ProductRow; item: Item }[] } | { ok: false; reply: AssistantReply }> {
  const ids: string[] = [];
  for (const item of items) {
    const m = resolve(item.name, catalog.products);
    if (m.status === "ambiguous") return { ok: false, reply: whichOne(lang, item.name, m.options, text, "product") };
    if (m.status === "none") {
      const guess = m.suggestions[0];
      return {
        ok: false,
        reply: {
          reply: pick(
            lang,
            `"${item.name}" आपके स्टॉक में नहीं है।${guess ? ` क्या आपका मतलब ${spoken(guess.name)} था?` : " नया सामान जोड़ना हो तो नाम, इकाई और दाम बताइए।"}`,
            `"${item.name}" isn't in your stock.${guess ? ` Did you mean ${spoken(guess.name)}?` : " To add it, tell me the name, unit and price."}`,
          ),
          options: guess ? [{ label: spoken(guess.name), say: withName(text, item.name, guess.name) }] : undefined,
        },
      };
    }
    ids.push(m.entry.id);
  }
  const byId = await productsById(ids);
  return { ok: true, lines: items.map((item, i) => ({ product: byId.get(ids[i])!, item })) };
}

type CustomerPick = { kind: "found"; id: string; name: string } | { kind: "new"; name: string } | { kind: "none" } | { kind: "ask"; reply: AssistantReply };
function pickCustomer(said: string | null, catalog: Catalog, lang: Lang, text: string): CustomerPick {
  if (!said?.trim()) return { kind: "none" };
  const m = resolve(said, catalog.customers);
  if (m.status === "found") return { kind: "found", id: m.entry.id, name: m.entry.name };
  if (m.status === "ambiguous") return { kind: "ask", reply: whichOne(lang, said, m.options, text, "customer") };
  const name = said.trim().replace(/\b\w/g, (c) => c.toUpperCase());
  return { kind: "new", name };
}

// --- Drafts ---------------------------------------------------------------------------------------

// --- Asking for what is missing --------------------------------------------------------------------

const UNIT_WORD: Partial<Record<Unit, string>> = { kg: "kg", litre: "litre", dozen: "dozen" };
const phoneIn = (intent: Intent, text: string) => normalizeMobile(intent.phone) ?? normalizeMobile(text.match(/\b[6-9]\d{9}\b/)?.[0]);

/** A customer's saved mobile number, if any. */
async function savedPhone(customerId: string): Promise<string | null> {
  const db = await getDb();
  const [c] = await db.select({ phone: schema.customers.phone }).from(schema.customers).where(eq(schema.customers.id, customerId));
  return c?.phone ?? null;
}

function askPhone(lang: Lang, name: string, kind: "new" | "saved-none" | "invalid"): AssistantReply {
  return {
    reply:
      kind === "invalid"
        ? pick(lang, `यह 10 अंकों का मोबाइल नंबर नहीं लग रहा। ${name} का सही नंबर बोलिए।`, `That doesn't look like a 10-digit mobile number. What is ${name}'s number?`)
        : kind === "new"
          ? pick(lang, `${name} नए ग्राहक हैं। उनका मोबाइल नंबर बोलिए।`, `${name} is a new customer. What is their mobile number?`)
          : pick(lang, `${name} का मोबाइल नंबर अभी दर्ज नहीं है। नंबर बोलिए।`, `${name} has no mobile number on file yet. What is it?`),
  };
}

/** The sentence a button carries for a sale, so tapping it keeps everything already said. */
function salePhrase(lines: { name: string; unit: Unit; quantity: number; priceRupees?: number }[], tail: { method?: string | null; customer?: string | null } = {}) {
  const parts = lines.map((l) => `${l.quantity}${UNIT_WORD[l.unit] ? ` ${UNIT_WORD[l.unit]}` : ""} ${l.name}${l.priceRupees ? ` at ${l.priceRupees} rupees each` : ""}`);
  return `sold ${parts.join(" and ")}${tail.method ? (tail.method === "credit" ? " on credit" : ` by ${tail.method}`) : ""}${tail.customer ? ` to ${tail.customer}` : ""}`;
}

/** "Record a sale" with nothing said: offer what is in stock, best sellers first. */
async function saleSuggestions(lang: Lang): Promise<Draft> {
  const inv = (await getInventory()).filter((p) => p.quantity > 0).sort((a, b) => b.sold30 - a.sold30 || a.name.localeCompare(b.name)).slice(0, 6);
  if (!inv.length) return { reply: { reply: pick(lang, "अभी स्टॉक में कोई सामान नहीं है। पहले सामान या स्टॉक जोड़िए।", "There is nothing in stock yet. Add products or stock first.") } };
  const price = (p: { sellingPricePaise: number }) => (p.sellingPricePaise > 0 ? rs(p.sellingPricePaise) : pick(lang, "दाम तय नहीं", "no price yet"));
  return {
    reply: {
      reply: pick(
        lang,
        `क्या बेचा? स्टॉक में ये हैं: ${inv.map((p) => `${spoken(p.name)} (${qty(lang, p.quantity, p.unit as Unit)})`).join(", ")}। नाम चुनिए या मात्रा के साथ बोलिए, जैसे: 2 किलो चावल और एक Maggi।`,
        `What was sold? In stock: ${inv.map((p) => `${spoken(p.name)} (${qty(lang, p.quantity, p.unit as Unit)})`).join(", ")}. Pick one or say it with the quantity, like: 2 kg rice and one Maggi.`,
      ),
      options: inv.map((p) => ({ label: `${spoken(p.name)} · ${price(p)} · ${qty(lang, p.quantity, p.unit as Unit)}`, say: `I sold ${p.name}` })),
    },
  };
}

function askQuantity(lang: Lang, product: ProductRow, known: { name: string; unit: Unit; quantity: number; priceRupees?: number }[], tail: { method?: string | null; customer?: string | null }): Draft {
  const unit = product.unit as Unit;
  const steps = unit === "kg" || unit === "litre" ? [0.5, 1, 2, 5] : [1, 2, 5, 10];
  const price = product.sellingPricePaise > 0 ? pick(lang, ` ${rs(product.sellingPricePaise)} प्रति ${qty(lang, 1, unit)} है।`, ` It's ${rs(product.sellingPricePaise)} per ${qty(lang, 1, unit)}.`) : "";
  return {
    reply: {
      reply: pick(lang, `${spoken(product.name)} कितना बिका?${price} स्टॉक में ${qty(lang, product.quantity, unit)} है।`, `How much ${spoken(product.name)} was sold?${price} ${qty(lang, product.quantity, unit)} in stock.`),
      options: steps.filter((n) => n <= product.quantity).map((n) => ({ label: qty(lang, n, unit), say: salePhrase([...known, { name: product.name, unit, quantity: n }], tail) })),
    },
  };
}

function askPrice(lang: Lang, product: ProductRow, quantity: number, known: { name: string; unit: Unit; quantity: number; priceRupees?: number }[], tail: { method?: string | null; customer?: string | null }): Draft {
  const unit = product.unit as Unit;
  // Suggestions from what the shop paid for it: a modest margin over the buying price.
  const buy = product.purchasePricePaise / 100;
  const picks = buy > 0 ? [10, 15, 25].map((m) => ({ m, price: Math.max(Math.ceil(buy * (1 + m / 100)), Math.ceil(buy) + 1) })).filter((x, i, a) => a.findIndex((y) => y.price === x.price) === i) : [];
  return {
    reply: {
      reply: pick(
        lang,
        `${spoken(product.name)} का बेचने का दाम अभी तय नहीं है। ${qty(lang, 1, unit)} कितने रुपये में बेचा?${buy > 0 ? ` खरीद दाम ${rs(product.purchasePricePaise)} है।` : ""} यह दाम आगे के लिए भी सेव हो जाएगा।`,
        `${spoken(product.name)} has no selling price yet. What did you sell ${qty(lang, 1, unit)} for?${buy > 0 ? ` You buy it at ${rs(product.purchasePricePaise)}.` : ""} I'll remember it for next time.`,
      ),
      options: picks.map((x) => ({
        label: pick(lang, `₹${x.price} (${x.m}% मुनाफ़ा)`, `₹${x.price} (${x.m}% margin)`),
        say: salePhrase([...known, { name: product.name, unit, quantity, priceRupees: x.price }], tail),
      })),
    },
  };
}

async function draftSale(intent: Intent, catalog: Catalog, text: string): Promise<Draft> {
  const lang = intent.language;
  if (!intent.items.length) {
    if (intent.amount_rupees && intent.customer) {
      if ((intent.payment_method ?? saidMethod(text)) === "credit") return draftCredit(intent, catalog, text);
      // "Rahul ne 70 ka saamaan liya": paid or on udhaar? A paid sale needs its items, so stock goes down too.
      const c = pickCustomer(intent.customer, catalog, lang, text);
      if (c.kind === "ask") return { reply: c.reply };
      const name = c.kind === "none" ? intent.customer : c.name;
      const amount = intent.amount_rupees;
      return {
        reply: {
          reply: pick(
            lang,
            `${name} ने ${rs(paise(amount))} का सामान लिया। उधार लिख दूँ? अगर पैसे मिल गए थे तो सामान का नाम बोलिए, जैसे "${name} ko 2 Maggi bechi", ताकि स्टॉक भी कम हो।`,
            `${name} bought ${rs(paise(amount))} of goods. Shall I write it as udhaar? If they paid, tell me the items, like "sold 2 Maggi to ${name}", so the stock goes down too.`,
          ),
          options: [{ label: pick(lang, "उधार लिखो", "Write as udhaar"), say: pick(lang, `${name} ke khaate mein ${amount} rupaye udhaar likh do`, `Write ${amount} rupees of udhaar for ${name}`) }],
        },
      };
    }
    return saleSuggestions(lang);
  }
  // "20 ka chawal": one item with no quantity and a single amount said → that amount buys it.
  const items =
    intent.items.length === 1 && intent.items[0].quantity == null && intent.items[0].total_rupees == null && intent.amount_rupees
      ? [{ ...intent.items[0], total_rupees: intent.amount_rupees }]
      : intent.items;
  const r = await resolveItems(items, catalog, lang, text);
  if (!r.ok) return { reply: r.reply };

  const lines: SaleLine[] = [];
  const known: { name: string; unit: Unit; quantity: number; priceRupees?: number }[] = [];
  const said = intent.payment_method ?? saidMethod(text);
  const tail = { method: said, customer: intent.customer };
  for (const { product, item } of r.lines) {
    const unit = product.unit as Unit;
    const unpriced = product.sellingPricePaise <= 0;
    let quantity = item.quantity != null ? toProductUnit(item.quantity, item.unit, unit) : null;
    let unitPricePaise = item.price_rupees ? paise(item.price_rupees) : product.sellingPricePaise;
    if (quantity == null && item.total_rupees && !unpriced) {
      // "20 ka chawal": the quantity that money buys at the shop's price.
      const q = item.total_rupees * 100 / product.sellingPricePaise;
      quantity = unit === "kg" || unit === "litre" ? roundQty(q) : Math.max(1, Math.round(q));
    } else if (quantity != null && item.total_rupees && !item.price_rupees) {
      unitPricePaise = Math.round(paise(item.total_rupees) / quantity);
    }
    // Everything a bill needs, the way the form needs it: how many, and at what price.
    if (quantity == null) return askQuantity(lang, product, known, tail);
    quantity = roundQty(quantity);
    if (quantity <= 0) return { reply: { reply: pick(lang, `${spoken(product.name)} की मात्रा समझ नहीं आई।`, `I didn't catch how much ${spoken(product.name)}.`) } };
    if (unitPricePaise <= 0) return askPrice(lang, product, quantity, known, tail);
    const already = lines.filter((l) => l.productId === product.id).reduce((s, l) => s + l.quantity, 0);
    if (quantity + already > product.quantity) {
      const have = qty(lang, product.quantity, unit);
      return {
        reply: {
          reply: pick(lang, `${spoken(product.name)} सिर्फ़ ${have} बचा है, ${qty(lang, quantity + already, unit)} नहीं बेच सकते। अगर स्टॉक गलत है तो बोलिए "${spoken(product.name)} असल में इतना है"।`, `Only ${have} of ${spoken(product.name)} left, so I can't sell ${qty(lang, quantity + already, unit)}. If the stock is wrong, say "${spoken(product.name)} is actually this much".`),
        },
      };
    }
    lines.push({ productId: product.id, name: product.name, unit, quantity, unitPricePaise, stockAfter: roundQty(product.quantity - quantity - already), minStock: product.minStock });
    known.push({ name: product.name, unit, quantity, ...(unpriced ? { priceRupees: unitPricePaise / 100 } : {}) });
  }

  const customer = pickCustomer(intent.customer, catalog, lang, text);
  if (customer.kind === "ask") return { reply: customer.reply };
  const bill = priceBill(lines, "cash");
  let method: "cash" | "upi" | "credit" | "mixed" | null = intent.payment_method ?? saidMethod(text);
  let paidPaise: number | null = null;
  if (intent.paid_rupees != null && paise(intent.paid_rupees) < bill.totalPaise) {
    paidPaise = paise(intent.paid_rupees);
    method = paidPaise > 0 ? "mixed" : "credit";
  }
  const customerLabel = customer.kind === "none" ? null : customer.name;
  const billPhrase = (m: string) => salePhrase(known, { method: m, customer: customerLabel });
  if (!method) {
    // Like the bill form: cash, UPI or udhaar has to be chosen, never assumed.
    return {
      reply: {
        reply: pick(
          lang,
          `${lines.map((l) => `${qty(lang, l.quantity, l.unit)} ${spoken(l.name)}`).join(", ")}: कुल ${rs(bill.totalPaise)}। भुगतान कैसे मिला: नकद, UPI या उधार?`,
          `${lines.map((l) => `${qty(lang, l.quantity, l.unit)} ${spoken(l.name)}`).join(", ")}: total ${rs(bill.totalPaise)}. How was it paid: cash, UPI or credit (udhaar)?`,
        ),
        options: [
          { label: pick(lang, "नकद", "Cash"), say: billPhrase("cash") },
          { label: "UPI", say: billPhrase("upi") },
          { label: pick(lang, "उधार", "Credit (udhaar)"), say: billPhrase("credit") },
        ],
      },
    };
  }
  const needsCustomer = method === "credit" || method === "mixed";
  if (needsCustomer && customer.kind === "none") {
    return { reply: { reply: pick(lang, "उधार किसके नाम लिखूँ? ग्राहक का नाम बोलिए।", "Whose credit is this? Tell me the customer's name.") } };
  }
  // Credit needs someone to call for the money: a mobile number, new customer or old.
  let newCustomerPhone: string | null = null;
  let setPhone: string | null = null;
  if (needsCustomer && customer.kind === "new") {
    newCustomerPhone = phoneIn(intent, text);
    if (!newCustomerPhone) return { reply: askPhone(lang, customer.name, intent.phone ? "invalid" : "new") };
  } else if (needsCustomer && customer.kind === "found" && !(await savedPhone(customer.id))) {
    setPhone = phoneIn(intent, text);
    if (!setPhone) return { reply: askPhone(lang, customer.name, intent.phone ? "invalid" : "saved-none") };
  }
  const customerId = customer.kind === "found" ? customer.id : null;
  const newCustomer = customer.kind === "new" && needsCustomer ? customer.name : null;
  const customerName = customer.kind === "found" ? customer.name : newCustomer;
  const priced = priceBill(lines, method, paidPaise ?? undefined);

  const list = lines.map((l) => `${qty(lang, l.quantity, l.unit)} ${spoken(l.name)} ${rs(lineTotalPaise(l.quantity, l.unitPricePaise))}`).join(", ");
  const payText =
    method === "cash"
      ? pick(lang, "नकद में", "paid in cash")
      : method === "upi"
        ? pick(lang, "UPI से", "paid by UPI")
        : method === "credit"
          ? pick(lang, `${customerName} के उधार में`, `on credit for ${customerName}`)
          : pick(lang, `${rs(priced.paidPaise)} अभी मिले, ${rs(priced.outstandingPaise)} ${customerName} के उधार में`, `${rs(priced.paidPaise)} paid now, ${rs(priced.outstandingPaise)} on credit for ${customerName}`);
  const newNote = newCustomer ? pick(lang, ` ${newCustomer} नए ग्राहक हैं, उन्हें भी जोड़ दूँगा।`, ` ${newCustomer} is a new customer; I'll add them too.`) : "";
  const action: Action = { type: "sale", lang, customerId, newCustomer, customerName, items: lines, method, paidPaise, newCustomerPhone, setPhone };
  const card: Card = {
    title: pick(lang, "नया बिल", "New bill"),
    rows: [
      ...lines.map((l) => ({ label: `${spoken(l.name)} × ${qty(lang, l.quantity, l.unit)}`, value: rs(lineTotalPaise(l.quantity, l.unitPricePaise)) })),
      { label: pick(lang, "कुल", "Total"), value: rs(priced.totalPaise), tone: "green" as const },
      { label: pick(lang, "भुगतान", "Payment"), value: method === "cash" ? pick(lang, "नकद", "Cash") : method === "upi" ? "UPI" : method === "credit" ? pick(lang, "उधार", "Credit") : pick(lang, "आंशिक उधार", "Part credit"), tone: needsCustomer ? ("amber" as const) : undefined },
      ...(customerName ? [{ label: pick(lang, "ग्राहक", "Customer"), value: customerName + (newCustomer ? pick(lang, " (नया)", " (new)") : "") }] : []),
    ],
  };
  return {
    action,
    preview: { reply: pick(lang, `बिल: ${list}। कुल ${rs(priced.totalPaise)}, ${payText}।${newNote} ${SAVE_Q(lang)}`, `Bill: ${list}. Total ${rs(priced.totalPaise)}, ${payText}.${newNote} ${SAVE_Q(lang)}`), card },
  };
}

const EXPENSE_LABEL: Record<ExpenseCategory, [string, string]> = {
  rent: ["किराया", "Rent"],
  electricity: ["बिजली", "Electricity"],
  salary: ["तनख़्वाह", "Salary"],
  transport: ["ट्रांसपोर्ट", "Transport"],
  delivery: ["डिलीवरी", "Delivery"],
  packaging: ["पैकेजिंग", "Packaging"],
  maintenance: ["मरम्मत", "Repairs"],
  other: ["दूसरा खर्च", "Other"],
};
const expenseName = (lang: Lang, c: ExpenseCategory) => pick(lang, EXPENSE_LABEL[c][0], EXPENSE_LABEL[c][1]);

/** A cost being recorded: asks for the category, amount and how it was paid, one missing thing at a time. */
/** "Ghar ke liye 2000 nikale": money the owner took out of the drawer (or bank) for himself. It lowers cash but is not a shop cost. */
async function draftWithdrawal(intent: Intent): Promise<Draft> {
  const lang = intent.language;
  if (!intent.amount_rupees) return { reply: { reply: pick(lang, "कितने रुपये निकाले?", "How much did you take out?") } };
  const amountPaise = paise(intent.amount_rupees);
  const account = intent.payment_method === "upi" ? "bank" : "cash";
  const pos = await getCashPosition(clockNow(), 7);
  const have = account === "bank" ? pos.bankPaise : pos.cashPaise;
  const where = account === "bank" ? pick(lang, "बैंक", "the bank") : pick(lang, "गल्ले", "the drawer");
  const over = amountPaise > have ? pick(lang, ` ध्यान दीजिए: ${where} में अभी सिर्फ़ ${inr(Math.max(have, 0))} है।`, ` Note: ${where} holds only ${inr(Math.max(have, 0))}.`) : "";
  return {
    action: { type: "withdrawal", lang, amountPaise, account },
    preview: {
      reply: pick(lang, `घर के लिए ${where} से ${inr(amountPaise)} निकाले लिखूँ? ${where} का पैसा ${inr(have)} से ${inr(have - amountPaise)} हो जाएगा।${over} ${SAVE_Q(lang)}`, `Record ${inr(amountPaise)} taken out of ${where} for yourself? It goes from ${inr(have)} to ${inr(have - amountPaise)}.${over} ${SAVE_Q(lang)}`),
      card: { title: pick(lang, "घर के लिए निकाला", "Owner's withdrawal"), rows: [{ label: pick(lang, "रकम", "Amount"), value: inr(amountPaise), tone: "red" }, { label: pick(lang, "कहाँ से", "From"), value: account === "bank" ? pick(lang, "बैंक / UPI", "Bank / UPI") : pick(lang, "गल्ला (नकद)", "Drawer (cash)") }, { label: pick(lang, "उसके बाद", "Left there"), value: inr(have - amountPaise), tone: have - amountPaise < 0 ? "red" : "amber" }] },
    },
  };
}

async function draftExpense(intent: Intent): Promise<Draft> {
  const lang = intent.language;
  const category = intent.expense_category;
  const amount = intent.amount_rupees ?? (intent.items.reduce((s, i) => s + (i.total_rupees ?? 0), 0) || null);
  const method: "cash" | "upi" | null = intent.payment_method === "upi" ? "upi" : intent.payment_method === "cash" ? "cash" : null;
  // Self-contained sentences for the buttons, so a tap carries everything already said.
  const say = (c: ExpenseCategory | null, a: number | null, m: "cash" | "upi" | null) =>
    `I spent ${a ? `${a} rupees` : "money"}${c ? ` on ${c}` : ""}${m ? ` by ${m === "upi" ? "UPI" : "cash"}` : ""}`;
  if (!category) {
    return {
      reply: {
        reply: pick(lang, "यह खर्च किस चीज़ का था? नीचे से चुनिए या बोलिए।", "What was this expense for? Pick one below or say it."),
        options: EXPENSE_CATEGORIES.map((c) => ({ label: expenseName(lang, c), say: say(c, amount, method) })),
      },
    };
  }
  if (!amount || amount <= 0) return { reply: { reply: pick(lang, `${expenseName(lang, category)} का खर्च कितने रुपये का था?`, `How much was the ${expenseName(lang, category).toLowerCase()} expense?`) } };
  if (!method) {
    return {
      reply: {
        reply: pick(lang, `${rs(paise(amount))} का ${expenseName(lang, category)} खर्च: नकद दिया या UPI से?`, `${rs(paise(amount))} for ${expenseName(lang, category).toLowerCase()}: paid in cash or by UPI?`),
        options: [
          { label: pick(lang, "नकद", "Cash"), say: say(category, amount, "cash") },
          { label: "UPI", say: say(category, amount, "upi") },
        ],
      },
    };
  }
  const amountPaise = paise(amount);
  const month = istRange("month");
  const so = (await getExpenseBreakdown(month.start, month.end)).find((x) => x.category === category)?.totalPaise ?? 0;
  const note = intent.note?.trim() || null;
  const how = method === "upi" ? "UPI" : pick(lang, "नकद", "cash");
  return {
    action: { type: "expense", lang, category, amountPaise, method, note },
    preview: {
      reply: pick(
        lang,
        `${expenseName(lang, category)} का ${rs(amountPaise)} खर्च, ${how} से, लिख दूँ? इस महीने अब तक ${rs(so)} हुआ है। ${SAVE_Q(lang)}`,
        `Record ${rs(amountPaise)} for ${expenseName(lang, category).toLowerCase()}, paid by ${how}? So far this month: ${rs(so)}. ${SAVE_Q(lang)}`,
      ),
      card: {
        title: pick(lang, "नया खर्च", "New expense"),
        rows: [
          { label: pick(lang, "किस चीज़ का", "Category"), value: expenseName(lang, category) },
          { label: pick(lang, "रकम", "Amount"), value: rs(amountPaise), tone: "red" as const },
          { label: pick(lang, "भुगतान", "Paid by"), value: method === "upi" ? "UPI" : pick(lang, "नकद", "Cash") },
          ...(note ? [{ label: pick(lang, "नोट", "Note"), value: note }] : []),
          { label: pick(lang, "इस महीने अब तक", "This month so far"), value: rs(so) },
        ],
      },
    },
  };
}

async function draftCredit(intent: Intent, catalog: Catalog, text: string): Promise<Draft> {
  const lang = intent.language;
  const customer = pickCustomer(intent.customer, catalog, lang, text);
  if (customer.kind === "ask") return { reply: customer.reply };
  if (customer.kind === "none") return { reply: { reply: pick(lang, "उधार किसके नाम लिखूँ?", "Whose account should I write this credit under?") } };
  const amount = intent.amount_rupees ?? intent.items.reduce((s, i) => s + (i.total_rupees ?? 0), 0);
  if (!amount || amount <= 0) return { reply: { reply: pick(lang, `${customer.name} के नाम कितने रुपये का उधार लिखूँ?`, `How much credit should I write for ${customer.name}?`) } };
  const amountPaise = paise(amount);
  const db = await getDb();
  const before = customer.kind === "found" ? await getCustomerBalance(db, customer.id) : 0;
  let newCustomerPhone: string | null = null;
  let setPhone: string | null = null;
  if (customer.kind === "new") {
    newCustomerPhone = phoneIn(intent, text);
    if (!newCustomerPhone) return { reply: askPhone(lang, customer.name, intent.phone ? "invalid" : "new") };
  } else if (!(await savedPhone(customer.id))) {
    setPhone = phoneIn(intent, text);
    if (!setPhone) return { reply: askPhone(lang, customer.name, intent.phone ? "invalid" : "saved-none") };
  }
  const action: Action = { type: "credit", lang, customerId: customer.kind === "found" ? customer.id : null, newCustomer: customer.kind === "new" ? customer.name : null, newCustomerPhone, setPhone, customerName: customer.name, amountPaise };
  const reply =
    customer.kind === "new"
      ? pick(lang, `${customer.name} नए ग्राहक हैं। उन्हें जोड़कर ${rs(amountPaise)} उधार लिखूँ?`, `${customer.name} is a new customer. Add them and write ${rs(amountPaise)} of credit?`)
      : pick(lang, `${customer.name} के खाते में ${rs(amountPaise)} उधार लिखूँ? बकाया ${rs(before)} से बढ़कर ${rs(before + amountPaise)} हो जाएगा।`, `Write ${rs(amountPaise)} of credit for ${customer.name}? Their balance goes from ${rs(before)} to ${rs(before + amountPaise)}.`);
  return {
    action,
    preview: {
      reply,
      card: {
        title: pick(lang, "उधार", "Credit"),
        rows: [
          { label: pick(lang, "ग्राहक", "Customer"), value: customer.name + (customer.kind === "new" ? pick(lang, " (नया)", " (new)") : "") },
          { label: pick(lang, "उधार", "Credit"), value: rs(amountPaise), tone: "amber" },
          { label: pick(lang, "नया बकाया", "New balance"), value: rs(before + amountPaise) },
        ],
      },
    },
  };
}

async function draftPayment(intent: Intent, catalog: Catalog, text: string): Promise<Draft> {
  const lang = intent.language;
  if (!intent.customer) return { reply: { reply: pick(lang, "किसने पैसे दिए? ग्राहक का नाम बोलिए।", "Who paid? Tell me the customer's name.") } };
  const m = resolve(intent.customer, catalog.customers);
  if (m.status === "ambiguous") return { reply: whichOne(lang, intent.customer, m.options, text, "customer") };
  if (m.status === "none") {
    const guess = m.suggestions[0];
    return {
      reply: {
        reply: pick(lang, `"${intent.customer}" का कोई खाता नहीं मिला।${guess ? ` क्या आपका मतलब ${guess.name} था?` : ""}`, `No account found for "${intent.customer}".${guess ? ` Did you mean ${guess.name}?` : ""}`),
        options: guess ? [{ label: guess.name, say: withName(text, intent.customer, guess.name) }] : undefined,
      },
    };
  }
  const db = await getDb();
  const balance = await getCustomerBalance(db, m.entry.id);
  const name = m.entry.name;
  const amountPaise = intent.amount_rupees ? paise(intent.amount_rupees) : balance; // "udhaar chuka diya" = the whole balance
  if (amountPaise <= 0) return { reply: { reply: pick(lang, `${name} का कोई उधार बाकी नहीं है। कितने रुपये मिले?`, `${name} has no credit pending. How much did they pay?`) } };
  const method = intent.payment_method === "upi" ? "upi" : "cash";
  const advance = amountPaise > balance;
  const after = balance - amountPaise;
  const action: Action = { type: "payment", lang, customerId: m.entry.id, customerName: name, amountPaise, method, allowAdvance: advance };
  const how = method === "upi" ? "UPI" : "cash";
  const howHi = method === "upi" ? "UPI" : "नकद";
  // "Udhaar wapis diya" with no amount is taken as the whole balance; part of it is one tap away.
  const whole = !intent.amount_rupees && !advance;
  const options: Option[] | undefined = whole ? partOptions(lang, balance, (r) => pick(lang, `${name} ne ${r} rupaye ${how} diye`, `${name} paid ${r} rupees by ${how}`), pick(lang, `${name} ne `, `${name} paid `)) : undefined;
  const reply = (whole ? pick(lang, `पूरा उधार मान रहा हूँ। कम दिए हों तो रकम बोलिए। `, `Taking it as the full udhaar. If they paid less, say the amount. `) : "") + (advance && balance <= 0
    ? pick(lang, `${name} का कोई उधार बाकी नहीं है। ${inr(amountPaise)} लेने पर पूरा एडवांस जमा होगा। अगर उन्होंने सामान लिया था तो "${name} ko … becha" बोलिए। ${SAVE_Q(lang)}`, `${name} owes nothing, so ${inr(amountPaise)} would be held as advance. If they bought goods, say "sold … to ${name}" instead. ${SAVE_Q(lang)}`)
    : advance
    ? pick(lang, `${name} का सिर्फ़ ${inr(Math.max(balance, 0))} उधार बाकी है। ${inr(amountPaise)} लेने पर ${inr(-after)} एडवांस जमा हो जाएगा। ${SAVE_Q(lang)}`, `${name} owes only ${inr(Math.max(balance, 0))}. Taking ${inr(amountPaise)} leaves ${inr(-after)} as advance. ${SAVE_Q(lang)}`)
    : pick(lang, `${name} से ${inr(amountPaise)} ${howHi} मिले। बाकी उधार ${inr(balance)} से ${inr(after)} हो जाएगा। ${SAVE_Q(lang)}`, `${inr(amountPaise)} received from ${name} by ${how}. Their udhaar goes from ${inr(balance)} to ${inr(after)}. ${SAVE_Q(lang)}`));
  return {
    action,
    preview: {
      reply,
      options,
      card: {
        title: pick(lang, "भुगतान मिला", "Payment received"),
        rows: [
          { label: pick(lang, "ग्राहक", "Customer"), value: name },
          { label: pick(lang, "मिला", "Received"), value: `${inr(amountPaise)} (${pick(lang, howHi, how)})`, tone: "green" },
          { label: pick(lang, "बाकी उधार", "Credit left"), value: after >= 0 ? inr(after) : pick(lang, `${inr(-after)} अग्रिम`, `${inr(-after)} advance`), tone: after > 0 ? "amber" : "green" },
        ],
      },
    },
  };
}

/** Words that mean "everything they owed": a payment with no amount is only taken as the full balance when one of these was said. */
const PAID_IN_FULL = /\b(chuk\w*|clear|poora|pura|sab|saara|sara|hisaab|hisab|settle\w*|full|whole|all)\b/;

/**
 * Several customers paying back in one message. Every one is checked before anything is drafted (a name that is
 * unclear or an amount not said stops the whole entry with a question), and all are saved or none.
 */
async function draftPayments(intent: Intent, catalog: Catalog, text: string): Promise<Draft> {
  const lang = intent.language;
  const db = await getDb();
  const t = normalize(text);
  const lines: { customerId: string; customerName: string; amountPaise: number; method: "cash" | "upi"; allowAdvance: boolean; balance: number }[] = [];
  for (const p of intent.payments) {
    const m = resolve(p.customer, catalog.customers);
    if (m.status === "ambiguous") return { reply: whichOne(lang, p.customer, m.options, text, "customer") };
    if (m.status === "none") {
      const guess = m.suggestions[0];
      return {
        reply: {
          reply: pick(lang, `"${p.customer}" का कोई खाता नहीं मिला।${guess ? ` क्या आपका मतलब ${guess.name} था?` : ""}`, `No account found for "${p.customer}".${guess ? ` Did you mean ${guess.name}?` : ""}`),
          options: guess ? [{ label: guess.name, say: withName(text, p.customer, guess.name) }] : undefined,
        },
      };
    }
    if (lines.some((l) => l.customerId === m.entry.id)) continue; // the same person said twice
    const name = m.entry.name;
    const balance = await getCustomerBalance(db, m.entry.id);
    if (!p.amount_rupees && !PAID_IN_FULL.test(t)) return { reply: { reply: pick(lang, `${name} ने कितने रुपये दिए?`, `How much did ${name} pay?`) } };
    const amountPaise = p.amount_rupees ? paise(p.amount_rupees) : balance;
    if (amountPaise <= 0) return { reply: { reply: pick(lang, `${name} का कोई उधार बाकी नहीं है। कितने रुपये मिले?`, `${name} has no credit pending. How much did they pay?`) } };
    lines.push({ customerId: m.entry.id, customerName: name, amountPaise, method: p.payment_method === "upi" || intent.payment_method === "upi" ? "upi" : "cash", allowAdvance: amountPaise > balance, balance });
  }
  if (lines.length === 1) return draftPayment({ ...intent, customer: lines[0].customerName, amount_rupees: intent.payments[0].amount_rupees, payments: [] }, catalog, text);
  const total = lines.reduce((s, l) => s + l.amountPaise, 0);
  const advance = lines.filter((l) => l.allowAdvance);
  const list = lines.map((l) => `${l.customerName} ${inr(l.amountPaise)}`).join(", ");
  return {
    action: { type: "payments", lang, lines: lines.map((l) => ({ customerId: l.customerId, customerName: l.customerName, amountPaise: l.amountPaise, method: l.method, allowAdvance: l.allowAdvance })) },
    preview: {
      reply: pick(lang, `${lines.length} लोगों से कुल ${inr(total)} मिले: ${list}।${advance.length ? ` ${advance.map((l) => l.customerName).join(", ")} का उधार इससे कम है, बाकी एडवांस जमा होगा।` : ""} ${SAVE_Q(lang)}`, `${inr(total)} received from ${lines.length} customers: ${list}.${advance.length ? ` ${advance.map((l) => l.customerName).join(", ")} owe less than this, so the rest is held as advance.` : ""} ${SAVE_Q(lang)}`),
      card: {
        title: pick(lang, `${lines.length} भुगतान मिले`, `${lines.length} payments received`),
        rows: [
          ...lines.map((l) => {
            const left = l.balance - l.amountPaise;
            return { label: l.customerName, value: `${inr(l.amountPaise)} → ${left > 0 ? pick(lang, `${inr(left)} बाकी`, `${inr(left)} left`) : left < 0 ? pick(lang, `${inr(-left)} अग्रिम`, `${inr(-left)} advance`) : pick(lang, "पूरा चुका", "cleared")}`, tone: left > 0 ? ("amber" as const) : ("green" as const) };
          }),
          { label: pick(lang, "कुल मिला", "Total received"), value: inr(total), tone: "green" as const },
        ],
      },
    },
  };
}

async function draftStockIn(intent: Intent, catalog: Catalog, text: string): Promise<Draft> {
  const lang = intent.language;
  if (!intent.items.length) return { reply: { reply: pick(lang, "क्या आया? सामान और मात्रा बोलिए, जैसे: 20 किलो चीनी आई।", "What came in? Say the items and quantities, like: 20 kg sugar arrived.") } };
  const missing = intent.items.find((i) => i.quantity == null);
  if (missing) return { reply: { reply: pick(lang, `${missing.name} कितना आया?`, `How much ${missing.name} came in?`) } };
  const r = await resolveItems(intent.items, catalog, lang, text);
  if (!r.ok) return { reply: r.reply };

  let supplierId: string | null = null;
  let supplierName: string | null = null;
  let supplierNote = "";
  if (intent.supplier) {
    const s = resolve(intent.supplier, catalog.suppliers);
    if (s.status === "found") [supplierId, supplierName] = [s.entry.id, s.entry.name];
    else supplierNote = pick(lang, ` "${intent.supplier}" नाम का सप्लायर नहीं मिला, इसलिए हर सामान के अपने सप्लायर के नाम लिखूँगा।`, ` I couldn't find a supplier called "${intent.supplier}", so each item goes under its usual supplier.`);
  }
  const lines: StockLine[] = r.lines.map(({ product, item }) => {
    const unit = product.unit as Unit;
    const quantity = roundQty(toProductUnit(item.quantity!, item.unit, unit));
    const unitCostPaise = item.cost_rupees ? paise(item.cost_rupees) : item.total_rupees ? Math.round(paise(item.total_rupees) / quantity) : product.purchasePricePaise;
    return { productId: product.id, name: product.name, unit, quantity, unitCostPaise, oldCostPaise: product.purchasePricePaise, supplierId: supplierId ?? product.supplierId, stockAfter: roundQty(product.quantity + quantity) };
  });
  if (lines.some((l) => l.quantity <= 0)) return { reply: { reply: pick(lang, "मात्रा समझ नहीं आई, दोबारा बोलिए।", "I didn't catch the quantity; please say it again.") } };
  const totalPaise = lines.reduce((s, l) => s + lineTotalPaise(l.quantity, l.unitCostPaise), 0);
  // Paid now: as said; "cash/UPI mein diya" = all of it; otherwise the supplier's usual terms.
  const said = intent.payment_method;
  const dueInDays = intent.due_in_days != null && intent.due_in_days >= 0 ? Math.round(intent.due_in_days) : null;
  // "10 din baad denge": nothing paid now, even to a supplier who is usually paid on delivery.
  const paidPaise = said === "credit" ? 0 : intent.paid_rupees != null ? Math.min(paise(intent.paid_rupees), totalPaise) : said === "cash" || said === "upi" ? totalPaise : dueInDays != null ? 0 : null;
  const supplierIds = [...new Set(lines.map((l) => l.supplierId).filter((x): x is string => !!x))];
  const db = await getDb();
  const terms = supplierIds.length ? await db.select({ id: schema.suppliers.id, name: schema.suppliers.name, creditDays: schema.suppliers.creditDays }).from(schema.suppliers).where(inArray(schema.suppliers.id, supplierIds)) : [];
  const main = terms.find((t) => t.id === (supplierId ?? supplierIds[0]));
  const updateCost = lines.some((l) => l.unitCostPaise !== l.oldCostPaise);
  const action: Action = { type: "stock_in", lang, supplierName: supplierName ?? main?.name ?? null, items: lines, paidPaise, method: said === "upi" ? "upi" : "cash", updateCost, dueInDays };

  const list = lines.map((l) => `${qty(lang, l.quantity, l.unit)} ${spoken(l.name)}`).join(", ");
  const from = action.supplierName ? pick(lang, `, ${action.supplierName} से`, ` from ${action.supplierName}`) : "";
  const credit = dueInDays ?? main?.creditDays ?? 0;
  const due = new Date(clockNow().getTime() + credit * 86_400_000).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
  const payText =
    paidPaise == null || (paidPaise === 0 && dueInDays != null)
      ? credit > 0
        ? pick(lang, `${credit} दिन का उधार, ${due} तक देना है`, `on ${credit} days' credit, due by ${due}`)
        : pick(lang, "पूरा पैसा दिया", "paid in full")
      : paidPaise >= totalPaise
        ? pick(lang, `पूरा पैसा ${said === "upi" ? "UPI से" : "नकद में"} दिया`, `paid in full by ${said === "upi" ? "UPI" : "cash"}`)
        : paidPaise === 0 ? pick(lang, `${rs(totalPaise)} सप्लायर को देना बाकी`, `${rs(totalPaise)} owed to the supplier`) : pick(lang, `${rs(paidPaise)} दिए, ${rs(totalPaise - paidPaise)} बाकी`, `${rs(paidPaise)} paid, ${rs(totalPaise - paidPaise)} owed`);
  const costNote = lines
    .filter((l) => l.unitCostPaise !== l.oldCostPaise)
    .map((l) => pick(lang, ` ${spoken(l.name)} का खरीद दाम ${rs(l.oldCostPaise)} से ${rs(l.unitCostPaise)} हो जाएगा।`, ` ${spoken(l.name)}'s buying price changes from ${rs(l.oldCostPaise)} to ${rs(l.unitCostPaise)}.`))
    .join("");
  return {
    action,
    preview: {
      reply: pick(lang, `स्टॉक आया: ${list}${from}। कुल ${rs(totalPaise)}, ${payText}।${costNote}${supplierNote} ${SAVE_Q(lang)}`, `Stock in: ${list}${from}. Total ${rs(totalPaise)}, ${payText}.${costNote}${supplierNote} ${SAVE_Q(lang)}`),
      card: {
        title: pick(lang, "स्टॉक आया", "Stock received"),
        rows: [
          ...lines.map((l) => ({ label: spoken(l.name), value: `+${qty(lang, l.quantity, l.unit)} → ${qty(lang, l.stockAfter, l.unit)}`, tone: "green" as const })),
          { label: pick(lang, "कुल खरीद", "Total cost"), value: rs(totalPaise) },
          ...(action.supplierName ? [{ label: pick(lang, "सप्लायर", "Supplier"), value: action.supplierName }] : []),
          ...((paidPaise == null || (paidPaise === 0 && dueInDays != null)) && credit > 0 ? [{ label: pick(lang, "देना है", "Due"), value: due, tone: "amber" as const }] : []),
        ],
      },
    },
  };
}

async function draftAdjust(intent: Intent, catalog: Catalog, text: string): Promise<Draft> {
  const lang = intent.language;
  if (!intent.items.length || intent.items.some((i) => i.quantity == null)) return { reply: { reply: pick(lang, "किस चीज़ का स्टॉक और कितना? जैसे: 2 अंडे टूट गए, या मैगी असल में 10 है।", "Which item and how much? For example: 2 eggs broke, or Maggi is actually 10.") } };
  const r = await resolveItems(intent.items, catalog, lang, text);
  if (!r.ok) return { reply: r.reply };
  const mode = intent.stock_change ?? "reduce";
  const lines: AdjustLine[] = [];
  for (const { product, item } of r.lines) {
    const unit = product.unit as Unit;
    const quantity = roundQty(toProductUnit(item.quantity!, item.unit, unit));
    const stockAfter = mode === "set" ? quantity : mode === "increase" ? roundQty(product.quantity + quantity) : roundQty(product.quantity - quantity);
    if (stockAfter < 0) return { reply: { reply: pick(lang, `${spoken(product.name)} सिर्फ़ ${qty(lang, product.quantity, unit)} है, ${qty(lang, quantity, unit)} कम नहीं कर सकते।`, `Only ${qty(lang, product.quantity, unit)} of ${spoken(product.name)} is in stock; can't remove ${qty(lang, quantity, unit)}.`) } };
    lines.push({ productId: product.id, name: product.name, unit, mode, quantity, current: product.quantity, stockAfter });
  }
  const list = lines.map((l) => pick(lang, `${spoken(l.name)} ${qty(lang, l.current, l.unit)} से ${qty(lang, l.stockAfter, l.unit)}`, `${spoken(l.name)} from ${qty(lang, l.current, l.unit)} to ${qty(lang, l.stockAfter, l.unit)}`)).join(", ");
  return {
    action: { type: "adjust", lang, items: lines },
    preview: {
      reply: pick(lang, `स्टॉक ठीक करूँ: ${list}? ${SAVE_Q(lang)}`, `Correct the stock: ${list}? ${SAVE_Q(lang)}`),
      card: { title: pick(lang, "स्टॉक सुधार", "Stock correction"), rows: lines.map((l) => ({ label: spoken(l.name), value: `${qty(lang, l.current, l.unit)} → ${qty(lang, l.stockAfter, l.unit)}`, tone: l.stockAfter < l.current ? ("amber" as const) : ("green" as const) })) },
    },
  };
}

function draftCustomer(intent: Intent, catalog: Catalog, text: string): Draft {
  const lang = intent.language;
  const name = intent.customer?.trim().replace(/\b\w/g, (c) => c.toUpperCase());
  if (!name) return { reply: { reply: pick(lang, "नए ग्राहक का नाम बोलिए।", "What's the new customer's name?") } };
  const exact = catalog.customers.find((c) => normalize(c.name) === normalize(name));
  if (exact) return { reply: { reply: pick(lang, `${exact.name} पहले से आपके ग्राहकों में हैं।`, `${exact.name} is already one of your customers.`) } };
  const similar = resolve(name, catalog.customers);
  const note = similar.status === "found" ? pick(lang, ` (ध्यान दें: ${similar.entry.name} पहले से हैं।)`, ` (Note: ${similar.entry.name} already exists.)`) : "";
  // Like the customer form: a name and a valid mobile number, both required.
  const phone = phoneIn(intent, text);
  if (!phone) return { reply: askPhone(lang, name, intent.phone ? "invalid" : "new") };
  return {
    action: { type: "customer", lang, name, phone },
    preview: {
      reply: pick(lang, `नया ग्राहक जोड़ दूँ: ${name}${phone ? `, फ़ोन ${phone}` : ""}?${note}`, `Add a new customer: ${name}${phone ? `, phone ${phone}` : ""}?${note}`),
      card: { title: pick(lang, "नया ग्राहक", "New customer"), rows: [{ label: pick(lang, "नाम", "Name"), value: name }, ...(phone ? [{ label: pick(lang, "फ़ोन", "Phone"), value: phone }] : [])] },
    },
  };
}

const UNIT_FROM_SAID: Record<string, Unit> = { kg: "kg", kilo: "kg", gram: "kg", g: "kg", litre: "litre", liter: "litre", ml: "litre", l: "litre", packet: "packet", piece: "piece", bottle: "bottle", dozen: "dozen", darjan: "dozen" };

function draftProduct(intent: Intent, catalog: Catalog): Draft {
  const lang = intent.language;
  const item = intent.items[0] ?? (intent.products[0] ? { name: intent.products[0], quantity: null, unit: null, price_rupees: null, cost_rupees: null, total_rupees: null } : null);
  if (!item) return { reply: { reply: pick(lang, "नए सामान का नाम, इकाई और दाम बोलिए। जैसे: नया प्रोडक्ट पेप्सी 500 मिली, बोतल, 40 रुपये।", "Tell me the new product's name, unit and price. For example: new product Pepsi 500ml, bottle, 40 rupees.") } };
  const name = item.name.trim().replace(/\b\w/g, (c) => c.toUpperCase());
  const exact = resolve(name, catalog.products);
  if (exact.status === "found" && normalize(exact.entry.name) === normalize(name)) return { reply: { reply: pick(lang, `${exact.entry.name} पहले से स्टॉक में है।`, `${exact.entry.name} is already in your stock.`) } };
  const price = item.price_rupees ?? item.total_rupees;
  if (!price) return { reply: { reply: pick(lang, `${name} कितने में बेचते हैं? बेचने का दाम बोलिए।`, `What do you sell ${name} for? Tell me the selling price.`) } };
  const unit = UNIT_FROM_SAID[(item.unit ?? "").toLowerCase()] ?? "packet";
  const sellingPricePaise = paise(price);
  const costGuessed = !item.cost_rupees;
  const purchasePricePaise = item.cost_rupees ? paise(item.cost_rupees) : Math.round(sellingPricePaise * 0.85);
  const openingQty = item.quantity ? roundQty(toProductUnit(item.quantity, item.unit, unit)) : 0;
  const minStock = unit === "kg" || unit === "litre" ? 5 : 6;
  const guessNote = costGuessed ? pick(lang, ` खरीद दाम नहीं बताया, इसलिए ${rs(purchasePricePaise)} मान रहा हूँ।`, ` You didn't say the buying price, so I'm using ${rs(purchasePricePaise)}.`) : "";
  return {
    action: { type: "product", lang, name, unit, sellingPricePaise, purchasePricePaise, costGuessed, openingQty, minStock },
    preview: {
      reply: pick(lang, `नया सामान जोड़ दूँ: ${name}, ${rs(sellingPricePaise)} प्रति ${qty(lang, 1, unit).replace(/^1 /, "")}${openingQty ? `, स्टॉक ${qty(lang, openingQty, unit)}` : ""}?${guessNote}`, `Add a new product: ${name}, ${rs(sellingPricePaise)} per ${qty(lang, 1, unit).replace(/^1 /, "")}${openingQty ? `, ${qty(lang, openingQty, unit)} in stock` : ""}?${guessNote}`),
      card: {
        title: pick(lang, "नया सामान", "New product"),
        rows: [
          { label: pick(lang, "नाम", "Name"), value: name },
          { label: pick(lang, "बेचने का दाम", "Selling price"), value: rs(sellingPricePaise), tone: "green" },
          { label: pick(lang, "खरीद दाम", "Buying price"), value: rs(purchasePricePaise) + (costGuessed ? pick(lang, " (अनुमान)", " (estimate)") : "") },
          { label: pick(lang, "शुरुआती स्टॉक", "Opening stock"), value: qty(lang, openingQty, unit) },
        ],
      },
    },
  };
}

// --- Changing what's recorded ------------------------------------------------------------------

/** The one product a change is about, or a reply asking which. */
async function oneProduct(intent: Intent, catalog: Catalog, text: string, ask: string, askEn: string): Promise<{ ok: true; product: ProductRow } | { ok: false; reply: AssistantReply }> {
  const lang = intent.language;
  const said = intent.items[0]?.name ?? intent.products[0];
  if (!said) return { ok: false, reply: { reply: pick(lang, ask, askEn) } };
  const r = await resolveItems([{ name: said, quantity: null, unit: null, price_rupees: null, cost_rupees: null, total_rupees: null }], catalog, lang, text);
  return r.ok ? { ok: true, product: r.lines[0].product } : r;
}

async function draftUpdateProduct(intent: Intent, catalog: Catalog, text: string): Promise<Draft> {
  const lang = intent.language;
  const found = await oneProduct(intent, catalog, text, "किस सामान का दाम बदलना है? जैसे: Maggi ka rate 15 kar do।", "Which product should I change? For example: make Maggi's price 15.");
  if (!found.ok) return { reply: found.reply };
  const p = found.product;
  const unit = p.unit as Unit;
  const item = intent.items[0];
  const changes: ProductChanges = {};
  if (item?.price_rupees) changes.sellingPricePaise = paise(item.price_rupees);
  if (item?.cost_rupees) changes.purchasePricePaise = paise(item.cost_rupees);
  if (intent.min_stock != null && intent.min_stock >= 0) changes.minStock = roundQty(intent.min_stock);
  const newName = intent.new_name?.trim();
  if (newName && normalize(newName) !== normalize(p.name)) {
    const taken = catalog.products.find((c) => c.id !== p.id && normalize(c.name) === normalize(newName));
    if (taken) return { reply: { reply: pick(lang, `${taken.name} नाम का सामान पहले से है। कोई और नाम बोलिए।`, `There's already a product called ${taken.name}. Please pick another name.`) } };
    changes.name = newName;
    changes.aliases = [...new Set([...(p.aliases ?? []), p.name.toLowerCase()])]; // the old name still works by voice
  }
  const rows: Card["rows"] = [];
  const parts: string[] = [];
  const partsEn: string[] = [];
  if (changes.name) {
    rows.push({ label: pick(lang, "नाम", "Name"), value: `${p.name} → ${changes.name}` });
    parts.push(`नाम ${changes.name}`);
    partsEn.push(`name to ${changes.name}`);
  }
  if (changes.sellingPricePaise != null) {
    if (changes.sellingPricePaise === p.sellingPricePaise) delete changes.sellingPricePaise;
    else {
      rows.push({ label: pick(lang, "बेचने का दाम", "Selling price"), value: `${rs(p.sellingPricePaise)} → ${rs(changes.sellingPricePaise)}`, tone: "green" });
      parts.push(`बेचने का दाम ${rs(p.sellingPricePaise)} से ${rs(changes.sellingPricePaise)}`);
      partsEn.push(`selling price from ${rs(p.sellingPricePaise)} to ${rs(changes.sellingPricePaise)}`);
    }
  }
  if (changes.purchasePricePaise != null) {
    if (changes.purchasePricePaise === p.purchasePricePaise) delete changes.purchasePricePaise;
    else {
      rows.push({ label: pick(lang, "खरीद दाम", "Buying price"), value: `${rs(p.purchasePricePaise)} → ${rs(changes.purchasePricePaise)}` });
      parts.push(`खरीद दाम ${rs(p.purchasePricePaise)} से ${rs(changes.purchasePricePaise)}`);
      partsEn.push(`buying price from ${rs(p.purchasePricePaise)} to ${rs(changes.purchasePricePaise)}`);
    }
  }
  if (changes.minStock != null) {
    if (changes.minStock === p.minStock) delete changes.minStock;
    else {
      rows.push({ label: pick(lang, "कम होने की चेतावनी", "Reorder at"), value: `${qty(lang, p.minStock, unit)} → ${qty(lang, changes.minStock, unit)}` });
      parts.push(`कम होने की चेतावनी ${qty(lang, p.minStock, unit)} से ${qty(lang, changes.minStock, unit)}`);
      partsEn.push(`reorder alert at ${qty(lang, changes.minStock, unit)}`);
    }
  }
  if (!rows.length) {
    const same = item?.price_rupees || item?.cost_rupees || intent.min_stock != null;
    return {
      reply: {
        reply: same
          ? pick(lang, `${spoken(p.name)} में यह पहले से ही है, कुछ बदलना नहीं पड़ा।`, `${spoken(p.name)} already has that; nothing to change.`)
          : pick(lang, `${spoken(p.name)} में क्या बदलना है? बेचने का दाम ${rs(p.sellingPricePaise)}, खरीद दाम ${rs(p.purchasePricePaise)} है। जैसे बोलिए: ${spoken(p.name)} ka rate 15 kar do.`, `What should I change for ${spoken(p.name)}? It sells at ${rs(p.sellingPricePaise)} and costs ${rs(p.purchasePricePaise)}. For example: make ${spoken(p.name)}'s price 15.`),
      },
    };
  }
  const sell = changes.sellingPricePaise ?? p.sellingPricePaise;
  const cost = changes.purchasePricePaise ?? p.purchasePricePaise;
  const loss = sell < cost ? pick(lang, ` ध्यान दें: बेचने का दाम खरीद से कम है, हर ${qty(lang, 1, unit).replace(/^1 /, "")} पर घाटा होगा।`, ` Note: it would sell below its buying price, at a loss.`) : "";
  return {
    action: { type: "product_update", lang, productId: p.id, name: p.name, changes },
    preview: {
      reply: pick(lang, `${spoken(p.name)}: ${parts.join(", ")} करूँ?${loss} पुराने बिल नहीं बदलेंगे।`, `${spoken(p.name)}: change the ${partsEn.join(", ")}?${loss} Past bills stay as they were.`),
      card: { title: pick(lang, `${p.name} बदलो`, `Edit ${p.name}`), rows },
    },
  };
}

async function draftRemoveProduct(intent: Intent, catalog: Catalog, text: string): Promise<Draft> {
  const lang = intent.language;
  const found = await oneProduct(intent, catalog, text, "कौन-सा सामान स्टॉक लिस्ट से हटाना है?", "Which product should I take off the stock list?");
  if (!found.ok) return { reply: found.reply };
  const p = found.product;
  const unit = p.unit as Unit;
  const left = p.quantity > 0 ? pick(lang, ` अभी ${qty(lang, p.quantity, unit)} स्टॉक में है।`, ` ${qty(lang, p.quantity, unit)} is still in stock.`) : "";
  return {
    action: { type: "product_remove", lang, productId: p.id, name: p.name },
    preview: {
      reply: pick(lang, `${spoken(p.name)} को स्टॉक लिस्ट से हटा दूँ?${left} पुराने बिल और रिपोर्ट में यह रहेगा।`, `Take ${spoken(p.name)} off the stock list?${left} Old bills and reports keep it.`),
      card: {
        title: pick(lang, "सामान हटाओ", "Remove product"),
        rows: [
          { label: pick(lang, "नाम", "Name"), value: p.name, tone: "red" },
          { label: pick(lang, "स्टॉक", "Stock"), value: qty(lang, p.quantity, unit) },
        ],
      },
    },
  };
}

const when = (d: Date) => d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/** "3 Maggi, 2 kilo chawal" for a bill, from its saved lines. */
async function billLines(saleId: string, lang: Lang): Promise<string> {
  const db = await getDb();
  const rows = await db
    .select({ name: schema.products.name, unit: schema.products.unit, quantity: schema.saleItems.quantity })
    .from(schema.saleItems)
    .innerJoin(schema.products, eq(schema.products.id, schema.saleItems.productId))
    .where(eq(schema.saleItems.saleId, saleId));
  const list = rows.slice(0, 4).map((r) => `${qty(lang, r.quantity, r.unit as Unit)} ${spoken(r.name)}`).join(", ");
  return rows.length > 4 ? `${list} +${rows.length - 4}` : list;
}

/**
 * Takes back a saved entry: a customer's latest udhaar / payment / bill when a name is said,
 * otherwise the latest bill or payment in the shop. Shown first, saved only on yes.
 */
async function draftUndo(intent: Intent, catalog: Catalog, text: string): Promise<Draft> {
  const lang = intent.language;
  const db = await getDb();
  const kind = intent.entry_kind;
  // A supplier named ("Sharma ka aakhri payment hatao"): their latest payment or delivery.
  const supplierSaid = intent.supplier ?? (intent.customer && resolve(intent.customer, catalog.customers).status === "none" ? intent.customer : null);
  if (supplierSaid) {
    const s = resolve(supplierSaid, catalog.suppliers);
    if (s.status === "found") {
      const latest = await latestSupplierEntry(s.entry.id, kind);
      if (!latest) return { reply: { reply: pick(lang, `${s.entry.name} की हटाने लायक कोई एंट्री नहीं मिली।`, `I couldn't find an entry for ${s.entry.name} to take back.`) } };
      return draftSupplierUndo(lang, latest);
    }
  }
  let customer: { id: string; name: string } | null = null;
  if (intent.customer) {
    const m = resolve(intent.customer, catalog.customers);
    if (m.status === "ambiguous") return { reply: whichOne(lang, intent.customer, m.options, text, "customer") };
    if (m.status === "none") return { reply: { reply: pick(lang, `"${intent.customer}" का कोई खाता नहीं मिला।`, `No account found for "${intent.customer}".`) } };
    customer = { id: m.entry.id, name: m.entry.name };
  }
  const L = schema.customerLedger;
  const S = schema.sales;

  // The latest khata line (with a customer) or bill / payment (without).
  type Found = { target: "sale" | "ledger"; id: string; at: Date; amountPaise: number; customerId: string | null; saleId: string | null; isPayment: boolean };
  let found: Found | null = null;
  if (customer) {
    const types = kind === "payment" ? (["repayment"] as const) : kind ? (["credit_sale"] as const) : (["credit_sale", "repayment"] as const);
    const [row] = await db.select().from(L).where(and(eq(L.customerId, customer.id), inArray(L.type, [...types]))).orderBy(desc(L.createdAt)).limit(1);
    if (row) found = { target: "ledger", id: row.id, at: row.createdAt, amountPaise: row.amountPaise, customerId: row.customerId, saleId: row.type === "credit_sale" ? row.referenceId : null, isPayment: row.type === "repayment" };
  } else {
    const [bill] =
      kind === "payment"
        ? []
        : await db.select().from(S).where(kind === "credit" ? lt(S.paidPaise, S.totalPaise) : sql`true`).orderBy(desc(S.createdAt)).limit(1);
    const [paid] = kind === "sale" || kind === "credit" ? [] : await db.select().from(L).where(eq(L.type, "repayment")).orderBy(desc(L.createdAt)).limit(1);
    if (bill && (!paid || bill.createdAt >= paid.createdAt)) found = { target: "sale", id: bill.id, at: bill.createdAt, amountPaise: bill.totalPaise, customerId: bill.customerId, saleId: bill.id, isPayment: false };
    else if (paid) found = { target: "ledger", id: paid.id, at: paid.createdAt, amountPaise: paid.amountPaise, customerId: paid.customerId, saleId: null, isPayment: true };
    // "Pichli entry": a supplier payment or delivery may be newer still.
    if (kind !== "sale" && kind !== "credit") {
      const latest = await latestSupplierEntry(null, kind);
      if (latest && (!found || latest.at > found.at)) return draftSupplierUndo(lang, latest);
    }
  }
  if (!found) {
    const whose = customer ? pick(lang, `${customer.name} की `, `${customer.name}'s `) : "";
    return { reply: { reply: pick(lang, `${whose}हटाने लायक कोई एंट्री नहीं मिली।`, `I couldn't find ${whose ? whose : "an "}entry to take back.`) } };
  }

  let name = customer?.name ?? null;
  if (!name && found.customerId) [{ name }] = await db.select({ name: schema.customers.name }).from(schema.customers).where(eq(schema.customers.id, found.customerId));
  const bill = found.saleId ? (await db.select().from(S).where(eq(S.id, found.saleId)))[0] : undefined;
  const items = bill?.hasItems ? await billLines(bill.id, lang) : "";
  const amount = Math.abs(found.amountPaise);
  const at = when(found.at);
  const what = found.isPayment
    ? pick(lang, `${name} का ${rs(amount)} पेमेंट`, `${name}'s ${rs(amount)} payment`)
    : bill && bill.hasItems
      ? pick(lang, `${rs(bill.totalPaise)} का बिल${name ? ` (${name})` : ""}: ${items}`, `the ${rs(bill.totalPaise)} bill${name ? ` (${name})` : ""}: ${items}`)
      : pick(lang, `${name} का ${rs(amount)} उधार`, `${name}'s ${rs(amount)} udhaar`);
  const before = found.customerId ? await getCustomerBalance(db, found.customerId) : 0;
  const owedOnBill = bill ? bill.totalPaise - bill.paidPaise : found.isPayment ? 0 : amount;
  const after = found.isPayment ? before + amount : before - owedOnBill;
  if (!found.isPayment && found.customerId && after < 0) {
    return {
      reply: {
        reply: pick(lang, `${name} ने इसके बाद पैसे दिए हैं, इसलिए ${bill?.hasItems ? `यह ${rs(bill.totalPaise)} का बिल` : `यह ${rs(amount)} का उधार`} (${at}) हटाने से उनका ${rs(-after)} एडवांस बन जाएगा। अगर वह पेमेंट भी गलत था तो पहले उसे हटाइए: "${name} ka aakhri payment hatao"।`, `${name} has paid since then, so taking back ${bill?.hasItems ? `the ${rs(bill.totalPaise)} bill` : `the ${rs(amount)} udhaar`} (${at}) would leave them ${rs(-after)} in advance. If that payment was also wrong, take it back first: "remove ${name}'s last payment".`),
      },
    };
  }
  const effects: string[] = [];
  const effectsEn: string[] = [];
  if (bill?.hasItems) {
    effects.push("सामान वापस स्टॉक में जाएगा");
    effectsEn.push("the items go back into stock");
  }
  if (found.customerId && (found.isPayment || owedOnBill > 0)) {
    effects.push(`${name} का उधार ${rs(before)} से ${after < 0 ? `${rs(-after)} एडवांस` : rs(after)} हो जाएगा`);
    effectsEn.push(`${name}'s udhaar goes from ${rs(before)} to ${after < 0 ? `${rs(-after)} advance` : rs(after)}`);
  }
  if (bill && bill.paidPaise > 0) {
    effects.push(`${rs(bill.paidPaise)} गल्ले के हिसाब से कम होगा`);
    effectsEn.push(`${rs(bill.paidPaise)} comes off the cash count`);
  }
  const capital = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
  const effectText = effects.length ? pick(lang, ` ${capital(effects.join(", "))}।`, ` ${capital(effectsEn.join("; "))}.`) : "";
  return {
    action: { type: "undo", lang, target: found.target, id: found.id, customerId: found.customerId, customerName: name, what },
    preview: {
      reply: pick(lang, `यह एंट्री हटाऊँ: ${what}, ${at}?${effectText}`, `Take back ${what}, from ${at}?${effectText}`),
      card: {
        title: pick(lang, bill && !found.isPayment ? "बिल कैंसल" : "एंट्री हटाओ", bill && !found.isPayment ? "Cancel bill" : "Remove entry"),
        rows: [
          { label: pick(lang, "एंट्री", "Entry"), value: found.isPayment ? pick(lang, "पेमेंट मिला", "Payment received") : bill?.hasItems ? pick(lang, "बिल", "Bill") : pick(lang, "उधार", "Udhaar") },
          ...(name ? [{ label: pick(lang, "ग्राहक", "Customer"), value: name }] : []),
          ...(items ? [{ label: pick(lang, "सामान", "Items"), value: items }] : []),
          { label: pick(lang, "रकम", "Amount"), value: rs(found.isPayment ? amount : (bill?.totalPaise ?? amount)), tone: "red" },
          { label: pick(lang, "कब", "When"), value: at },
          ...(found.customerId && (found.isPayment || owedOnBill > 0) ? [{ label: pick(lang, "नया बाकी", "New balance"), value: after < 0 ? pick(lang, `${rs(-after)} एडवांस`, `${rs(-after)} advance`) : rs(after), tone: "amber" as const }] : []),
        ],
      },
    },
  };
}

// --- Suppliers ------------------------------------------------------------------------------------

type SupplierEntryRef = { kind: "payment" | "delivery"; id: string; at: Date; supplierId: string };

/** The newest supplier payment or delivery (of one supplier, or any), by what was asked for. */
async function latestSupplierEntry(supplierId: string | null, kind: Intent["entry_kind"]): Promise<SupplierEntryRef | null> {
  const db = await getDb();
  const P = schema.supplierPayments;
  const B = schema.purchases;
  const [pay] = kind === "delivery" ? [] : await db.select().from(P).where(supplierId ? eq(P.supplierId, supplierId) : sql`true`).orderBy(desc(P.createdAt)).limit(1);
  const [del] = kind === "payment" ? [] : await db.select().from(B).where(supplierId ? eq(B.supplierId, supplierId) : sql`true`).orderBy(desc(B.createdAt)).limit(1);
  if (pay && (!del || pay.createdAt >= del.createdAt)) return { kind: "payment", id: pay.id, at: pay.createdAt, supplierId: pay.supplierId };
  if (del) return { kind: "delivery", id: del.id, at: del.createdAt, supplierId: del.supplierId };
  return null;
}

async function draftSupplierUndo(lang: Lang, e: SupplierEntryRef): Promise<Draft> {
  const db = await getDb();
  const P = schema.supplierPayments;
  const [{ name }] = await db.select({ name: schema.suppliers.name }).from(schema.suppliers).where(eq(schema.suppliers.id, e.supplierId));
  const at = when(e.at);
  const balance = await supplierBalance(db, e.supplierId);
  if (e.kind === "payment") {
    const [first] = await db.select().from(P).where(eq(P.id, e.id));
    const parts = await db.select().from(P).where(and(eq(P.supplierId, e.supplierId), eq(P.createdAt, first.createdAt), eq(P.method, first.method)));
    const amount = parts.reduce((s, x) => s + x.amountPaise, 0);
    const onBills = parts.filter((x) => x.purchaseId).reduce((s, x) => s + x.amountPaise, 0);
    const what = pick(lang, `${name} को दिया ${rs(amount)} पेमेंट (${first.method === "upi" ? "UPI" : "नकद"})`, `the ${rs(amount)} payment to ${name} (${first.method === "upi" ? "UPI" : "cash"})`);
    const owedAfter = balance.owedPaise + onBills;
    return {
      action: { type: "supplier_undo", lang, kind: "payment", id: e.id, supplierId: e.supplierId, supplierName: name, what },
      preview: {
        reply: pick(lang, `यह एंट्री हटाऊँ: ${what}, ${at}? ${name} को देना ${rs(balance.owedPaise)} से ${rs(owedAfter)} हो जाएगा।`, `Take back ${what}, from ${at}? What you owe ${name} goes from ${rs(balance.owedPaise)} to ${rs(owedAfter)}.`),
        card: {
          title: pick(lang, "पेमेंट हटाओ", "Remove payment"),
          rows: [
            { label: pick(lang, "सप्लायर", "Supplier"), value: name },
            { label: pick(lang, "रकम", "Amount"), value: rs(amount), tone: "red" },
            { label: pick(lang, "कब", "When"), value: at },
            { label: pick(lang, "देना होगा", "You'll owe"), value: rs(owedAfter), tone: "amber" },
          ],
        },
      },
    };
  }
  const [bill] = await db.select().from(schema.purchases).where(eq(schema.purchases.id, e.id));
  const lines = await db
    .select({ name: schema.products.name, unit: schema.products.unit, quantity: schema.purchaseItems.quantity, have: schema.products.quantity })
    .from(schema.purchaseItems)
    .innerJoin(schema.products, eq(schema.products.id, schema.purchaseItems.productId))
    .where(eq(schema.purchaseItems.purchaseId, e.id));
  const short = lines.find((l) => roundQty(l.have - l.quantity) < 0);
  if (short) {
    return { reply: { reply: pick(lang, `${spoken(short.name)} का ${qty(lang, short.quantity, short.unit as Unit)} आया था, अब सिर्फ़ ${qty(lang, short.have, short.unit as Unit)} बचा है, यानी कुछ बिक चुका। यह माल कैंसल नहीं हो सकता; स्टॉक ठीक करना हो तो बोलिए "${spoken(short.name)} asal mein itna hai"।`, `${qty(lang, short.quantity, short.unit as Unit)} of ${spoken(short.name)} came in but only ${qty(lang, short.have, short.unit as Unit)} is left, so some is sold. This delivery can't be cancelled; to fix the count, say "${spoken(short.name)} is actually …".`) } };
  }
  const list = lines.slice(0, 4).map((l) => `${qty(lang, l.quantity, l.unit as Unit)} ${spoken(l.name)}`).join(", ") + (lines.length > 4 ? ` +${lines.length - 4}` : "");
  const paidOnIt = (await db.select({ total: sql<number>`coalesce(sum(${P.amountPaise}), 0)`.mapWith(Number) }).from(P).where(eq(P.purchaseId, e.id)))[0].total;
  const owedOnIt = Math.max(bill.totalPaise - bill.paidPaise - paidOnIt, 0);
  const what = pick(lang, `${name} से आया ${rs(bill.totalPaise)} का माल: ${list}`, `the ${rs(bill.totalPaise)} delivery from ${name}: ${list}`);
  const effects = [pick(lang, "सामान स्टॉक से हटेगा", "The items come off stock")];
  if (owedOnIt > 0) effects.push(pick(lang, `${name} को देना ${rs(balance.owedPaise)} से ${rs(balance.owedPaise - owedOnIt)} हो जाएगा`, `you'll owe ${name} ${rs(balance.owedPaise - owedOnIt)} instead of ${rs(balance.owedPaise)}`));
  if (paidOnIt > 0) effects.push(pick(lang, `इस पर दिए ${rs(paidOnIt)} एडवांस बन जाएँगे`, `the ${rs(paidOnIt)} paid on it becomes advance`));
  if (bill.paidPaise > 0) effects.push(pick(lang, `डिलीवरी पर दिए ${rs(bill.paidPaise)} वापस ${bill.method === "upi" ? "बैंक" : "गल्ले"} के हिसाब में`, `the ${rs(bill.paidPaise)} paid at delivery goes back to the ${bill.method === "upi" ? "bank" : "drawer"} count`));
  return {
    action: { type: "supplier_undo", lang, kind: "delivery", id: e.id, supplierId: e.supplierId, supplierName: name, what },
    preview: {
      reply: pick(lang, `यह एंट्री हटाऊँ: ${what}, ${at}? ${effects.join(", ")}।`, `Take back ${what}, from ${at}? ${effects.join("; ")}.`),
      card: {
        title: pick(lang, "माल की एंट्री कैंसल", "Cancel delivery"),
        rows: [
          { label: pick(lang, "सप्लायर", "Supplier"), value: name },
          { label: pick(lang, "सामान", "Items"), value: list },
          { label: pick(lang, "रकम", "Amount"), value: rs(bill.totalPaise), tone: "red" },
          { label: pick(lang, "कब", "When"), value: at },
        ],
      },
    },
  };
}

/** "Sharma ko 5000 diye", "kal UPI se diye", "2000 advance": a payment to a supplier, checked against what's owed and in the drawer. */
async function draftPaySupplier(intent: Intent, catalog: Catalog, text: string): Promise<Draft> {
  const lang = intent.language;
  const said = intent.supplier ?? intent.customer;
  if (!said) return { reply: { reply: pick(lang, "किस सप्लायर को पैसे दिए? नाम और रकम बोलिए, जैसे: Sharma ko 5000 diye।", "Which supplier did you pay? Say the name and amount, like: paid Sharma 5000.") } };
  const s = resolve(said, catalog.suppliers);
  if (s.status !== "found") {
    const guess = s.status === "ambiguous" ? s.options[0] : s.suggestions[0];
    return {
      reply: {
        reply: pick(lang, `"${said}" नाम का सप्लायर नहीं मिला।${guess ? ` क्या आपका मतलब ${guess.name} था?` : ""}`, `No supplier called "${said}".${guess ? ` Did you mean ${guess.name}?` : ""}`),
        options: guess ? [{ label: guess.name, say: withName(text, said, guess.name) }] : undefined,
      },
    };
  }
  const name = s.entry.name;
  const db = await getDb();
  const { owedPaise, advancePaise } = await supplierBalance(db, s.entry.id);
  // No amount said ("udhaar chuka diya"): everything owed, shown on the card before saving.
  if ((!intent.amount_rupees || intent.amount_rupees <= 0) && owedPaise <= 0) {
    return { reply: { reply: pick(lang, `${name} को अभी कुछ देना बाकी नहीं है।${advancePaise ? ` ${rs(advancePaise)} एडवांस पड़ा है।` : ""} एडवांस देना हो तो रकम बोलिए।`, `You don't owe ${name} anything right now.${advancePaise ? ` ${rs(advancePaise)} is held as advance.` : ""} To pay ahead, say the amount.`) } };
  }
  const amountPaise = intent.amount_rupees && intent.amount_rupees > 0 ? paise(intent.amount_rupees) : owedPaise;
  const rupees = amountPaise / 100;
  const method = intent.payment_method === "upi" ? "upi" : "cash";
  const daysAgo = intent.days_ago != null && intent.days_ago > 0 ? Math.min(Math.round(intent.days_ago), 60) : 0;
  const atDate = daysAgo ? new Date(istDayStart(addDays(istDate(), -daysAgo)).getTime() + 12 * 3_600_000) : null;
  const have = await moneyIn(method, atDate ?? undefined);
  if (amountPaise > have) {
    const other = method === "cash" ? "UPI" : "cash";
    return {
      reply: {
        reply: pick(lang, `${method === "cash" ? "गल्ले" : "बैंक (UPI)"} में ${daysAgo ? "उस दिन " : ""}सिर्फ़ ${rs(have)} था, ${rs(amountPaise)} नहीं दे सकते। ${other} से दिया हो तो बोलिए।`, `The ${method === "cash" ? "drawer" : "bank (UPI)"} had only ${rs(have)}${daysAgo ? " that day" : ""}, not ${rs(amountPaise)}. If it was paid by ${other}, say so.`),
        options: [{ label: pick(lang, `${other} से दिया`, `Paid by ${other}`), say: `${name} ko ${rupees} rupaye ${other} se diye${daysAgo ? ` ${daysAgo} din pehle` : ""}` }],
      },
    };
  }
  const toBills = Math.min(amountPaise, owedPaise);
  const extra = amountPaise - toBills;
  const whenText = daysAgo ? pick(lang, daysAgo === 1 ? " (कल)" : ` (${daysAgo} दिन पहले)`, daysAgo === 1 ? " (yesterday)" : ` (${daysAgo} days ago)`) : "";
  const how = method === "upi" ? "UPI" : "cash";
  const howHi = method === "upi" ? "UPI" : "नकद";
  // "Udhaar chuka diya" with no amount is taken as everything owed; part of it is one tap away.
  const whole = !intent.amount_rupees || intent.amount_rupees <= 0;
  const options = whole ? partOptions(lang, owedPaise, (r) => pick(lang, `${name} ko ${r} rupaye ${how} diye${daysAgo ? ` ${daysAgo} din pehle` : ""}`, `Paid ${name} ${r} rupees by ${how}${daysAgo ? ` ${daysAgo} days ago` : ""}`), pick(lang, `${name} ko `, `Paid ${name} `)) : undefined;
  const reply =
    (whole ? pick(lang, "पूरा बाकी मान रहा हूँ। कम दिया हो तो रकम बोलिए। ", "Taking it as everything owed. If you paid less, say the amount. ") : "") +
    (extra > 0
      ? pick(lang, `${name} को ${rs(amountPaise)} ${how} दिए${whenText}? ${owedPaise > 0 ? `${rs(toBills)} से पूरा बिल चुकेगा, ` : "अभी कुछ देना बाकी नहीं था, इसलिए "}${rs(extra)} एडवांस में रहेगा, अगले माल में कटेगा। ${SAVE_Q(lang)}`, `Paid ${name} ${rs(amountPaise)} by ${how}${whenText}? ${owedPaise > 0 ? `${rs(toBills)} clears what you owe and ` : "Nothing was owed, so "}${rs(extra)} is kept as advance for the next delivery. ${SAVE_Q(lang)}`)
      : pick(lang, `${name} को ${rs(amountPaise)} ${howHi} दिए${whenText}? देना ${rs(owedPaise)} से ${rs(owedPaise - amountPaise)} हो जाएगा। ${SAVE_Q(lang)}`, `Paid ${name} ${rs(amountPaise)} by ${how}${whenText}? You'll owe ${rs(owedPaise - amountPaise)} instead of ${rs(owedPaise)}. ${SAVE_Q(lang)}`));
  return {
    action: { type: "supplier_payment", lang, supplierId: s.entry.id, supplierName: name, amountPaise, method, at: atDate?.toISOString() ?? null },
    preview: {
      reply,
      options,
      card: {
        title: pick(lang, "सप्लायर को पेमेंट", "Payment to supplier"),
        rows: [
          { label: pick(lang, "सप्लायर", "Supplier"), value: name },
          { label: pick(lang, "दिया", "Paid"), value: `${rs(amountPaise)} (${pick(lang, howHi, how)})`, tone: "green" },
          ...(daysAgo ? [{ label: pick(lang, "कब", "When"), value: when(atDate!) }] : []),
          { label: pick(lang, "देना बाकी", "Still owed"), value: rs(owedPaise - toBills), tone: owedPaise - toBills > 0 ? ("amber" as const) : ("green" as const) },
          ...(extra > 0 || advancePaise > 0 ? [{ label: "Advance", value: rs(advancePaise + extra) }] : []),
        ],
      },
    },
  };
}

const CUSTOMER_INTENTS = new Set<IntentName>(["record_sale", "record_credit", "record_payment", "undo_entry"]);

/**
 * Customers who share a name, likeliest first: when money comes in, one who owes something; then
 * whoever bought or paid most recently.
 */
async function rankCustomers(options: CatalogEntry[], paying: boolean) {
  const db = await getDb();
  const ids = options.map((o) => o.id);
  const L = schema.customerLedger;
  const S = schema.sales;
  const [ledger, bills] = await Promise.all([
    db
      .select({ id: L.customerId, balance: sql<number>`coalesce(sum(${L.amountPaise}), 0)`.mapWith(Number), last: sql<number>`coalesce(extract(epoch from max(${L.createdAt})), 0)`.mapWith(Number) })
      .from(L)
      .where(inArray(L.customerId, ids))
      .groupBy(L.customerId),
    db
      .select({ id: S.customerId, last: sql<number>`coalesce(extract(epoch from max(${S.createdAt})), 0)`.mapWith(Number) })
      .from(S)
      .where(inArray(S.customerId, ids))
      .groupBy(S.customerId),
  ]);
  return options
    .map((entry) => {
      const l = ledger.find((r) => r.id === entry.id);
      const b = bills.find((r) => r.id === entry.id);
      return { entry, balance: l?.balance ?? 0, last: Math.max(l?.last ?? 0, b?.last ?? 0) };
    })
    .sort((a, b) => (paying ? Number(b.balance > 0) - Number(a.balance > 0) : 0) || b.last - a.last);
}

/**
 * Turns a message into a preview. When several customers have the name said, the likeliest one is
 * drafted (so the owner can just say "haan") and the others are offered as buttons; `customerId`
 * is the one a button picked.
 */
export async function draftEntry(intent: Intent, catalog: Catalog, text: string, customerId?: string | null): Promise<Draft> {
  const m = intent.customer && CUSTOMER_INTENTS.has(intent.intent) ? resolve(intent.customer, catalog.customers) : null;
  if (!m || m.status !== "ambiguous") return draftFor(intent, catalog, text);
  const lang = intent.language;
  const said = intent.customer!;
  const ranked = await rankCustomers(m.options, intent.intent === "record_payment" || intent.intent === "undo_entry");
  const chosen = ranked.find((r) => r.entry.id === customerId) ?? ranked[0];
  const others = ranked.filter((r) => r !== chosen);
  // Only the chosen one of them is left to match the name.
  const narrowed = { ...catalog, customers: catalog.customers.filter((c) => !others.some((o) => o.entry.id === c.id)) };
  const draft = await draftFor(intent, narrowed, text);
  const owes = (r: (typeof ranked)[number]) => (r.balance > 0 ? pick(lang, ` (${rs(r.balance)} बाकी)`, ` (owes ${rs(r.balance)})`) : "");
  const alternatives: Option[] = others.map((o) => ({ label: pick(lang, `नहीं, ${o.entry.name}${owes(o)}`, `No, ${o.entry.name}${owes(o)}`), say: withName(text, said, o.entry.name), customerId: o.entry.id }));
  const why = chosen.balance > 0 && intent.intent === "record_payment" ? pick(lang, `जिनका ${rs(chosen.balance)} बाकी है`, `who owes ${rs(chosen.balance)}`) : pick(lang, "जो सबसे हाल में आए थे", "who came most recently");
  const note = customerId
    ? ""
    : pick(lang, `${ranked.length} "${said}" हैं, ${chosen.entry.name} मान रहा हूँ (${why})। `, `There are ${ranked.length} customers called "${said}"; I've taken ${chosen.entry.name}, ${why}. `);
  const add = (r: AssistantReply): AssistantReply => ({ ...r, reply: note + r.reply, options: [...(r.options ?? []), ...alternatives] });
  return "reply" in draft ? { reply: add(draft.reply) } : { action: draft.action, preview: add(draft.preview) };
}

/** A checked draft for an entry intent, or a reply asking for what's missing. */
async function draftFor(intent: Intent, catalog: Catalog, text: string): Promise<Draft> {
  switch (intent.intent) {
    case "record_sale":
      return draftSale(intent, catalog, text);
    case "record_credit":
      return draftCredit(intent, catalog, text);
    case "record_payment":
      return (intent.payments ?? []).length >= 2 ? draftPayments(intent, catalog, text) : draftPayment(intent, catalog, text);
    case "add_stock":
      return draftStockIn(intent, catalog, text);
    case "adjust_stock":
      return draftAdjust(intent, catalog, text);
    case "add_customer":
      return draftCustomer(intent, catalog, text);
    case "add_product":
      return draftProduct(intent, catalog);
    case "update_product":
      return draftUpdateProduct(intent, catalog, text);
    case "remove_product":
      return draftRemoveProduct(intent, catalog, text);
    case "undo_entry":
      return draftUndo(intent, catalog, text);
    case "pay_supplier":
      return draftPaySupplier(intent, catalog, text);
    case "record_expense":
      return draftExpense(intent);
    case "record_withdrawal":
      return draftWithdrawal(intent);
    default:
      throw new Error(`Not an entry intent: ${intent.intent}`);
  }
}

// --- Saving -----------------------------------------------------------------------------------------

/**
 * Runs a confirmed entry. `revert`, when there is one, is the entry that takes it straight back:
 * it waits as its own preview behind the "Undo" button, so an undo also runs exactly once and
 * through the same checks.
 */
async function execute(tx: Executor, a: Action): Promise<{ resultId: string | null; reply: AssistantReply; revert?: Action }> {
  const lang = a.lang;
  const done = pick(lang, "हो गया! ", "Done! ");
  switch (a.type) {
    case "sale": {
      let customerId = a.customerId;
      if (!customerId && a.newCustomer) customerId = (await addCustomer(tx, { name: a.newCustomer, phone: a.newCustomerPhone })).id;
      else if (customerId && a.setPhone) await tx.update(schema.customers).set({ phone: a.setPhone }).where(eq(schema.customers.id, customerId));
      const result = await recordSale(tx, {
        customerId,
        items: a.items.map((i) => ({ productId: i.productId, quantity: i.quantity, unitPricePaise: i.unitPricePaise })),
        paymentMethod: a.method,
        paidPaise: a.paidPaise ?? undefined,
        source: "voice",
      });
      const left = (i: SaleLine) => result.remainingStock[i.productId];
      const stockText = (i: SaleLine) => (left(i) <= 0 ? pick(lang, "खत्म", "out of stock") : qty(lang, left(i), i.unit));
      const low = a.items.filter((i) => left(i) < i.minStock).map((i) => `${spoken(i.name)} (${stockText(i)})`);
      const lowText = low.length ? pick(lang, ` ध्यान दें, अब कम बचा है: ${low.join(", ")}।`, ` Heads up, now running low: ${low.join(", ")}.`) : "";
      const udhar = result.balancePaise != null ? pick(lang, ` ${a.customerName} का उधार अब ${rs(result.balancePaise)} है।`, ` ${a.customerName}'s credit is now ${rs(result.balancePaise)}.`) : "";
      return {
        resultId: result.sale.id,
        revert: { type: "undo", lang, target: "sale", id: result.sale.id, customerId, customerName: a.customerName, what: pick(lang, `${rs(result.totalPaise)} की सेल`, `the ${rs(result.totalPaise)} sale`) },
        reply: {
          reply: pick(lang, `${done}${rs(result.totalPaise)} की बिक्री सेव हो गई।${udhar}${lowText}`, `${done}Sale of ${rs(result.totalPaise)} saved.${udhar}${lowText}`),
          card: {
            title: pick(lang, "बिक्री सेव हुई", "Sale saved"),
            rows: a.items.map((i) => ({ label: pick(lang, `${spoken(i.name)} अब`, `${spoken(i.name)} now`), value: stockText(i), tone: left(i) <= 0 ? ("red" as const) : left(i) < i.minStock ? ("amber" as const) : undefined })),
            link: { label: pick(lang, "बिल देखिए", "View bill"), href: `/sales/${result.sale.id}` },
          },
        },
      };
    }
    case "credit": {
      let customerId = a.customerId;
      if (!customerId && a.newCustomer) customerId = (await addCustomer(tx, { name: a.newCustomer, phone: a.newCustomerPhone })).id;
      else if (customerId && a.setPhone) await tx.update(schema.customers).set({ phone: a.setPhone }).where(eq(schema.customers.id, customerId));
      const result = await recordCredit(tx, { customerId: customerId!, amountPaise: a.amountPaise, source: "voice" });
      return {
        resultId: result.sale.id,
        revert: { type: "undo", lang, target: "sale", id: result.sale.id, customerId: customerId!, customerName: a.customerName, what: pick(lang, `${a.customerName} का ${rs(a.amountPaise)} उधार`, `${rs(a.amountPaise)} udhaar for ${a.customerName}`) },
        reply: {
          reply: pick(lang, `${done}${a.customerName} के खाते में ${rs(a.amountPaise)} लिख दिया। कुल उधार अब ${rs(result.balancePaise)} है।`, `${done}Wrote ${rs(a.amountPaise)} for ${a.customerName}. Their credit is now ${rs(result.balancePaise)}.`),
          card: { title: a.customerName, rows: [{ label: pick(lang, "कुल उधार", "Total credit"), value: rs(result.balancePaise), tone: "amber" }], link: { label: pick(lang, "खाता देखिए", "View ledger"), href: `/customers/${customerId}` } },
        },
      };
    }
    case "payment": {
      const result = await recordPayment(tx, { customerId: a.customerId, amountPaise: a.amountPaise, method: a.method, allowAdvance: a.allowAdvance });
      const left = result.balancePaise;
      return {
        resultId: result.entry.id,
        revert: { type: "undo", lang, target: "ledger", id: result.entry.id, customerId: a.customerId, customerName: a.customerName, what: pick(lang, `${a.customerName} से मिले ${rs(a.amountPaise)}`, `${rs(a.amountPaise)} received from ${a.customerName}`) },
        reply: {
          reply: pick(lang, `${done}${a.customerName} से ${rs(a.amountPaise)} मिल गए। ${left > 0 ? `अब ${rs(left)} बाकी है।` : left < 0 ? `${rs(-left)} अग्रिम जमा है।` : "उधार पूरा चुक गया।"}`, `${done}${rs(a.amountPaise)} received from ${a.customerName}. ${left > 0 ? `${rs(left)} is still due.` : left < 0 ? `${rs(-left)} is held as advance.` : "Their credit is fully paid."}`),
          card: { title: a.customerName, rows: [{ label: pick(lang, "बाकी उधार", "Credit left"), value: rs(Math.max(left, 0)), tone: left > 0 ? "amber" : "green" }], link: { label: pick(lang, "खाता देखिए", "View ledger"), href: `/customers/${a.customerId}` } },
        },
      };
    }
    case "payments": {
      const done_ = [];
      for (const l of a.lines) done_.push({ l, r: await recordPayment(tx, { customerId: l.customerId, amountPaise: l.amountPaise, method: l.method, allowAdvance: l.allowAdvance }) });
      const total = done_.reduce((sum, x) => sum + x.l.amountPaise, 0);
      const status = (left: number) => (left > 0 ? pick(lang, `${rs(left)} बाकी`, `${rs(left)} left`) : left < 0 ? pick(lang, `${rs(-left)} अग्रिम`, `${rs(-left)} advance`) : pick(lang, "पूरा चुका", "cleared"));
      return {
        resultId: done_[0].r.entry.id,
        revert: { type: "payments_undo", lang, ids: done_.map((x) => x.r.entry.id), what: pick(lang, `${done_.length} लोगों से मिले ${rs(total)}`, `${rs(total)} received from ${done_.length} customers`) },
        reply: {
          reply: pick(lang, `${done}${done_.length} लोगों से कुल ${rs(total)} मिल गए: ${done_.map((x) => `${x.l.customerName} (${status(x.r.balancePaise)})`).join(", ")}।`, `${done}${rs(total)} received from ${done_.length} customers: ${done_.map((x) => `${x.l.customerName} (${status(x.r.balancePaise)})`).join(", ")}.`),
          card: { title: pick(lang, "भुगतान सेव हुए", "Payments saved"), rows: [...done_.map((x) => ({ label: x.l.customerName, value: status(x.r.balancePaise), tone: x.r.balancePaise > 0 ? ("amber" as const) : ("green" as const) })), { label: pick(lang, "कुल मिला", "Total received"), value: rs(total), tone: "green" as const }], link: { label: pick(lang, "ग्राहक देखिए", "View customers"), href: "/customers" } },
        },
      };
    }
    case "payments_undo": {
      for (const id of [...a.ids].reverse()) await removeLedgerEntry(tx, id);
      return {
        resultId: a.ids[0],
        reply: { reply: pick(lang, `${done}हटा दिया: ${a.what}।`, `${done}Taken back: ${a.what}.`), card: { title: pick(lang, "एंट्री हटा दी", "Entries removed"), rows: [{ label: pick(lang, "हटाया", "Removed"), value: a.what, tone: "red" as const }], link: { label: pick(lang, "ग्राहक देखिए", "View customers"), href: "/customers" } } },
      };
    }
    case "withdrawal": {
      await recordCashEntry(tx, { account: a.account, kind: "owner_withdrawal", amountPaise: -a.amountPaise, note: "Owner took out (voice)" });
      return {
        resultId: null,
        reply: {
          reply: pick(lang, `${done}घर के लिए ${rs(a.amountPaise)} निकाले लिख दिए।`, `${done}Noted: ${rs(a.amountPaise)} taken out for yourself.`),
          card: { title: pick(lang, "निकासी सेव हुई", "Withdrawal saved"), rows: [{ label: pick(lang, "रकम", "Amount"), value: rs(a.amountPaise), tone: "red" }], link: { label: pick(lang, "पैसे का पूर्वानुमान", "Cash forecast"), href: "/forecast" } },
        },
      };
    }
    case "stock_in": {
      const after: Record<string, number> = {};
      const groups = new Map<string, StockLine[]>();
      for (const l of a.items) {
        if (l.supplierId) groups.set(l.supplierId, [...(groups.get(l.supplierId) ?? []), l]);
        else after[l.productId] = await addStock(tx, { productId: l.productId, quantity: l.quantity, note: "Stock received (voice)" }); // no known supplier
      }
      let firstId: string | null = null;
      let firstSupplier = "";
      for (const [supplierId, lines] of groups) {
        const result = await recordPurchase(tx, {
          supplierId,
          items: lines.map((l) => ({ productId: l.productId, quantity: l.quantity, unitCostPaise: l.unitCostPaise })),
          paidPaise: groups.size === 1 ? (a.paidPaise ?? undefined) : undefined,
          method: a.method,
          dueInDays: a.dueInDays ?? undefined,
          updateCost: a.updateCost,
        });
        firstId ??= result.purchase.id;
        firstSupplier ||= supplierId;
        Object.assign(after, result.remainingStock);
      }
      const list = a.items.map((l) => `${spoken(l.name)} ${qty(lang, after[l.productId], l.unit)}`).join(", ");
      const names = a.items.map((l) => spoken(l.name)).join(", ");
      // One delivery: cancel it (its bill and payments go too). No supplier at all: take the stock off.
      // Several suppliers at once can't be taken back in one step.
      const revert: Action | undefined =
        groups.size === 1 && a.items.every((l) => l.supplierId) && firstId
          ? { type: "supplier_undo", lang, kind: "delivery", id: firstId, supplierId: firstSupplier, supplierName: a.supplierName ?? "", what: pick(lang, `आया माल (${names})`, `the delivery (${names})`) }
          : groups.size === 0
            ? { type: "adjust", lang, items: a.items.map((l) => ({ productId: l.productId, name: l.name, unit: l.unit, mode: "reduce" as const, quantity: l.quantity, current: after[l.productId], stockAfter: roundQty(after[l.productId] - l.quantity) })) }
            : undefined;
      return {
        resultId: firstId,
        revert,
        reply: {
          reply: pick(lang, `${done}स्टॉक जोड़ दिया। अब: ${list}।`, `${done}Stock added. Now: ${list}.`),
          card: { title: pick(lang, "नया स्टॉक", "Updated stock"), rows: a.items.map((l) => ({ label: spoken(l.name), value: qty(lang, after[l.productId], l.unit), tone: "green" as const })), link: { label: pick(lang, "स्टॉक देखिए", "View stock"), href: "/inventory" } },
        },
      };
    }
    case "adjust": {
      const after: Record<string, number> = {};
      for (const l of a.items) {
        after[l.productId] =
          l.mode === "set"
            ? await setStock(tx, { productId: l.productId, quantity: l.quantity, note: "Stock counted (voice)" })
            : l.mode === "increase"
              ? await addStock(tx, { productId: l.productId, quantity: l.quantity, note: "Stock corrected (voice)" })
              : await reduceStock(tx, { productId: l.productId, quantity: l.quantity, note: "Damaged or removed (voice)" });
      }
      const list = a.items.map((l) => `${spoken(l.name)} ${qty(lang, after[l.productId], l.unit)}`).join(", ");
      // Back by the same amount each count moved, so sales made meanwhile still count.
      const back = a.items
        .map((l) => ({ l, moved: roundQty(after[l.productId] - l.current) }))
        .filter(({ moved }) => moved !== 0)
        .map(({ l, moved }) => ({ productId: l.productId, name: l.name, unit: l.unit, mode: moved > 0 ? ("reduce" as const) : ("increase" as const), quantity: Math.abs(moved), current: after[l.productId], stockAfter: l.current }));
      return { resultId: null, revert: back.length ? { type: "adjust", lang, items: back } : undefined, reply: { reply: pick(lang, `${done}स्टॉक ठीक कर दिया। अब: ${list}।`, `${done}Stock corrected. Now: ${list}.`), card: { title: pick(lang, "स्टॉक", "Stock"), rows: a.items.map((l) => ({ label: spoken(l.name), value: qty(lang, after[l.productId], l.unit) })), link: { label: pick(lang, "स्टॉक देखिए", "View stock"), href: "/inventory" } } } };
    }
    case "expense": {
      const e = await recordExpense(tx, { category: a.category, amountPaise: a.amountPaise, method: a.method, description: a.note ?? undefined, source: "voice" });
      const month = istRange("month");
      // Read through `tx`: a read through the main handle would wait for this transaction, which waits for it.
      const so = (await getExpenseBreakdown(month.start, month.end, tx)).find((x) => x.category === a.category)?.totalPaise ?? 0;
      const name = expenseName(lang, a.category);
      return {
        resultId: e.id,
        revert: { type: "expense_undo", lang, id: e.id, what: pick(lang, `${name} का ${rs(a.amountPaise)} खर्च`, `the ${rs(a.amountPaise)} ${name.toLowerCase()} expense`) },
        reply: {
          reply: pick(lang, `${done}${name} का ${rs(a.amountPaise)} खर्च लिख दिया। इस महीने अब तक ${rs(so)}।`, `${done}${name} expense of ${rs(a.amountPaise)} saved. This month so far: ${rs(so)}.`),
          card: { title: pick(lang, "खर्च सेव हुआ", "Expense saved"), rows: [{ label: name, value: rs(a.amountPaise), tone: "red" as const }, { label: pick(lang, "इस महीने अब तक", "This month so far"), value: rs(so) }], link: { label: pick(lang, "खर्चे देखिए", "View expenses"), href: "/expenses" } },
        },
      };
    }
    case "expense_undo": {
      await removeExpense(tx, a.id);
      return { resultId: a.id, reply: { reply: pick(lang, `${done}हटा दिया: ${a.what}।`, `${done}Taken back: ${a.what}.`), card: { title: pick(lang, "एंट्री हटा दी", "Entry removed"), rows: [{ label: pick(lang, "हटाया", "Removed"), value: a.what, tone: "red" as const }], link: { label: pick(lang, "खर्चे देखिए", "View expenses"), href: "/expenses" } } } };
    }
    case "customer": {
      const c = await addCustomer(tx, { name: a.name, phone: a.phone });
      return { resultId: c.id, reply: { reply: pick(lang, `${done}${a.name} को ग्राहकों में जोड़ दिया।`, `${done}${a.name} added to your customers.`), card: { title: a.name, rows: [{ label: pick(lang, "उधार", "Credit"), value: rs(0) }], link: { label: pick(lang, "खाता देखिए", "View ledger"), href: `/customers/${c.id}` } } } };
    }
    case "product": {
      const p = await addProduct(tx, { name: a.name, category: "Other", unit: a.unit, sellingPricePaise: a.sellingPricePaise, purchasePricePaise: a.purchasePricePaise, openingQty: a.openingQty, minStock: a.minStock, aliases: [a.name.toLowerCase()] });
      return { resultId: p.id, revert: { type: "product_remove", lang, productId: p.id, name: a.name }, reply: { reply: pick(lang, `${done}${a.name} स्टॉक में जोड़ दिया।`, `${done}${a.name} added to your stock.`), card: { title: a.name, rows: [{ label: pick(lang, "स्टॉक", "Stock"), value: qty(lang, a.openingQty, a.unit) }], link: { label: pick(lang, "स्टॉक देखिए", "View stock"), href: "/inventory" } } } };
    }
    case "product_update": {
      const [old] = await tx.select().from(schema.products).where(eq(schema.products.id, a.productId));
      const p = await updateProduct(tx, a.productId, a.changes);
      // The same fields, as they were.
      const was: ProductChanges = {};
      for (const k of Object.keys(a.changes) as (keyof ProductChanges)[]) if (old && a.changes[k] !== undefined) (was as Record<string, unknown>)[k] = old[k];
      return {
        resultId: p.id,
        revert: old && Object.keys(was).length ? { type: "product_update", lang, productId: p.id, name: p.name, changes: was } : undefined,
        reply: {
          reply: pick(lang, `${done}${spoken(p.name)} बदल दिया। बेचने का दाम ${rs(p.sellingPricePaise)}, खरीद ${rs(p.purchasePricePaise)}।`, `${done}${spoken(p.name)} updated. Sells at ${rs(p.sellingPricePaise)}, costs ${rs(p.purchasePricePaise)}.`),
          card: {
            title: p.name,
            rows: [
              { label: pick(lang, "बेचने का दाम", "Selling price"), value: rs(p.sellingPricePaise), tone: "green" },
              { label: pick(lang, "खरीद दाम", "Buying price"), value: rs(p.purchasePricePaise) },
              { label: pick(lang, "कम होने की चेतावनी", "Reorder at"), value: qty(lang, p.minStock, p.unit as Unit) },
            ],
            link: { label: pick(lang, "स्टॉक देखिए", "View stock"), href: "/inventory" },
          },
        },
      };
    }
    case "product_remove": {
      await removeProduct(tx, a.productId);
      return { resultId: a.productId, reply: { reply: pick(lang, `${done}${spoken(a.name)} स्टॉक लिस्ट से हटा दिया।`, `${done}${spoken(a.name)} is off the stock list.`), card: { title: a.name, rows: [{ label: pick(lang, "स्टॉक लिस्ट", "Stock list"), value: pick(lang, "हटा दिया", "Removed"), tone: "red" }], link: { label: pick(lang, "स्टॉक देखिए", "View stock"), href: "/inventory" } } } };
    }
    case "supplier_payment": {
      const r = await recordSupplierPayment(tx, { supplierId: a.supplierId, amountPaise: a.amountPaise, method: a.method, source: "voice", at: a.at ? new Date(a.at) : undefined });
      return {
        resultId: null,
        revert: { type: "supplier_undo", lang, kind: "payment", id: r.paymentId, supplierId: a.supplierId, supplierName: a.supplierName, what: pick(lang, `${a.supplierName} को दिए ${rs(a.amountPaise)}`, `${rs(a.amountPaise)} paid to ${a.supplierName}`) },
        reply: {
          reply: pick(lang, `${done}${a.supplierName} को ${rs(a.amountPaise)} का पेमेंट लिख दिया। ${r.stillOwedPaise > 0 ? `अब ${rs(r.stillOwedPaise)} देना बाकी है।` : "अब कुछ देना बाकी नहीं।"}${r.advancePaise ? ` ${rs(r.advancePaise)} एडवांस में।` : ""}`, `${done}Payment of ${rs(a.amountPaise)} to ${a.supplierName} saved. ${r.stillOwedPaise > 0 ? `${rs(r.stillOwedPaise)} still owed.` : "Nothing owed now."}${r.advancePaise ? ` ${rs(r.advancePaise)} as advance.` : ""}`),
          card: { title: a.supplierName, rows: [{ label: pick(lang, "देना बाकी", "Still owed"), value: rs(r.stillOwedPaise), tone: r.stillOwedPaise > 0 ? "amber" : "green" }], link: { label: pick(lang, "हिसाब देखिए", "View account"), href: `/suppliers/${a.supplierId}` } },
        },
      };
    }
    case "supplier_undo": {
      const owed = a.kind === "payment" ? (await removeSupplierPayment(tx, a.id)).owedPaise : (await cancelPurchase(tx, a.id), (await supplierBalance(tx, a.supplierId)).owedPaise);
      return {
        resultId: a.id,
        reply: {
          reply: pick(lang, `${done}हटा दिया: ${a.what}। ${a.supplierName} को अब ${rs(owed)} देना है।`, `${done}Taken back: ${a.what}. You now owe ${a.supplierName} ${rs(owed)}.`),
          card: { title: pick(lang, "एंट्री हटा दी", "Entry removed"), rows: [{ label: pick(lang, "हटाया", "Removed"), value: a.what, tone: "red" }, { label: pick(lang, "देना बाकी", "Still owed"), value: rs(owed), tone: "amber" }], link: { label: pick(lang, "हिसाब देखिए", "View account"), href: `/suppliers/${a.supplierId}` } },
        },
      };
    }
    case "undo": {
      let balance: number | null = null;
      if (a.target === "sale") {
        const bill = await cancelSale(tx, a.id);
        if (bill.customerId) balance = await getCustomerBalance(tx, bill.customerId);
      } else balance = (await removeLedgerEntry(tx, a.id)).balancePaise;
      const balText = balance == null ? "" : balance < 0 ? pick(lang, ` ${a.customerName} का ${rs(-balance)} एडवांस है।`, ` ${a.customerName} has ${rs(-balance)} in advance.`) : pick(lang, ` ${a.customerName} का उधार अब ${rs(balance)} है।`, ` ${a.customerName}'s udhaar is now ${rs(balance)}.`);
      return {
        resultId: a.id,
        reply: {
          reply: pick(lang, `${done}हटा दिया: ${a.what}।${balText}`, `${done}Taken back: ${a.what}.${balText}`),
          card: {
            title: pick(lang, "एंट्री हटा दी", "Entry removed"),
            rows: [{ label: pick(lang, "हटाया", "Removed"), value: a.what, tone: "red" }, ...(balance != null ? [{ label: pick(lang, "उधार", "Udhaar"), value: balance < 0 ? `${rs(-balance)} advance` : rs(balance), tone: "amber" as const }] : [])],
            link: a.customerId ? { label: pick(lang, "खाता देखिए", "View khata"), href: `/customers/${a.customerId}` } : { label: pick(lang, "बिल देखिए", "View sales"), href: "/sales" },
          },
        },
      };
    }
  }
}

/** Store a draft until the owner answers its preview. */
export async function savePending(action: Action): Promise<string> {
  const db = await getDb();
  const [row] = await db.insert(schema.pendingActions).values({ intent: action.type, payload: action }).returning({ id: schema.pendingActions.id });
  return row.id;
}

const EXPIRES_MS = 15 * 60_000;

const INTENT_OF: Record<Action["type"], IntentName> = { sale: "record_sale", credit: "record_credit", payment: "record_payment", withdrawal: "record_withdrawal", payments: "record_payment", payments_undo: "undo_entry", stock_in: "add_stock", adjust: "adjust_stock", customer: "add_customer", expense: "record_expense", expense_undo: "undo_entry", product: "add_product", product_update: "update_product", product_remove: "remove_product", undo: "undo_entry", supplier_payment: "pay_supplier", supplier_undo: "undo_entry" };

/** What kind of entry is waiting (for reading a change to it: "tel bhi jodo"), or null if none. */
export async function pendingIntent(id: string): Promise<IntentName | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const db = await getDb();
  const [row] = await db.select({ status: schema.pendingActions.status, payload: schema.pendingActions.payload }).from(schema.pendingActions).where(eq(schema.pendingActions.id, id));
  return row?.status === "pending" ? INTENT_OF[(row.payload as Action).type] : null;
}

/**
 * Confirm or cancel a preview. Confirming runs the entry and marks it done in the same
 * transaction, so a double tap or a retry can never save it twice.
 */
export async function decidePending(id: string, decision: "confirm" | "cancel", fallbackLang: Lang = "hinglish"): Promise<AssistantReply & { status: "confirmed" | "cancelled" | "unchanged"; undo?: { id: string } }> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { status: "unchanged", reply: pick(fallbackLang, "यह एंट्री नहीं मिली। दोबारा बोलिए।", "I couldn't find that entry. Please say it again.") };
  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const [row] = await tx.select().from(schema.pendingActions).where(eq(schema.pendingActions.id, id)).for("update");
      if (!row) return { status: "unchanged" as const, reply: pick(fallbackLang, "यह एंट्री नहीं मिली। दोबारा बोलिए।", "I couldn't find that entry. Please say it again.") };
      const action = row.payload as Action;
      const lang = action.lang ?? fallbackLang;
      if (row.status === "confirmed") return { status: "confirmed" as const, reply: pick(lang, "यह पहले ही सेव हो चुका है।", "This was already saved.") };
      if (row.status === "cancelled") return { status: "cancelled" as const, reply: pick(lang, "यह एंट्री रद्द हो चुकी थी। दोबारा बोलिए।", "This entry was cancelled. Please say it again.") };
      if (decision === "cancel" || clockNow().getTime() - row.createdAt.getTime() > EXPIRES_MS) {
        await tx.update(schema.pendingActions).set({ status: "cancelled" }).where(eq(schema.pendingActions.id, id));
        return decision === "cancel"
          ? { status: "cancelled" as const, reply: pick(lang, "ठीक है, कुछ सेव नहीं किया।", "Okay, nothing was saved.") }
          : { status: "cancelled" as const, reply: pick(lang, "यह एंट्री पुरानी हो गई थी, इसलिए सेव नहीं की। दोबारा बोलिए।", "That entry was too old, so I didn't save it. Please say it again.") };
      }
      const { resultId, reply, revert } = await execute(tx, action);
      await tx.update(schema.pendingActions).set({ status: "confirmed", resultId, executedAt: clockNow() }).where(eq(schema.pendingActions.id, id));
      // The way back waits like any preview (and expires like one), behind the "Undo" button.
      const undo = revert ? (await tx.insert(schema.pendingActions).values({ intent: revert.type, payload: revert }).returning({ id: schema.pendingActions.id }))[0] : undefined;
      const next = action.then?.trim();
      const more = next ? { reply: reply.reply + pick(lang, ` अब आगे: "${next}"`, ` Next: "${next}"`), options: [...(reply.options ?? []), { label: pick(lang, `आगे: ${next.slice(0, 40)}`, `Next: ${next.slice(0, 40)}`), say: next }] } : {};
      return { status: "confirmed" as const, ...reply, ...more, ...(undo ? { undo: { id: undo.id } } : {}) };
    });
  } catch (error) {
    // Business rules re-checked at save time (stock sold meanwhile, etc.). Nothing was written.
    if (error instanceof ServiceError) return { status: "unchanged", reply: pick(fallbackLang, `सेव नहीं हो पाया: ${error.message}`, `Couldn't save: ${error.message}`) };
    throw error;
  }
}

export type { Option };

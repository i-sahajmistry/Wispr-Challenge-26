import "server-only";
import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { getDb, schema, type Executor } from "@/lib/db";
import { formatINR as inr, lineTotalPaise, roundQty } from "@/lib/money";
import { addCustomer, getCustomerBalance, recordCredit, recordPayment, removeLedgerEntry } from "@/lib/services/customers";
import { ServiceError } from "@/lib/services/errors";
import { addProduct, addStock, reduceStock, removeProduct, setStock, updateProduct, type ProductChanges } from "@/lib/services/inventory";
import { getFixedCosts } from "@/lib/engine/books";
import { payObligation, recordCashEntry, recordSupplierPayment } from "@/lib/services/cash";
import { recordExpense } from "@/lib/services/expenses";
import { recordPurchase } from "@/lib/services/purchases";
import { cancelPurchase, removeSupplierPayment, supplierBalance } from "@/lib/services/suppliers";
import { moneyIn } from "@/lib/payCheck";
import { addDays, istDate, istDayStart } from "@/lib/time";
import { cancelSale, priceBill, recordSale } from "@/lib/services/sales";
import { pick, qty, rs, spoken, type AssistantReply, type Card, type Lang, type Option } from "./answer";
import { wasSaid, type Intent, type IntentName, type Item } from "./intent";
import { resolve, type Catalog, type CatalogEntry } from "./resolve";
import { normalize } from "./text";

// Voice entries: a message becomes a checked draft (names matched, prices looked up, stock and
// balances checked), shown as a preview. Nothing is written until the owner confirms; the draft
// waits in pending_actions and runs exactly once.

type Unit = (typeof schema.unitEnum.enumValues)[number];
type SaleLine = { productId: string; name: string; unit: Unit; quantity: number; unitPricePaise: number; stockAfter: number; minStock: number };
type StockLine = { productId: string; name: string; unit: Unit; quantity: number; unitCostPaise: number; oldCostPaise: number; supplierId: string | null; stockAfter: number };
type AdjustLine = { productId: string; name: string; unit: Unit; mode: "reduce" | "increase" | "set"; quantity: number; current: number; stockAfter: number };

export type Action =
  | { type: "sale"; lang: Lang; customerId: string | null; newCustomer: string | null; customerName: string | null; items: SaleLine[]; method: "cash" | "upi" | "credit" | "mixed"; paidPaise: number | null }
  | { type: "credit"; lang: Lang; customerId: string | null; newCustomer: string | null; customerName: string; amountPaise: number }
  | { type: "payment"; lang: Lang; customerId: string; customerName: string; amountPaise: number; method: "cash" | "upi"; allowAdvance: boolean }
  | { type: "stock_in"; lang: Lang; supplierName: string | null; items: StockLine[]; paidPaise: number | null; method?: "cash" | "upi"; updateCost: boolean; dueInDays?: number | null }
  | { type: "adjust"; lang: Lang; items: AdjustLine[] }
  | { type: "customer"; lang: Lang; name: string; phone: string | null }
  | { type: "product"; lang: Lang; name: string; unit: Unit; sellingPricePaise: number; purchasePricePaise: number; costGuessed: boolean; openingQty: number; minStock: number }
  | { type: "product_update"; lang: Lang; productId: string; name: string; changes: ProductChanges }
  | { type: "product_remove"; lang: Lang; productId: string; name: string }
  | { type: "undo"; lang: Lang; target: "sale" | "ledger"; id: string; customerId: string | null; customerName: string | null; what: string }
  | { type: "supplier_payment"; lang: Lang; supplierId: string; supplierName: string; amountPaise: number; method: "cash" | "upi"; at: string | null }
  | { type: "supplier_undo"; lang: Lang; kind: "payment" | "delivery"; id: string; supplierId: string; supplierName: string; what: string }
  | { type: "expense"; lang: Lang; category: ExpenseCategory; title: string; amountPaise: number; method: "cash" | "upi"; obligationId: string | null }
  | { type: "withdrawal"; lang: Lang; amountPaise: number; method: "cash" | "upi" };

type ExpenseCategory = NonNullable<Intent["expense_category"]>;

export type Draft = { action: Action; preview: AssistantReply } | { reply: AssistantReply };

export const WRITE_INTENTS = new Set(["record_sale", "record_credit", "record_payment", "add_stock", "adjust_stock", "add_customer", "add_product", "update_product", "remove_product", "undo_entry", "pay_supplier", "record_expense", "owner_withdrawal"]);

const paise = (rupees: number) => Math.round(rupees * 100);

/** Safety net when the parser left the payment out: "udhaar pe diya" is never a cash sale. */
function saidMethod(text: string): "credit" | "upi" | null {
  const t = normalize(text);
  if (/\b(udhaa?r|udhar|credit|khaate|khate)\b/.test(t)) return "credit";
  if (/\b(upi|gpay|phonepe|paytm|online)\b/.test(t)) return "upi";
  return null;
}
const SAVE_Q = (lang: Lang) => pick(lang, "Save karun?", "Shall I save it?");

/** Buttons for paying part of a balance: half of it, or another amount typed in. */
function partOptions(lang: Lang, owedPaise: number, sayPaid: (rupees: number) => string, start: string): Option[] {
  const half = Math.round(owedPaise / 2 / 1000) * 10; // rupees, to the nearest 10
  return [
    ...(half >= 10 && half * 100 < owedPaise ? [{ label: pick(lang, `Sirf ${rs(half * 100)} diye`, `Only ${rs(half * 100)} paid`), say: sayPaid(half) }] : []),
    { label: pick(lang, "Doosri rakam likho", "Type another amount"), say: start, fill: true },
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
        ? pick(lang, `${names.length} ${said} hain: ${names.join(", ")}. Kaun se?`, `There are ${names.length} customers called ${said}: ${names.join(", ")}. Which one?`)
        : pick(lang, `"${said}" se ${names.length} cheezein milti hain: ${names.map(spoken).join(", ")}. Kaunsi?`, `"${said}" could be ${names.map(spoken).join(", ")}. Which one?`),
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
            `"${item.name}" aapke stock mein nahi hai.${guess ? ` Kya aapka matlab ${spoken(guess.name)} tha?` : " Naya saamaan jodna ho to bataiye: naam, unit aur daam."}`,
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
            `${name} ne ${rs(paise(amount))} ka saamaan liya. Udhaar likhun? Agar paise mil gaye the to saamaan ka naam boliye, jaise "${name} ko 2 Maggi bechi", taaki stock bhi kam ho.`,
            `${name} bought ${rs(paise(amount))} of goods. Shall I write it as udhaar? If they paid, tell me the items, like "sold 2 Maggi to ${name}", so the stock goes down too.`,
          ),
          options: [{ label: pick(lang, "Udhaar likho", "Write as udhaar"), say: pick(lang, `${name} ke khaate mein ${amount} rupaye udhaar likh do`, `Write ${amount} rupees of udhaar for ${name}`) }],
        },
      };
    }
    return { reply: { reply: pick(lang, "Kya becha? Saamaan aur matra boliye, jaise: 2 kilo chawal aur ek Maggi.", "What was sold? Say the items and quantities, like: 2 kg rice and one Maggi.") } };
  }
  // "20 ka chawal": one item with no quantity and a single amount said → that amount buys it.
  const items =
    intent.items.length === 1 && intent.items[0].quantity == null && intent.items[0].total_rupees == null && intent.amount_rupees
      ? [{ ...intent.items[0], total_rupees: intent.amount_rupees }]
      : intent.items;
  const r = await resolveItems(items, catalog, lang, text);
  if (!r.ok) return { reply: r.reply };

  const lines: SaleLine[] = [];
  for (const { product, item } of r.lines) {
    const unit = product.unit as Unit;
    let quantity = item.quantity != null ? toProductUnit(item.quantity, item.unit, unit) : null;
    let unitPricePaise = item.price_rupees ? paise(item.price_rupees) : product.sellingPricePaise;
    if (quantity == null && item.total_rupees) {
      // "20 ka chawal": the quantity that money buys at the shop's price.
      const q = item.total_rupees * 100 / product.sellingPricePaise;
      quantity = unit === "kg" || unit === "litre" ? roundQty(q) : Math.max(1, Math.round(q));
    } else if (quantity != null && item.total_rupees && !item.price_rupees) {
      unitPricePaise = Math.round(paise(item.total_rupees) / quantity);
    }
    quantity = roundQty(quantity ?? 1);
    if (quantity <= 0) return { reply: { reply: pick(lang, `${spoken(product.name)} ki matra samajh nahi aayi.`, `I didn't catch how much ${spoken(product.name)}.`) } };
    const already = lines.filter((l) => l.productId === product.id).reduce((s, l) => s + l.quantity, 0);
    if (quantity + already > product.quantity) {
      const have = qty(lang, product.quantity, unit);
      return {
        reply: {
          reply: pick(lang, `${spoken(product.name)} sirf ${have} bacha hai, ${qty(lang, quantity + already, unit)} nahi bech sakte. Agar stock galat hai to boliye "${spoken(product.name)} asal mein itna hai".`, `Only ${have} of ${spoken(product.name)} is in stock, so I can't sell ${qty(lang, quantity + already, unit)}. If the stock is wrong, say "${spoken(product.name)} is actually …".`),
        },
      };
    }
    lines.push({ productId: product.id, name: product.name, unit, quantity, unitPricePaise, stockAfter: roundQty(product.quantity - quantity - already), minStock: product.minStock });
  }

  const customer = pickCustomer(intent.customer, catalog, lang, text);
  if (customer.kind === "ask") return { reply: customer.reply };
  const bill = priceBill(lines, "cash");
  let method: "cash" | "upi" | "credit" | "mixed" = intent.payment_method ?? saidMethod(text) ?? "cash";
  let paidPaise: number | null = null;
  if (intent.paid_rupees != null && paise(intent.paid_rupees) < bill.totalPaise) {
    paidPaise = paise(intent.paid_rupees);
    method = paidPaise > 0 ? "mixed" : "credit";
  }
  const needsCustomer = method === "credit" || method === "mixed";
  if (needsCustomer && customer.kind === "none") {
    return { reply: { reply: pick(lang, "Udhaar kis ke naam likhun? Customer ka naam boliye.", "Whose udhaar is this? Tell me the customer's name.") } };
  }
  const customerId = customer.kind === "found" ? customer.id : null;
  const newCustomer = customer.kind === "new" && needsCustomer ? customer.name : null;
  const customerName = customer.kind === "found" ? customer.name : newCustomer;
  const priced = priceBill(lines, method, paidPaise ?? undefined);

  const list = lines.map((l) => `${qty(lang, l.quantity, l.unit)} ${spoken(l.name)} ${rs(lineTotalPaise(l.quantity, l.unitPricePaise))}`).join(", ");
  const payText =
    method === "cash"
      ? pick(lang, "cash mein", "paid in cash")
      : method === "upi"
        ? pick(lang, "UPI se", "paid by UPI")
        : method === "credit"
          ? pick(lang, `${customerName} ke udhaar mein`, `on udhaar for ${customerName}`)
          : pick(lang, `${rs(priced.paidPaise)} abhi mile, ${rs(priced.outstandingPaise)} ${customerName} ke udhaar mein`, `${rs(priced.paidPaise)} paid now, ${rs(priced.outstandingPaise)} on udhaar for ${customerName}`);
  const newNote = newCustomer ? pick(lang, ` ${newCustomer} naye customer hain, unhe bhi jod dunga.`, ` ${newCustomer} is a new customer; I'll add them too.`) : "";
  const action: Action = { type: "sale", lang, customerId, newCustomer, customerName, items: lines, method, paidPaise };
  const card: Card = {
    title: pick(lang, "Naya bill", "New bill"),
    rows: [
      ...lines.map((l) => ({ label: `${spoken(l.name)} × ${qty(lang, l.quantity, l.unit)}`, value: rs(lineTotalPaise(l.quantity, l.unitPricePaise)) })),
      { label: pick(lang, "Kul", "Total"), value: rs(priced.totalPaise), tone: "green" as const },
      { label: pick(lang, "Payment", "Payment"), value: method === "cash" ? "Cash" : method === "upi" ? "UPI" : method === "credit" ? pick(lang, "Udhaar", "Udhaar") : pick(lang, "Part udhaar", "Part udhaar"), tone: needsCustomer ? ("amber" as const) : undefined },
      ...(customerName ? [{ label: pick(lang, "Customer", "Customer"), value: customerName + (newCustomer ? pick(lang, " (naya)", " (new)") : "") }] : []),
    ],
  };
  return {
    action,
    preview: { reply: pick(lang, `Bill: ${list}. Kul ${rs(priced.totalPaise)}, ${payText}.${newNote} ${SAVE_Q(lang)}`, `Bill: ${list}. Total ${rs(priced.totalPaise)}, ${payText}.${newNote} ${SAVE_Q(lang)}`), card },
  };
}

async function draftCredit(intent: Intent, catalog: Catalog, text: string): Promise<Draft> {
  const lang = intent.language;
  const customer = pickCustomer(intent.customer, catalog, lang, text);
  if (customer.kind === "ask") return { reply: customer.reply };
  if (customer.kind === "none") return { reply: { reply: pick(lang, "Udhaar kis ke naam likhun?", "Whose udhaar should I write this under?") } };
  const amount = intent.amount_rupees ?? intent.items.reduce((s, i) => s + (i.total_rupees ?? 0), 0);
  if (!amount || amount <= 0) return { reply: { reply: pick(lang, `${customer.name} ke naam kitne rupaye ka udhaar likhun?`, `How much udhaar should I write for ${customer.name}?`) } };
  const amountPaise = paise(amount);
  const db = await getDb();
  const before = customer.kind === "found" ? await getCustomerBalance(db, customer.id) : 0;
  const action: Action = { type: "credit", lang, customerId: customer.kind === "found" ? customer.id : null, newCustomer: customer.kind === "new" ? customer.name : null, customerName: customer.name, amountPaise };
  const reply =
    customer.kind === "new"
      ? pick(lang, `${customer.name} naye customer hain. Unhe jod kar ${rs(amountPaise)} udhaar likhun?`, `${customer.name} is a new customer. Add them and write ${rs(amountPaise)} of udhaar?`)
      : pick(lang, `${customer.name} ke khaate mein ${rs(amountPaise)} udhaar likhun? Baaki ${rs(before)} se ${rs(before + amountPaise)} ho jayega.`, `Write ${rs(amountPaise)} of udhaar for ${customer.name}? Their balance goes from ${rs(before)} to ${rs(before + amountPaise)}.`);
  return {
    action,
    preview: {
      reply,
      card: {
        title: pick(lang, "Udhaar", "Udhaar"),
        rows: [
          { label: pick(lang, "Customer", "Customer"), value: customer.name + (customer.kind === "new" ? pick(lang, " (naya)", " (new)") : "") },
          { label: pick(lang, "Udhaar", "Udhaar"), value: rs(amountPaise), tone: "amber" },
          { label: pick(lang, "Naya baaki", "New balance"), value: rs(before + amountPaise) },
        ],
      },
    },
  };
}

async function draftPayment(intent: Intent, catalog: Catalog, text: string): Promise<Draft> {
  const lang = intent.language;
  if (!intent.customer) return { reply: { reply: pick(lang, "Kisne paise diye? Customer ka naam boliye.", "Who paid? Tell me the customer's name.") } };
  const m = resolve(intent.customer, catalog.customers);
  if (m.status === "ambiguous") return { reply: whichOne(lang, intent.customer, m.options, text, "customer") };
  if (m.status === "none") {
    const guess = m.suggestions[0];
    return {
      reply: {
        reply: pick(lang, `"${intent.customer}" ka koi khaata nahi mila.${guess ? ` Kya aapka matlab ${guess.name} tha?` : ""}`, `No account found for "${intent.customer}".${guess ? ` Did you mean ${guess.name}?` : ""}`),
        options: guess ? [{ label: guess.name, say: withName(text, intent.customer, guess.name) }] : undefined,
      },
    };
  }
  const db = await getDb();
  const balance = await getCustomerBalance(db, m.entry.id);
  const name = m.entry.name;
  const amountPaise = intent.amount_rupees ? paise(intent.amount_rupees) : balance; // "udhaar chuka diya" = the whole balance
  if (amountPaise <= 0) return { reply: { reply: pick(lang, `${name} ka koi udhaar baaki nahi hai. Kitne rupaye mile?`, `${name} has no udhaar pending. How much did they pay?`) } };
  const method = intent.payment_method === "upi" ? "upi" : "cash";
  const advance = amountPaise > balance;
  const after = balance - amountPaise;
  const action: Action = { type: "payment", lang, customerId: m.entry.id, customerName: name, amountPaise, method, allowAdvance: advance };
  const how = method === "upi" ? "UPI" : "cash";
  // "Udhaar wapis diya" with no amount is taken as the whole balance; part of it is one tap away.
  const whole = !intent.amount_rupees && !advance;
  const options: Option[] | undefined = whole ? partOptions(lang, balance, (r) => pick(lang, `${name} ne ${r} rupaye ${how} diye`, `${name} paid ${r} rupees by ${how}`), pick(lang, `${name} ne `, `${name} paid `)) : undefined;
  const reply = (whole ? pick(lang, `Poora udhaar maan raha hoon. Kam diye ho to rakam boliye. `, `Taking it as the full udhaar. If they paid less, say the amount. `) : "") + (advance && balance <= 0
    ? pick(lang, `${name} ka koi udhaar baaki nahi hai. ${inr(amountPaise)} lene par poora advance jama hoga. Agar unhone saamaan liya tha to "${name} ko … becha" boliye. ${SAVE_Q(lang)}`, `${name} owes nothing, so ${inr(amountPaise)} would be held as advance. If they bought goods, say "sold … to ${name}" instead. ${SAVE_Q(lang)}`)
    : advance
    ? pick(lang, `${name} ka sirf ${inr(Math.max(balance, 0))} udhaar baaki hai. ${inr(amountPaise)} lene par ${inr(-after)} advance jama ho jayega. ${SAVE_Q(lang)}`, `${name} owes only ${inr(Math.max(balance, 0))}. Taking ${inr(amountPaise)} leaves ${inr(-after)} as advance. ${SAVE_Q(lang)}`)
    : pick(lang, `${name} se ${inr(amountPaise)} ${how} mile. Baaki udhaar ${inr(balance)} se ${inr(after)} ho jayega. ${SAVE_Q(lang)}`, `${inr(amountPaise)} received from ${name} by ${how}. Their udhaar goes from ${inr(balance)} to ${inr(after)}. ${SAVE_Q(lang)}`));
  return {
    action,
    preview: {
      reply,
      options,
      card: {
        title: pick(lang, "Payment mila", "Payment received"),
        rows: [
          { label: pick(lang, "Customer", "Customer"), value: name },
          { label: pick(lang, "Mila", "Received"), value: `${inr(amountPaise)} (${how})`, tone: "green" },
          { label: pick(lang, "Baaki udhaar", "Udhaar left"), value: after >= 0 ? inr(after) : pick(lang, `${inr(-after)} advance`, `${inr(-after)} advance`), tone: after > 0 ? "amber" : "green" },
        ],
      },
    },
  };
}

async function draftStockIn(intent: Intent, catalog: Catalog, text: string): Promise<Draft> {
  const lang = intent.language;
  if (!intent.items.length) return { reply: { reply: pick(lang, "Kya aaya? Saamaan aur matra boliye, jaise: 20 kilo cheeni aayi.", "What came in? Say the items and quantities, like: 20 kg sugar arrived.") } };
  const missing = intent.items.find((i) => i.quantity == null);
  if (missing) return { reply: { reply: pick(lang, `${missing.name} kitna aaya?`, `How much ${missing.name} came in?`) } };
  const r = await resolveItems(intent.items, catalog, lang, text);
  if (!r.ok) return { reply: r.reply };

  let supplierId: string | null = null;
  let supplierName: string | null = null;
  let supplierNote = "";
  if (intent.supplier) {
    const s = resolve(intent.supplier, catalog.suppliers);
    if (s.status === "found") [supplierId, supplierName] = [s.entry.id, s.entry.name];
    else supplierNote = pick(lang, ` "${intent.supplier}" naam ka supplier nahi mila, isliye har saamaan ke apne supplier ke naam likhunga.`, ` I couldn't find a supplier called "${intent.supplier}", so each item goes under its usual supplier.`);
  }
  const lines: StockLine[] = r.lines.map(({ product, item }) => {
    const unit = product.unit as Unit;
    const quantity = roundQty(toProductUnit(item.quantity!, item.unit, unit));
    const unitCostPaise = item.cost_rupees ? paise(item.cost_rupees) : item.total_rupees ? Math.round(paise(item.total_rupees) / quantity) : product.purchasePricePaise;
    return { productId: product.id, name: product.name, unit, quantity, unitCostPaise, oldCostPaise: product.purchasePricePaise, supplierId: supplierId ?? product.supplierId, stockAfter: roundQty(product.quantity + quantity) };
  });
  if (lines.some((l) => l.quantity <= 0)) return { reply: { reply: pick(lang, "Matra samajh nahi aayi, dobara boliye.", "I didn't catch the quantity; please say it again.") } };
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
  const from = action.supplierName ? pick(lang, `, ${action.supplierName} se`, ` from ${action.supplierName}`) : "";
  const credit = dueInDays ?? main?.creditDays ?? 0;
  const due = new Date(Date.now() + credit * 86_400_000).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
  const payText =
    paidPaise == null || (paidPaise === 0 && dueInDays != null)
      ? credit > 0
        ? pick(lang, `${credit} din ka udhaar, ${due} tak dena hai`, `on ${credit} days' credit, due by ${due}`)
        : pick(lang, "pura paisa diya", "paid in full")
      : paidPaise >= totalPaise
        ? pick(lang, `pura paisa ${said === "upi" ? "UPI se" : "cash mein"} diya`, `paid in full by ${said === "upi" ? "UPI" : "cash"}`)
        : paidPaise === 0 ? pick(lang, `${rs(totalPaise)} supplier ko dena baaki`, `${rs(totalPaise)} owed to the supplier`) : pick(lang, `${rs(paidPaise)} diye, ${rs(totalPaise - paidPaise)} baaki`, `${rs(paidPaise)} paid, ${rs(totalPaise - paidPaise)} owed`);
  const costNote = lines
    .filter((l) => l.unitCostPaise !== l.oldCostPaise)
    .map((l) => pick(lang, ` ${spoken(l.name)} ka khareed daam ${rs(l.oldCostPaise)} se ${rs(l.unitCostPaise)} ho jayega.`, ` ${spoken(l.name)}'s buying price changes from ${rs(l.oldCostPaise)} to ${rs(l.unitCostPaise)}.`))
    .join("");
  return {
    action,
    preview: {
      reply: pick(lang, `Stock aaya: ${list}${from}. Kul ${rs(totalPaise)}, ${payText}.${costNote}${supplierNote} ${SAVE_Q(lang)}`, `Stock in: ${list}${from}. Total ${rs(totalPaise)}, ${payText}.${costNote}${supplierNote} ${SAVE_Q(lang)}`),
      card: {
        title: pick(lang, "Stock aaya", "Stock received"),
        rows: [
          ...lines.map((l) => ({ label: spoken(l.name), value: `+${qty(lang, l.quantity, l.unit)} → ${qty(lang, l.stockAfter, l.unit)}`, tone: "green" as const })),
          { label: pick(lang, "Kul khareed", "Total cost"), value: rs(totalPaise) },
          ...(action.supplierName ? [{ label: "Supplier", value: action.supplierName }] : []),
          ...((paidPaise == null || (paidPaise === 0 && dueInDays != null)) && credit > 0 ? [{ label: pick(lang, "Dena hai", "Due"), value: due, tone: "amber" as const }] : []),
        ],
      },
    },
  };
}

async function draftAdjust(intent: Intent, catalog: Catalog, text: string): Promise<Draft> {
  const lang = intent.language;
  if (!intent.items.length || intent.items.some((i) => i.quantity == null)) return { reply: { reply: pick(lang, "Kis cheez ka stock aur kitna? Jaise: 2 ande toot gaye, ya Maggi asal mein 10 hai.", "Which item and how much? For example: 2 eggs broke, or Maggi is actually 10.") } };
  const r = await resolveItems(intent.items, catalog, lang, text);
  if (!r.ok) return { reply: r.reply };
  const mode = intent.stock_change ?? "reduce";
  const lines: AdjustLine[] = [];
  for (const { product, item } of r.lines) {
    const unit = product.unit as Unit;
    const quantity = roundQty(toProductUnit(item.quantity!, item.unit, unit));
    const stockAfter = mode === "set" ? quantity : mode === "increase" ? roundQty(product.quantity + quantity) : roundQty(product.quantity - quantity);
    if (stockAfter < 0) return { reply: { reply: pick(lang, `${spoken(product.name)} sirf ${qty(lang, product.quantity, unit)} hai, ${qty(lang, quantity, unit)} kam nahi kar sakte.`, `Only ${qty(lang, product.quantity, unit)} of ${spoken(product.name)} is in stock; can't remove ${qty(lang, quantity, unit)}.`) } };
    lines.push({ productId: product.id, name: product.name, unit, mode, quantity, current: product.quantity, stockAfter });
  }
  const list = lines.map((l) => pick(lang, `${spoken(l.name)} ${qty(lang, l.current, l.unit)} se ${qty(lang, l.stockAfter, l.unit)}`, `${spoken(l.name)} from ${qty(lang, l.current, l.unit)} to ${qty(lang, l.stockAfter, l.unit)}`)).join(", ");
  return {
    action: { type: "adjust", lang, items: lines },
    preview: {
      reply: pick(lang, `Stock theek karun: ${list}? ${SAVE_Q(lang)}`, `Correct the stock: ${list}? ${SAVE_Q(lang)}`),
      card: { title: pick(lang, "Stock badlaav", "Stock correction"), rows: lines.map((l) => ({ label: spoken(l.name), value: `${qty(lang, l.current, l.unit)} → ${qty(lang, l.stockAfter, l.unit)}`, tone: l.stockAfter < l.current ? ("amber" as const) : ("green" as const) })) },
    },
  };
}

function draftCustomer(intent: Intent, catalog: Catalog): Draft {
  const lang = intent.language;
  const name = intent.customer?.trim().replace(/\b\w/g, (c) => c.toUpperCase());
  if (!name) return { reply: { reply: pick(lang, "Naye customer ka naam boliye.", "What's the new customer's name?") } };
  const exact = catalog.customers.find((c) => normalize(c.name) === normalize(name));
  if (exact) return { reply: { reply: pick(lang, `${exact.name} pehle se aapke customers mein hain.`, `${exact.name} is already one of your customers.`) } };
  const similar = resolve(name, catalog.customers);
  const note = similar.status === "found" ? pick(lang, ` (Dhyan dein: ${similar.entry.name} pehle se hain.)`, ` (Note: ${similar.entry.name} already exists.)`) : "";
  const phone = intent.phone?.replace(/\D/g, "").slice(-10) || null;
  return {
    action: { type: "customer", lang, name, phone },
    preview: {
      reply: pick(lang, `Naya customer jodun: ${name}${phone ? `, phone ${phone}` : ""}?${note}`, `Add a new customer: ${name}${phone ? `, phone ${phone}` : ""}?${note}`),
      card: { title: pick(lang, "Naya customer", "New customer"), rows: [{ label: pick(lang, "Naam", "Name"), value: name }, ...(phone ? [{ label: "Phone", value: phone }] : [])] },
    },
  };
}

const UNIT_FROM_SAID: Record<string, Unit> = { kg: "kg", kilo: "kg", gram: "kg", g: "kg", litre: "litre", liter: "litre", ml: "litre", l: "litre", packet: "packet", piece: "piece", bottle: "bottle", dozen: "dozen", darjan: "dozen" };

function draftProduct(intent: Intent, catalog: Catalog): Draft {
  const lang = intent.language;
  const item = intent.items[0] ?? (intent.products[0] ? { name: intent.products[0], quantity: null, unit: null, price_rupees: null, cost_rupees: null, total_rupees: null } : null);
  if (!item) return { reply: { reply: pick(lang, "Naye saamaan ka naam, unit aur daam boliye. Jaise: naya product Pepsi 500ml, bottle, 40 rupaye.", "Tell me the new product's name, unit and price. For example: new product Pepsi 500ml, bottle, 40 rupees.") } };
  const name = item.name.trim().replace(/\b\w/g, (c) => c.toUpperCase());
  const exact = resolve(name, catalog.products);
  if (exact.status === "found" && normalize(exact.entry.name) === normalize(name)) return { reply: { reply: pick(lang, `${exact.entry.name} pehle se stock mein hai.`, `${exact.entry.name} is already in your stock.`) } };
  const price = item.price_rupees ?? item.total_rupees;
  if (!price) return { reply: { reply: pick(lang, `${name} kitne mein bechte hain? Bechne ka daam boliye.`, `What do you sell ${name} for? Tell me the selling price.`) } };
  const unit = UNIT_FROM_SAID[(item.unit ?? "").toLowerCase()] ?? "packet";
  const sellingPricePaise = paise(price);
  const costGuessed = !item.cost_rupees;
  const purchasePricePaise = item.cost_rupees ? paise(item.cost_rupees) : Math.round(sellingPricePaise * 0.85);
  const openingQty = item.quantity ? roundQty(toProductUnit(item.quantity, item.unit, unit)) : 0;
  const minStock = unit === "kg" || unit === "litre" ? 5 : 6;
  const guessNote = costGuessed ? pick(lang, ` Khareed daam nahi bataya, isliye ${rs(purchasePricePaise)} maan raha hoon.`, ` You didn't say the buying price, so I'm using ${rs(purchasePricePaise)}.`) : "";
  return {
    action: { type: "product", lang, name, unit, sellingPricePaise, purchasePricePaise, costGuessed, openingQty, minStock },
    preview: {
      reply: pick(lang, `Naya saamaan jodun: ${name}, ${rs(sellingPricePaise)} prati ${qty(lang, 1, unit).replace(/^1 /, "")}${openingQty ? `, stock ${qty(lang, openingQty, unit)}` : ""}?${guessNote}`, `Add a new product: ${name}, ${rs(sellingPricePaise)} per ${qty(lang, 1, unit).replace(/^1 /, "")}${openingQty ? `, ${qty(lang, openingQty, unit)} in stock` : ""}?${guessNote}`),
      card: {
        title: pick(lang, "Naya saamaan", "New product"),
        rows: [
          { label: pick(lang, "Naam", "Name"), value: name },
          { label: pick(lang, "Bechne ka daam", "Selling price"), value: rs(sellingPricePaise), tone: "green" },
          { label: pick(lang, "Khareed daam", "Buying price"), value: rs(purchasePricePaise) + (costGuessed ? pick(lang, " (andaaza)", " (estimate)") : "") },
          { label: pick(lang, "Shuru ka stock", "Opening stock"), value: qty(lang, openingQty, unit) },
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
  const found = await oneProduct(intent, catalog, text, "Kis saamaan ka daam badalna hai? Jaise: Maggi ka rate 15 kar do.", "Which product should I change? For example: make Maggi's price 15.");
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
    if (taken) return { reply: { reply: pick(lang, `${taken.name} naam ka saamaan pehle se hai. Koi aur naam boliye.`, `There's already a product called ${taken.name}. Please pick another name.`) } };
    changes.name = newName;
    changes.aliases = [...new Set([...(p.aliases ?? []), p.name.toLowerCase()])]; // the old name still works by voice
  }
  const rows: Card["rows"] = [];
  const parts: string[] = [];
  const partsEn: string[] = [];
  if (changes.name) {
    rows.push({ label: pick(lang, "Naam", "Name"), value: `${p.name} → ${changes.name}` });
    parts.push(`naam ${changes.name}`);
    partsEn.push(`name to ${changes.name}`);
  }
  if (changes.sellingPricePaise != null) {
    if (changes.sellingPricePaise === p.sellingPricePaise) delete changes.sellingPricePaise;
    else {
      rows.push({ label: pick(lang, "Bechne ka daam", "Selling price"), value: `${rs(p.sellingPricePaise)} → ${rs(changes.sellingPricePaise)}`, tone: "green" });
      parts.push(`bechne ka daam ${rs(p.sellingPricePaise)} se ${rs(changes.sellingPricePaise)}`);
      partsEn.push(`selling price from ${rs(p.sellingPricePaise)} to ${rs(changes.sellingPricePaise)}`);
    }
  }
  if (changes.purchasePricePaise != null) {
    if (changes.purchasePricePaise === p.purchasePricePaise) delete changes.purchasePricePaise;
    else {
      rows.push({ label: pick(lang, "Khareed daam", "Buying price"), value: `${rs(p.purchasePricePaise)} → ${rs(changes.purchasePricePaise)}` });
      parts.push(`khareed daam ${rs(p.purchasePricePaise)} se ${rs(changes.purchasePricePaise)}`);
      partsEn.push(`buying price from ${rs(p.purchasePricePaise)} to ${rs(changes.purchasePricePaise)}`);
    }
  }
  if (changes.minStock != null) {
    if (changes.minStock === p.minStock) delete changes.minStock;
    else {
      rows.push({ label: pick(lang, "Kam hone ki chetavni", "Reorder at"), value: `${qty(lang, p.minStock, unit)} → ${qty(lang, changes.minStock, unit)}` });
      parts.push(`kam hone ki chetavni ${qty(lang, p.minStock, unit)} se ${qty(lang, changes.minStock, unit)}`);
      partsEn.push(`reorder alert at ${qty(lang, changes.minStock, unit)}`);
    }
  }
  if (!rows.length) {
    const same = item?.price_rupees || item?.cost_rupees || intent.min_stock != null;
    return {
      reply: {
        reply: same
          ? pick(lang, `${spoken(p.name)} mein yeh pehle se hi hai, kuch badalna nahi pada.`, `${spoken(p.name)} already has that; nothing to change.`)
          : pick(lang, `${spoken(p.name)} mein kya badalna hai? Bechne ka daam ${rs(p.sellingPricePaise)}, khareed daam ${rs(p.purchasePricePaise)} hai. Jaise boliye: ${spoken(p.name)} ka rate 15 kar do.`, `What should I change for ${spoken(p.name)}? It sells at ${rs(p.sellingPricePaise)} and costs ${rs(p.purchasePricePaise)}. For example: make ${spoken(p.name)}'s price 15.`),
      },
    };
  }
  const sell = changes.sellingPricePaise ?? p.sellingPricePaise;
  const cost = changes.purchasePricePaise ?? p.purchasePricePaise;
  const loss = sell < cost ? pick(lang, ` Dhyan dein: bechne ka daam khareed se kam hai, har ${qty(lang, 1, unit).replace(/^1 /, "")} par ghaata hoga.`, ` Note: it would sell below its buying price, at a loss.`) : "";
  return {
    action: { type: "product_update", lang, productId: p.id, name: p.name, changes },
    preview: {
      reply: pick(lang, `${spoken(p.name)}: ${parts.join(", ")} karun?${loss} Purane bill nahi badlenge.`, `${spoken(p.name)}: change the ${partsEn.join(", ")}?${loss} Past bills stay as they were.`),
      card: { title: pick(lang, `${p.name} badlo`, `Edit ${p.name}`), rows },
    },
  };
}

async function draftRemoveProduct(intent: Intent, catalog: Catalog, text: string): Promise<Draft> {
  const lang = intent.language;
  const found = await oneProduct(intent, catalog, text, "Kaunsa saamaan stock list se hatana hai?", "Which product should I take off the stock list?");
  if (!found.ok) return { reply: found.reply };
  const p = found.product;
  const unit = p.unit as Unit;
  const left = p.quantity > 0 ? pick(lang, ` Abhi ${qty(lang, p.quantity, unit)} stock mein hai.`, ` ${qty(lang, p.quantity, unit)} is still in stock.`) : "";
  return {
    action: { type: "product_remove", lang, productId: p.id, name: p.name },
    preview: {
      reply: pick(lang, `${spoken(p.name)} ko stock list se hata dun?${left} Purane bill aur report mein yeh rahega.`, `Take ${spoken(p.name)} off the stock list?${left} Old bills and reports keep it.`),
      card: {
        title: pick(lang, "Saamaan hatao", "Remove product"),
        rows: [
          { label: pick(lang, "Naam", "Name"), value: p.name, tone: "red" },
          { label: pick(lang, "Stock", "Stock"), value: qty(lang, p.quantity, unit) },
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
      if (!latest) return { reply: { reply: pick(lang, `${s.entry.name} ki hataane layak koi entry nahi mili.`, `I couldn't find an entry for ${s.entry.name} to take back.`) } };
      return draftSupplierUndo(lang, latest);
    }
  }
  let customer: { id: string; name: string } | null = null;
  if (intent.customer) {
    const m = resolve(intent.customer, catalog.customers);
    if (m.status === "ambiguous") return { reply: whichOne(lang, intent.customer, m.options, text, "customer") };
    if (m.status === "none") return { reply: { reply: pick(lang, `"${intent.customer}" ka koi khaata nahi mila.`, `No account found for "${intent.customer}".`) } };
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
    const whose = customer ? pick(lang, `${customer.name} ki `, `${customer.name}'s `) : "";
    return { reply: { reply: pick(lang, `${whose}hataane layak koi entry nahi mili.`, `I couldn't find ${whose ? whose : "an "}entry to take back.`) } };
  }

  let name = customer?.name ?? null;
  if (!name && found.customerId) [{ name }] = await db.select({ name: schema.customers.name }).from(schema.customers).where(eq(schema.customers.id, found.customerId));
  const bill = found.saleId ? (await db.select().from(S).where(eq(S.id, found.saleId)))[0] : undefined;
  const items = bill?.hasItems ? await billLines(bill.id, lang) : "";
  const amount = Math.abs(found.amountPaise);
  const at = when(found.at);
  const what = found.isPayment
    ? pick(lang, `${name} ka ${rs(amount)} payment`, `${name}'s ${rs(amount)} payment`)
    : bill && bill.hasItems
      ? pick(lang, `${rs(bill.totalPaise)} ka bill${name ? ` (${name})` : ""}: ${items}`, `the ${rs(bill.totalPaise)} bill${name ? ` (${name})` : ""}: ${items}`)
      : pick(lang, `${name} ka ${rs(amount)} udhaar`, `${name}'s ${rs(amount)} udhaar`);
  const before = found.customerId ? await getCustomerBalance(db, found.customerId) : 0;
  const owedOnBill = bill ? bill.totalPaise - bill.paidPaise : found.isPayment ? 0 : amount;
  const after = found.isPayment ? before + amount : before - owedOnBill;
  if (!found.isPayment && found.customerId && after < 0) {
    return {
      reply: {
        reply: pick(lang, `${name} ne iske baad paise diye hain, isliye ${bill?.hasItems ? `yeh ${rs(bill.totalPaise)} ka bill` : `yeh ${rs(amount)} ka udhaar`} (${at}) hataane se unka ${rs(-after)} advance ban jayega. Agar woh payment bhi galat tha to pehle use hataiye: "${name} ka aakhri payment hatao".`, `${name} has paid since then, so taking back ${bill?.hasItems ? `the ${rs(bill.totalPaise)} bill` : `the ${rs(amount)} udhaar`} (${at}) would leave them ${rs(-after)} in advance. If that payment was also wrong, take it back first: "remove ${name}'s last payment".`),
      },
    };
  }
  const effects: string[] = [];
  const effectsEn: string[] = [];
  if (bill?.hasItems) {
    effects.push("saamaan wapas stock mein jayega");
    effectsEn.push("the items go back into stock");
  }
  if (found.customerId && (found.isPayment || owedOnBill > 0)) {
    effects.push(`${name} ka udhaar ${rs(before)} se ${after < 0 ? `${rs(-after)} advance` : rs(after)} ho jayega`);
    effectsEn.push(`${name}'s udhaar goes from ${rs(before)} to ${after < 0 ? `${rs(-after)} advance` : rs(after)}`);
  }
  if (bill && bill.paidPaise > 0) {
    effects.push(`${rs(bill.paidPaise)} galle ke hisaab se kam hoga`);
    effectsEn.push(`${rs(bill.paidPaise)} comes off the cash count`);
  }
  const capital = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
  const effectText = effects.length ? pick(lang, ` ${capital(effects.join(", "))}.`, ` ${capital(effectsEn.join("; "))}.`) : "";
  return {
    action: { type: "undo", lang, target: found.target, id: found.id, customerId: found.customerId, customerName: name, what },
    preview: {
      reply: pick(lang, `Yeh entry hataun: ${what}, ${at}?${effectText}`, `Take back ${what}, from ${at}?${effectText}`),
      card: {
        title: pick(lang, bill && !found.isPayment ? "Bill cancel" : "Entry hatao", bill && !found.isPayment ? "Cancel bill" : "Remove entry"),
        rows: [
          { label: pick(lang, "Entry", "Entry"), value: found.isPayment ? pick(lang, "Payment mila", "Payment received") : bill?.hasItems ? pick(lang, "Bill", "Bill") : pick(lang, "Udhaar", "Udhaar") },
          ...(name ? [{ label: pick(lang, "Customer", "Customer"), value: name }] : []),
          ...(items ? [{ label: pick(lang, "Saamaan", "Items"), value: items }] : []),
          { label: pick(lang, "Rakam", "Amount"), value: rs(found.isPayment ? amount : (bill?.totalPaise ?? amount)), tone: "red" },
          { label: pick(lang, "Kab", "When"), value: at },
          ...(found.customerId && (found.isPayment || owedOnBill > 0) ? [{ label: pick(lang, "Naya baaki", "New balance"), value: after < 0 ? pick(lang, `${rs(-after)} advance`, `${rs(-after)} advance`) : rs(after), tone: "amber" as const }] : []),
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
    const what = pick(lang, `${name} ko diya ${rs(amount)} payment (${first.method === "upi" ? "UPI" : "cash"})`, `the ${rs(amount)} payment to ${name} (${first.method === "upi" ? "UPI" : "cash"})`);
    const owedAfter = balance.owedPaise + onBills;
    return {
      action: { type: "supplier_undo", lang, kind: "payment", id: e.id, supplierId: e.supplierId, supplierName: name, what },
      preview: {
        reply: pick(lang, `Yeh entry hataun: ${what}, ${at}? ${name} ko dena ${rs(balance.owedPaise)} se ${rs(owedAfter)} ho jayega.`, `Take back ${what}, from ${at}? What you owe ${name} goes from ${rs(balance.owedPaise)} to ${rs(owedAfter)}.`),
        card: {
          title: pick(lang, "Payment hatao", "Remove payment"),
          rows: [
            { label: "Supplier", value: name },
            { label: pick(lang, "Rakam", "Amount"), value: rs(amount), tone: "red" },
            { label: pick(lang, "Kab", "When"), value: at },
            { label: pick(lang, "Dena hoga", "You'll owe"), value: rs(owedAfter), tone: "amber" },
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
    return { reply: { reply: pick(lang, `${spoken(short.name)} ka ${qty(lang, short.quantity, short.unit as Unit)} aaya tha, ab sirf ${qty(lang, short.have, short.unit as Unit)} bacha hai, yaani kuch bik chuka. Yeh maal cancel nahi ho sakta; stock theek karna ho to boliye "${spoken(short.name)} asal mein itna hai".`, `${qty(lang, short.quantity, short.unit as Unit)} of ${spoken(short.name)} came in but only ${qty(lang, short.have, short.unit as Unit)} is left, so some is sold. This delivery can't be cancelled; to fix the count, say "${spoken(short.name)} is actually …".`) } };
  }
  const list = lines.slice(0, 4).map((l) => `${qty(lang, l.quantity, l.unit as Unit)} ${spoken(l.name)}`).join(", ") + (lines.length > 4 ? ` +${lines.length - 4}` : "");
  const paidOnIt = (await db.select({ total: sql<number>`coalesce(sum(${P.amountPaise}), 0)`.mapWith(Number) }).from(P).where(eq(P.purchaseId, e.id)))[0].total;
  const owedOnIt = Math.max(bill.totalPaise - bill.paidPaise - paidOnIt, 0);
  const what = pick(lang, `${name} se aaya ${rs(bill.totalPaise)} ka maal: ${list}`, `the ${rs(bill.totalPaise)} delivery from ${name}: ${list}`);
  const effects = [pick(lang, "Saamaan stock se hatega", "The items come off stock")];
  if (owedOnIt > 0) effects.push(pick(lang, `${name} ko dena ${rs(balance.owedPaise)} se ${rs(balance.owedPaise - owedOnIt)} ho jayega`, `you'll owe ${name} ${rs(balance.owedPaise - owedOnIt)} instead of ${rs(balance.owedPaise)}`));
  if (paidOnIt > 0) effects.push(pick(lang, `is par diye ${rs(paidOnIt)} advance ban jayenge`, `the ${rs(paidOnIt)} paid on it becomes advance`));
  if (bill.paidPaise > 0) effects.push(pick(lang, `delivery par diye ${rs(bill.paidPaise)} wapas ${bill.method === "upi" ? "bank" : "galle"} ke hisaab mein`, `the ${rs(bill.paidPaise)} paid at delivery goes back to the ${bill.method === "upi" ? "bank" : "drawer"} count`));
  return {
    action: { type: "supplier_undo", lang, kind: "delivery", id: e.id, supplierId: e.supplierId, supplierName: name, what },
    preview: {
      reply: pick(lang, `Yeh entry hataun: ${what}, ${at}? ${effects.join(", ")}.`, `Take back ${what}, from ${at}? ${effects.join("; ")}.`),
      card: {
        title: pick(lang, "Maal ki entry cancel", "Cancel delivery"),
        rows: [
          { label: "Supplier", value: name },
          { label: pick(lang, "Saamaan", "Items"), value: list },
          { label: pick(lang, "Rakam", "Amount"), value: rs(bill.totalPaise), tone: "red" },
          { label: pick(lang, "Kab", "When"), value: at },
        ],
      },
    },
  };
}

/** "Sharma ko 5000 diye", "kal UPI se diye", "2000 advance": a payment to a supplier, checked against what's owed and in the drawer. */
async function draftPaySupplier(intent: Intent, catalog: Catalog, text: string): Promise<Draft> {
  const lang = intent.language;
  const said = intent.supplier ?? intent.customer;
  if (!said) return { reply: { reply: pick(lang, "Kis supplier ko paise diye? Naam aur rakam boliye, jaise: Sharma ko 5000 diye.", "Which supplier did you pay? Say the name and amount, like: paid Sharma 5000.") } };
  const s = resolve(said, catalog.suppliers);
  if (s.status !== "found") {
    const guess = s.status === "ambiguous" ? s.options[0] : s.suggestions[0];
    return {
      reply: {
        reply: pick(lang, `"${said}" naam ka supplier nahi mila.${guess ? ` Kya aapka matlab ${guess.name} tha?` : ""}`, `No supplier called "${said}".${guess ? ` Did you mean ${guess.name}?` : ""}`),
        options: guess ? [{ label: guess.name, say: withName(text, said, guess.name) }] : undefined,
      },
    };
  }
  const name = s.entry.name;
  const db = await getDb();
  const { owedPaise, advancePaise } = await supplierBalance(db, s.entry.id);
  // No amount said ("udhaar chuka diya"): everything owed, shown on the card before saving.
  if ((!intent.amount_rupees || intent.amount_rupees <= 0) && owedPaise <= 0) {
    return { reply: { reply: pick(lang, `${name} ko abhi kuch dena baaki nahi hai.${advancePaise ? ` ${rs(advancePaise)} advance pada hai.` : ""} Advance dena ho to rakam boliye.`, `You don't owe ${name} anything right now.${advancePaise ? ` ${rs(advancePaise)} is held as advance.` : ""} To pay ahead, say the amount.`) } };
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
        reply: pick(lang, `${method === "cash" ? "Galle" : "Bank (UPI)"} mein ${daysAgo ? "us din " : ""}sirf ${rs(have)} tha, ${rs(amountPaise)} nahi de sakte. ${other} se diya ho to boliye.`, `The ${method === "cash" ? "drawer" : "bank (UPI)"} had only ${rs(have)}${daysAgo ? " that day" : ""}, not ${rs(amountPaise)}. If it was paid by ${other}, say so.`),
        options: [{ label: pick(lang, `${other} se diya`, `Paid by ${other}`), say: `${name} ko ${rupees} rupaye ${other} se diye${daysAgo ? ` ${daysAgo} din pehle` : ""}` }],
      },
    };
  }
  const toBills = Math.min(amountPaise, owedPaise);
  const extra = amountPaise - toBills;
  const whenText = daysAgo ? pick(lang, daysAgo === 1 ? " (kal)" : ` (${daysAgo} din pehle)`, daysAgo === 1 ? " (yesterday)" : ` (${daysAgo} days ago)`) : "";
  const how = method === "upi" ? "UPI" : "cash";
  // "Udhaar chuka diya" with no amount is taken as everything owed; part of it is one tap away.
  const whole = !intent.amount_rupees || intent.amount_rupees <= 0;
  const options = whole ? partOptions(lang, owedPaise, (r) => pick(lang, `${name} ko ${r} rupaye ${how} diye${daysAgo ? ` ${daysAgo} din pehle` : ""}`, `Paid ${name} ${r} rupees by ${how}${daysAgo ? ` ${daysAgo} days ago` : ""}`), pick(lang, `${name} ko `, `Paid ${name} `)) : undefined;
  const reply =
    (whole ? pick(lang, "Poora baaki maan raha hoon. Kam diya ho to rakam boliye. ", "Taking it as everything owed. If you paid less, say the amount. ") : "") +
    (extra > 0
      ? pick(lang, `${name} ko ${rs(amountPaise)} ${how} diye${whenText}? ${owedPaise > 0 ? `${rs(toBills)} se poora bill chukega, ` : "Abhi kuch dena baaki nahi tha, isliye "}${rs(extra)} advance mein rahega, agle maal mein katega. ${SAVE_Q(lang)}`, `Paid ${name} ${rs(amountPaise)} by ${how}${whenText}? ${owedPaise > 0 ? `${rs(toBills)} clears what you owe and ` : "Nothing was owed, so "}${rs(extra)} is kept as advance for the next delivery. ${SAVE_Q(lang)}`)
      : pick(lang, `${name} ko ${rs(amountPaise)} ${how} diye${whenText}? Dena ${rs(owedPaise)} se ${rs(owedPaise - amountPaise)} ho jayega. ${SAVE_Q(lang)}`, `Paid ${name} ${rs(amountPaise)} by ${how}${whenText}? You'll owe ${rs(owedPaise - amountPaise)} instead of ${rs(owedPaise)}. ${SAVE_Q(lang)}`));
  return {
    action: { type: "supplier_payment", lang, supplierId: s.entry.id, supplierName: name, amountPaise, method, at: atDate?.toISOString() ?? null },
    preview: {
      reply,
      options,
      card: {
        title: pick(lang, "Supplier ko payment", "Payment to supplier"),
        rows: [
          { label: "Supplier", value: name },
          { label: pick(lang, "Diya", "Paid"), value: `${rs(amountPaise)} (${how})`, tone: "green" },
          ...(daysAgo ? [{ label: pick(lang, "Kab", "When"), value: when(atDate!) }] : []),
          { label: pick(lang, "Dena baaki", "Still owed"), value: rs(owedPaise - toBills), tone: owedPaise - toBills > 0 ? ("amber" as const) : ("green" as const) },
          ...(extra > 0 || advancePaise > 0 ? [{ label: "Advance", value: rs(advancePaise + extra) }] : []),
        ],
      },
    },
  };
}

const EXPENSE_LABEL: Record<ExpenseCategory, [string, string]> = {
  rent: ["Kiraya", "Rent"],
  electricity: ["Bijli ka bill", "Electricity bill"],
  salary: ["Salary", "Salary"],
  transport: ["Bhada / transport", "Transport"],
  delivery: ["Delivery", "Delivery"],
  packaging: ["Thailiyan / packing", "Packaging"],
  maintenance: ["Repair", "Repairs"],
  other: ["Doosra kharcha", "Other expense"],
};

/** Money said for an entry must really have been said, not worked out by the LLM. */
function saidAmount(intent: Intent, text: string): number | null {
  const r = intent.amount_rupees;
  return r && r > 0 && wasSaid(r, text) ? paise(r) : null;
}

/** "300 bijli ka bill diya": a running cost. Rent, salary and electricity also tick off that month's bill. */
async function draftExpense(intent: Intent, text: string): Promise<Draft> {
  const lang = intent.language;
  const amountPaise = saidAmount(intent, text);
  if (!amountPaise) return { reply: { reply: pick(lang, "Kitne ka kharcha tha? Rakam boliye, jaise: 300 bijli ka bill diya.", "How much was it? Say the amount, like: paid 300 for electricity.") } };
  const category: ExpenseCategory = intent.expense_category ?? "other";
  const method = intent.payment_method === "upi" ? "upi" : "cash";
  const have = await moneyIn(method);
  if (amountPaise > have) {
    const other = method === "cash" ? "UPI" : "cash";
    return { reply: { reply: pick(lang, `${method === "cash" ? "Galle" : "Bank (UPI)"} mein sirf ${rs(have)} hai. ${other} se diya ho to boliye.`, `The ${method === "cash" ? "drawer" : "bank (UPI)"} has only ${rs(have)}. If you paid by ${other}, say so.`) } };
  }
  // Rent, salary or electricity on the list of monthly bills: paying it moves that bill to next month.
  const kind = category === "rent" || category === "salary" || category === "electricity" ? category : null;
  // Only a payment of most of the bill counts as paying it; a small amount is just an expense.
  const bill = kind ? (await getFixedCosts()).find((f) => f.kind === kind && amountPaise >= f.amountPaise * 0.5) : undefined;
  const [hi, en] = EXPENSE_LABEL[category];
  const how = method === "upi" ? "UPI" : "cash";
  const billNote = bill ? pick(lang, ` Yeh "${bill.title}" ka payment maana jayega (${rs(bill.amountPaise)}, due ${bill.nextDueOn.slice(8)}/${bill.nextDueOn.slice(5, 7)}).`, ` This counts as paying "${bill.title}" (${rs(bill.amountPaise)}, due ${bill.nextDueOn.slice(8)}/${bill.nextDueOn.slice(5, 7)}).`) : "";
  return {
    action: { type: "expense", lang, category, title: bill?.title ?? en, amountPaise, method, obligationId: bill?.id ?? null },
    preview: {
      reply: pick(lang, `${hi}: ${rs(amountPaise)} ${how} se diya?${billNote} ${SAVE_Q(lang)}`, `${en}: ${rs(amountPaise)} paid by ${how}?${billNote} ${SAVE_Q(lang)}`),
      card: {
        title: pick(lang, "Kharcha", "Expense"),
        rows: [
          { label: pick(lang, "Kis cheez ka", "For"), value: bill?.title ?? pick(lang, hi, en) },
          { label: pick(lang, "Rakam", "Amount"), value: `${rs(amountPaise)} (${how})`, tone: "amber" },
          { label: pick(lang, `${method === "cash" ? "Galle" : "Bank"} mein bachega`, `Left in ${method === "cash" ? "drawer" : "bank"}`), value: rs(have - amountPaise) },
        ],
      },
    },
  };
}

/** "Ghar ke liye 2000 nikale": the owner's money, not a cost of the shop. */
async function draftWithdrawal(intent: Intent, text: string): Promise<Draft> {
  const lang = intent.language;
  const amountPaise = saidAmount(intent, text);
  if (!amountPaise) return { reply: { reply: pick(lang, "Kitne nikale? Rakam boliye, jaise: ghar ke liye 2000 nikale.", "How much did you take? Say the amount, like: took 2000 for home.") } };
  const method = intent.payment_method === "upi" ? "upi" : "cash";
  const have = await moneyIn(method);
  if (amountPaise > have) return { reply: { reply: pick(lang, `${method === "cash" ? "Galle" : "Bank"} mein sirf ${rs(have)} hai.`, `The ${method === "cash" ? "drawer" : "bank"} has only ${rs(have)}.`) } };
  const from = method === "cash" ? pick(lang, "galle", "the drawer") : pick(lang, "bank", "the bank");
  return {
    action: { type: "withdrawal", lang, amountPaise, method },
    preview: {
      reply: pick(lang, `Ghar ke liye ${from} se ${rs(amountPaise)} nikale? Yeh munafe mein kharcha nahi ginega, sirf paisa kam hoga. ${SAVE_Q(lang)}`, `Took ${rs(amountPaise)} from ${from} for home? It isn't a shop cost, so profit stays the same; only the cash goes down. ${SAVE_Q(lang)}`),
      card: {
        title: pick(lang, "Ghar ke liye", "Taken home"),
        rows: [
          { label: pick(lang, "Rakam", "Amount"), value: rs(amountPaise), tone: "amber" },
          { label: pick(lang, `${method === "cash" ? "Galle" : "Bank"} mein bachega`, `Left in ${method === "cash" ? "drawer" : "bank"}`), value: rs(have - amountPaise) },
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
  const owes = (r: (typeof ranked)[number]) => (r.balance > 0 ? pick(lang, ` (${rs(r.balance)} baaki)`, ` (owes ${rs(r.balance)})`) : "");
  const alternatives: Option[] = others.map((o) => ({ label: pick(lang, `Nahi, ${o.entry.name}${owes(o)}`, `No, ${o.entry.name}${owes(o)}`), say: withName(text, said, o.entry.name), customerId: o.entry.id }));
  const why = chosen.balance > 0 && intent.intent === "record_payment" ? pick(lang, `jinka ${rs(chosen.balance)} baaki hai`, `who owes ${rs(chosen.balance)}`) : pick(lang, "jo sabse haal mein aaye the", "who came most recently");
  const note = customerId
    ? ""
    : pick(lang, `${ranked.length} "${said}" hain, ${chosen.entry.name} maan raha hoon (${why}). `, `There are ${ranked.length} customers called "${said}"; I've taken ${chosen.entry.name}, ${why}. `);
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
      return draftPayment(intent, catalog, text);
    case "add_stock":
      return draftStockIn(intent, catalog, text);
    case "adjust_stock":
      return draftAdjust(intent, catalog, text);
    case "add_customer":
      return draftCustomer(intent, catalog);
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
      return draftExpense(intent, text);
    case "owner_withdrawal":
      return draftWithdrawal(intent, text);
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
  const done = pick(lang, "Ho gaya! ", "Done! ");
  switch (a.type) {
    case "sale": {
      let customerId = a.customerId;
      if (!customerId && a.newCustomer) customerId = (await addCustomer(tx, { name: a.newCustomer })).id;
      const result = await recordSale(tx, {
        customerId,
        items: a.items.map((i) => ({ productId: i.productId, quantity: i.quantity, unitPricePaise: i.unitPricePaise })),
        paymentMethod: a.method,
        paidPaise: a.paidPaise ?? undefined,
        source: "voice",
      });
      const left = (i: SaleLine) => result.remainingStock[i.productId];
      const stockText = (i: SaleLine) => (left(i) <= 0 ? pick(lang, "khatam", "out of stock") : qty(lang, left(i), i.unit));
      const low = a.items.filter((i) => left(i) < i.minStock).map((i) => `${spoken(i.name)} (${stockText(i)})`);
      const lowText = low.length ? pick(lang, ` Dhyan dein, ab kam bacha hai: ${low.join(", ")}.`, ` Heads up, now running low: ${low.join(", ")}.`) : "";
      const udhar = result.balancePaise != null ? pick(lang, ` ${a.customerName} ka udhaar ab ${rs(result.balancePaise)} hai.`, ` ${a.customerName}'s udhaar is now ${rs(result.balancePaise)}.`) : "";
      return {
        resultId: result.sale.id,
        revert: { type: "undo", lang, target: "sale", id: result.sale.id, customerId, customerName: a.customerName, what: pick(lang, `${rs(result.totalPaise)} ki sale`, `the ${rs(result.totalPaise)} sale`) },
        reply: {
          reply: pick(lang, `${done}${rs(result.totalPaise)} ki sale save ho gayi.${udhar}${lowText}`, `${done}Sale of ${rs(result.totalPaise)} saved.${udhar}${lowText}`),
          card: {
            title: pick(lang, "Sale save hui", "Sale saved"),
            rows: a.items.map((i) => ({ label: pick(lang, `${spoken(i.name)} ab`, `${spoken(i.name)} now`), value: stockText(i), tone: left(i) <= 0 ? ("red" as const) : left(i) < i.minStock ? ("amber" as const) : undefined })),
            link: { label: pick(lang, "Bill dekhiye", "View bill"), href: `/sales/${result.sale.id}` },
          },
        },
      };
    }
    case "credit": {
      let customerId = a.customerId;
      if (!customerId && a.newCustomer) customerId = (await addCustomer(tx, { name: a.newCustomer })).id;
      const result = await recordCredit(tx, { customerId: customerId!, amountPaise: a.amountPaise, source: "voice" });
      return {
        resultId: result.sale.id,
        revert: { type: "undo", lang, target: "sale", id: result.sale.id, customerId: customerId!, customerName: a.customerName, what: pick(lang, `${a.customerName} ka ${rs(a.amountPaise)} udhaar`, `${rs(a.amountPaise)} udhaar for ${a.customerName}`) },
        reply: {
          reply: pick(lang, `${done}${a.customerName} ke khaate mein ${rs(a.amountPaise)} likh diya. Kul udhaar ab ${rs(result.balancePaise)}.`, `${done}Wrote ${rs(a.amountPaise)} for ${a.customerName}. Their udhaar is now ${rs(result.balancePaise)}.`),
          card: { title: a.customerName, rows: [{ label: pick(lang, "Kul udhaar", "Total udhaar"), value: rs(result.balancePaise), tone: "amber" }], link: { label: pick(lang, "Khata dekhiye", "View khata"), href: `/customers/${customerId}` } },
        },
      };
    }
    case "payment": {
      const result = await recordPayment(tx, { customerId: a.customerId, amountPaise: a.amountPaise, method: a.method, allowAdvance: a.allowAdvance });
      const left = result.balancePaise;
      return {
        resultId: result.entry.id,
        revert: { type: "undo", lang, target: "ledger", id: result.entry.id, customerId: a.customerId, customerName: a.customerName, what: pick(lang, `${a.customerName} se mile ${rs(a.amountPaise)}`, `${rs(a.amountPaise)} received from ${a.customerName}`) },
        reply: {
          reply: pick(lang, `${done}${a.customerName} se ${rs(a.amountPaise)} mil gaye. ${left > 0 ? `Ab ${rs(left)} baaki hai.` : left < 0 ? `${rs(-left)} advance jama hai.` : "Udhaar poora chuk gaya."}`, `${done}${rs(a.amountPaise)} received from ${a.customerName}. ${left > 0 ? `${rs(left)} is still due.` : left < 0 ? `${rs(-left)} is held as advance.` : "Their udhaar is fully paid."}`),
          card: { title: a.customerName, rows: [{ label: pick(lang, "Baaki udhaar", "Udhaar left"), value: rs(Math.max(left, 0)), tone: left > 0 ? "amber" : "green" }], link: { label: pick(lang, "Khata dekhiye", "View khata"), href: `/customers/${a.customerId}` } },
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
          ? { type: "supplier_undo", lang, kind: "delivery", id: firstId, supplierId: firstSupplier, supplierName: a.supplierName ?? "", what: pick(lang, `aaya maal (${names})`, `the delivery (${names})`) }
          : groups.size === 0
            ? { type: "adjust", lang, items: a.items.map((l) => ({ productId: l.productId, name: l.name, unit: l.unit, mode: "reduce" as const, quantity: l.quantity, current: after[l.productId], stockAfter: roundQty(after[l.productId] - l.quantity) })) }
            : undefined;
      return {
        resultId: firstId,
        revert,
        reply: {
          reply: pick(lang, `${done}Stock jod diya. Ab: ${list}.`, `${done}Stock added. Now: ${list}.`),
          card: { title: pick(lang, "Naya stock", "Updated stock"), rows: a.items.map((l) => ({ label: spoken(l.name), value: qty(lang, after[l.productId], l.unit), tone: "green" as const })), link: { label: pick(lang, "Stock dekhiye", "View stock"), href: "/inventory" } },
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
      return { resultId: null, revert: back.length ? { type: "adjust", lang, items: back } : undefined, reply: { reply: pick(lang, `${done}Stock theek kar diya. Ab: ${list}.`, `${done}Stock corrected. Now: ${list}.`), card: { title: pick(lang, "Stock", "Stock"), rows: a.items.map((l) => ({ label: spoken(l.name), value: qty(lang, after[l.productId], l.unit) })), link: { label: pick(lang, "Stock dekhiye", "View stock"), href: "/inventory" } } } };
    }
    case "customer": {
      const c = await addCustomer(tx, { name: a.name, phone: a.phone });
      return { resultId: c.id, reply: { reply: pick(lang, `${done}${a.name} ko customers mein jod diya.`, `${done}${a.name} added to your customers.`), card: { title: a.name, rows: [{ label: pick(lang, "Udhaar", "Udhaar"), value: rs(0) }], link: { label: pick(lang, "Khata dekhiye", "View khata"), href: `/customers/${c.id}` } } } };
    }
    case "product": {
      const p = await addProduct(tx, { name: a.name, category: "Other", unit: a.unit, sellingPricePaise: a.sellingPricePaise, purchasePricePaise: a.purchasePricePaise, openingQty: a.openingQty, minStock: a.minStock, aliases: [a.name.toLowerCase()] });
      return { resultId: p.id, revert: { type: "product_remove", lang, productId: p.id, name: a.name }, reply: { reply: pick(lang, `${done}${a.name} stock mein jod diya.`, `${done}${a.name} added to your stock.`), card: { title: a.name, rows: [{ label: pick(lang, "Stock", "Stock"), value: qty(lang, a.openingQty, a.unit) }], link: { label: pick(lang, "Stock dekhiye", "View stock"), href: "/inventory" } } } };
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
          reply: pick(lang, `${done}${spoken(p.name)} badal diya. Bechne ka daam ${rs(p.sellingPricePaise)}, khareed ${rs(p.purchasePricePaise)}.`, `${done}${spoken(p.name)} updated. Sells at ${rs(p.sellingPricePaise)}, costs ${rs(p.purchasePricePaise)}.`),
          card: {
            title: p.name,
            rows: [
              { label: pick(lang, "Bechne ka daam", "Selling price"), value: rs(p.sellingPricePaise), tone: "green" },
              { label: pick(lang, "Khareed daam", "Buying price"), value: rs(p.purchasePricePaise) },
              { label: pick(lang, "Kam hone ki chetavni", "Reorder at"), value: qty(lang, p.minStock, p.unit as Unit) },
            ],
            link: { label: pick(lang, "Stock dekhiye", "View stock"), href: "/inventory" },
          },
        },
      };
    }
    case "product_remove": {
      await removeProduct(tx, a.productId);
      return { resultId: a.productId, reply: { reply: pick(lang, `${done}${spoken(a.name)} stock list se hata diya.`, `${done}${spoken(a.name)} is off the stock list.`), card: { title: a.name, rows: [{ label: pick(lang, "Stock list", "Stock list"), value: pick(lang, "Hata diya", "Removed"), tone: "red" }], link: { label: pick(lang, "Stock dekhiye", "View stock"), href: "/inventory" } } } };
    }
    case "supplier_payment": {
      const r = await recordSupplierPayment(tx, { supplierId: a.supplierId, amountPaise: a.amountPaise, method: a.method, source: "voice", at: a.at ? new Date(a.at) : undefined });
      return {
        resultId: null,
        revert: { type: "supplier_undo", lang, kind: "payment", id: r.paymentId, supplierId: a.supplierId, supplierName: a.supplierName, what: pick(lang, `${a.supplierName} ko diye ${rs(a.amountPaise)}`, `${rs(a.amountPaise)} paid to ${a.supplierName}`) },
        reply: {
          reply: pick(lang, `${done}${a.supplierName} ko ${rs(a.amountPaise)} ka payment likh diya. ${r.stillOwedPaise > 0 ? `Ab ${rs(r.stillOwedPaise)} dena baaki hai.` : "Ab kuch dena baaki nahi."}${r.advancePaise ? ` ${rs(r.advancePaise)} advance mein.` : ""}`, `${done}Payment of ${rs(a.amountPaise)} to ${a.supplierName} saved. ${r.stillOwedPaise > 0 ? `${rs(r.stillOwedPaise)} still owed.` : "Nothing owed now."}${r.advancePaise ? ` ${rs(r.advancePaise)} as advance.` : ""}`),
          card: { title: a.supplierName, rows: [{ label: pick(lang, "Dena baaki", "Still owed"), value: rs(r.stillOwedPaise), tone: r.stillOwedPaise > 0 ? "amber" : "green" }], link: { label: pick(lang, "Hisaab dekhiye", "View account"), href: `/suppliers/${a.supplierId}` } },
        },
      };
    }
    case "expense": {
      if (a.obligationId) await payObligation(tx, { obligationId: a.obligationId, amountPaise: a.amountPaise, method: a.method, source: "voice" });
      else await recordExpense(tx, { category: a.category, amountPaise: a.amountPaise, description: a.title, method: a.method, source: "voice" });
      return {
        resultId: null,
        reply: {
          reply: pick(lang, `${done}${a.title} ka ${rs(a.amountPaise)} kharcha likh diya.`, `${done}${a.title}: ${rs(a.amountPaise)} saved as an expense.`),
          card: { title: pick(lang, "Kharcha save hua", "Expense saved"), rows: [{ label: a.title, value: rs(a.amountPaise) }], link: { label: pick(lang, "Munafa dekhiye", "Open profit"), href: "/profit" } },
        },
      };
    }
    case "withdrawal": {
      await recordCashEntry(tx, { account: a.method === "upi" ? "bank" : "cash", kind: "owner_withdrawal", amountPaise: -a.amountPaise, note: "Taken home (voice)", source: "voice" });
      return {
        resultId: null,
        reply: {
          reply: pick(lang, `${done}Ghar ke liye ${rs(a.amountPaise)} likh diya.`, `${done}${rs(a.amountPaise)} taken home, saved.`),
          card: { title: pick(lang, "Ghar ke liye", "Taken home"), rows: [{ label: pick(lang, "Rakam", "Amount"), value: rs(a.amountPaise) }], link: { label: pick(lang, "Paise ka andaaza", "Cash forecast"), href: "/forecast" } },
        },
      };
    }
    case "supplier_undo": {
      const owed = a.kind === "payment" ? (await removeSupplierPayment(tx, a.id)).owedPaise : (await cancelPurchase(tx, a.id), (await supplierBalance(tx, a.supplierId)).owedPaise);
      return {
        resultId: a.id,
        reply: {
          reply: pick(lang, `${done}Hata diya: ${a.what}. ${a.supplierName} ko ab ${rs(owed)} dena hai.`, `${done}Taken back: ${a.what}. You now owe ${a.supplierName} ${rs(owed)}.`),
          card: { title: pick(lang, "Entry hata di", "Entry removed"), rows: [{ label: pick(lang, "Hataya", "Removed"), value: a.what, tone: "red" }, { label: pick(lang, "Dena baaki", "Still owed"), value: rs(owed), tone: "amber" }], link: { label: pick(lang, "Hisaab dekhiye", "View account"), href: `/suppliers/${a.supplierId}` } },
        },
      };
    }
    case "undo": {
      let balance: number | null = null;
      if (a.target === "sale") {
        const bill = await cancelSale(tx, a.id);
        if (bill.customerId) balance = await getCustomerBalance(tx, bill.customerId);
      } else balance = (await removeLedgerEntry(tx, a.id)).balancePaise;
      const balText = balance == null ? "" : balance < 0 ? pick(lang, ` ${a.customerName} ka ${rs(-balance)} advance hai.`, ` ${a.customerName} has ${rs(-balance)} in advance.`) : pick(lang, ` ${a.customerName} ka udhaar ab ${rs(balance)} hai.`, ` ${a.customerName}'s udhaar is now ${rs(balance)}.`);
      return {
        resultId: a.id,
        reply: {
          reply: pick(lang, `${done}Hata diya: ${a.what}.${balText}`, `${done}Taken back: ${a.what}.${balText}`),
          card: {
            title: pick(lang, "Entry hata di", "Entry removed"),
            rows: [{ label: pick(lang, "Hataya", "Removed"), value: a.what, tone: "red" }, ...(balance != null ? [{ label: pick(lang, "Udhaar", "Udhaar"), value: balance < 0 ? `${rs(-balance)} advance` : rs(balance), tone: "amber" as const }] : [])],
            link: a.customerId ? { label: pick(lang, "Khata dekhiye", "View khata"), href: `/customers/${a.customerId}` } : { label: pick(lang, "Bill dekhiye", "View sales"), href: "/sales" },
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

const INTENT_OF: Record<Action["type"], IntentName> = { sale: "record_sale", credit: "record_credit", payment: "record_payment", stock_in: "add_stock", adjust: "adjust_stock", customer: "add_customer", product: "add_product", product_update: "update_product", product_remove: "remove_product", undo: "undo_entry", supplier_payment: "pay_supplier", supplier_undo: "undo_entry", expense: "record_expense", withdrawal: "owner_withdrawal" };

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
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { status: "unchanged", reply: pick(fallbackLang, "Yeh entry nahi mili. Dobara boliye.", "I couldn't find that entry. Please say it again.") };
  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const [row] = await tx.select().from(schema.pendingActions).where(eq(schema.pendingActions.id, id)).for("update");
      if (!row) return { status: "unchanged" as const, reply: pick(fallbackLang, "Yeh entry nahi mili. Dobara boliye.", "I couldn't find that entry. Please say it again.") };
      const action = row.payload as Action;
      const lang = action.lang ?? fallbackLang;
      const takesBack = row.intent.startsWith("revert_") || action.type === "undo" || action.type === "supplier_undo";
      if (row.status === "confirmed")
        return { status: "confirmed" as const, reply: takesBack ? pick(lang, "Yeh pehle hi wapas le liya gaya hai.", "This was already taken back.") : pick(lang, "Yeh pehle hi save ho chuka hai.", "This was already saved.") };
      if (row.status === "cancelled") return { status: "cancelled" as const, reply: pick(lang, "Yeh entry cancel ho chuki thi. Dobara boliye.", "This entry was cancelled. Please say it again.") };
      if (decision === "cancel" || Date.now() - row.createdAt.getTime() > EXPIRES_MS) {
        await tx.update(schema.pendingActions).set({ status: "cancelled" }).where(eq(schema.pendingActions.id, id));
        return decision === "cancel"
          ? { status: "cancelled" as const, reply: pick(lang, "Theek hai, kuch save nahi kiya.", "Okay, nothing was saved.") }
          : { status: "cancelled" as const, reply: pick(lang, "Yeh entry purani ho gayi thi, isliye save nahi ki. Dobara boliye.", "That entry was too old, so I didn't save it. Please say it again.") };
      }
      const { resultId, reply, revert } = await execute(tx, action);
      await tx.update(schema.pendingActions).set({ status: "confirmed", resultId, executedAt: new Date() }).where(eq(schema.pendingActions.id, id));
      // The way back waits like any preview (and expires like one), behind the "Undo" button.
      const undo = revert ? (await tx.insert(schema.pendingActions).values({ intent: `revert_${revert.type}`, payload: revert }).returning({ id: schema.pendingActions.id }))[0] : undefined;
      return { status: "confirmed" as const, ...reply, ...(undo ? { undo: { id: undo.id } } : {}) };
    });
  } catch (error) {
    // Business rules re-checked at save time (stock sold meanwhile, etc.). Nothing was written.
    if (error instanceof ServiceError) return { status: "unchanged", reply: pick(fallbackLang, `Save nahi ho paya: ${error.message}`, `Couldn't save: ${error.message}`) };
    throw error;
  }
}

export type { Option };

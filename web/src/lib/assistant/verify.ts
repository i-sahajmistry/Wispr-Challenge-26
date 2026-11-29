import { BOUGHT_FOR_SHOP, customerBought, numbersIn, parseTextWithRules, wasSaid, type Intent } from "./intent";
import { findMentions, resolve, type Catalog } from "./resolve";
import { normalize } from "./text";

// The LLM reads entries well but not perfectly. Before an entry is drafted, this repairs what it
// tends to get wrong, using the words actually said: numbers it worked out itself are dropped (the
// shop's prices are used instead), items or quantities it missed are taken from the keyword parser,
// and "100 diye, baaki udhaar" with items becomes a part-paid sale.

const ITEM_INTENTS = ["record_sale", "add_stock", "adjust_stock"];
/** "tel hata do": the owner is removing an item, so the keyword parser must not add it back. */
const REMOVING = /\b(hata|hatao|hata do|nikal|nikalo|remove|mat|nahi chahiye|cancel)\b/;
/** "100 diye" / "200 rupaye mile": money paid now. */
const PAID_NOW = /\b(\d+(?:point\d+)?) (?:rupaye |rupay |rupees |rs )?(diye|diya|de diye|mile|mila|paid|jama)\b/;

/** "I'll buy cheeni": looking ahead, so a question about buying, not goods that arrived. */
const WILL_BUY = /\b(khareedna|kharidna|lena|lunga|lungi|karun|karna hai|chahiye|should|shall|want to|need to|will|kab|kitna)\b/;

/**
 * "I purchased cheeni for inventory" is stock coming in: not a running cost (the model sometimes files it as an expense)
 * and not a question about what to buy (which would list the whole purchase plan). Needs a product named and the past tense.
 */
export function stockBought(intent: Intent, text: string, catalog: Catalog): Intent {
  if (!["record_expense", "purchase_plan", "restock_suggestions"].includes(intent.intent)) return intent;
  const t = normalize(text);
  if (!BOUGHT_FOR_SHOP.test(t) || WILL_BUY.test(t)) return intent;
  const rules = parseTextWithRules(text, catalog);
  if (intent.customer || findMentions(text, catalog.customers).length) return intent; // a customer buying, not the shop
  const items = intent.items.length ? intent.items : rules.items.length ? rules.items : intent.products.map((name) => ({ name, quantity: null, unit: null, price_rupees: null, cost_rupees: null, total_rupees: null }));
  if (!items.length) return intent;
  return { ...intent, intent: "add_stock", items, products: items.map((i) => i.name), amount_rupees: null, expense_category: null };
}

/** "10000 mein kya kharidun?": the whole shop's basket. The model sometimes adds a product nobody named. */
const WHOLE_BASKET = /\b(kya kharid\w*|kya khareed\w*|kya lun|kya mangau\w*|what (?:should i |to )?(?:buy|order)|budget)\b/;

/** A question about what to buy keeps a product only if it was named in this message. */
export function namedProductsOnly(intent: Intent, text: string, catalog: Catalog): Intent {
  if (intent.intent !== "purchase_plan" && intent.intent !== "restock_suggestions") return intent;
  if (!intent.products.length || findMentions(text, catalog.products).length) return intent;
  if (intent.amount_rupees == null && !WHOLE_BASKET.test(normalize(text))) return intent; // "uska kitna lun?": a follow-up about the last product
  return { ...intent, products: [] };
}

export function verifyEntry(intent: Intent, text: string, userText: string, catalog: Catalog): Intent {
  intent = stockBought(intent, text, catalog);
  // The model sometimes lists even one payer under `payments`: that is just the customer and the amount.
  if (intent.payments.length === 1) {
    const [p] = intent.payments;
    intent = { ...intent, customer: intent.customer ?? p.customer, amount_rupees: intent.amount_rupees ?? p.amount_rupees, payment_method: intent.payment_method ?? p.payment_method, payments: [] };
  }
  const keep = (n: number | null) => (n != null && wasSaid(n, userText) ? n : null);
  let items = intent.items.map((i) => ({ ...i, price_rupees: keep(i.price_rupees), cost_rupees: keep(i.cost_rupees), total_rupees: keep(i.total_rupees) }));
  let { stock_change, payment_method } = intent;
  let name = intent.intent;
  let paid = keep(intent.paid_rupees);
  const rules = parseTextWithRules(text, catalog);
  const t = normalize(text.replace(/(\d)\.(\d)/g, "$1point$2"));

  // Money the owner took out: only an amount that was said; bank when UPI/bank was said.
  if (name === "record_withdrawal") {
    const amount = keep(intent.amount_rupees) ?? numbersIn(userText).at(-1) ?? null;
    return { ...intent, items: [], amount_rupees: amount, payment_method: /\b(upi|bank|gpay|phonepe|paytm)\b/.test(t) ? "upi" : "cash" };
  }

  // A running cost: the amount and category the LLM missed are taken from the words actually said.
  if (name === "record_expense") {
    const ruled = rules.intent === "record_expense" ? rules : null;
    const amount = keep(intent.amount_rupees) ?? ruled?.amount_rupees ?? numbersIn(userText).at(-1) ?? null;
    const method = payment_method === "upi" || payment_method === "cash" ? payment_method : /\b(upi|gpay|phonepe|paytm|online)\b/.test(t) ? "upi" : /\b(cash|nakad|naqad)\b/.test(t) ? "cash" : null;
    return { ...intent, items: [], amount_rupees: amount, expense_category: intent.expense_category ?? ruled?.expense_category ?? null, payment_method: method };
  }

  // "Sharma ko 5000 diye" with Sharma a supplier: the shop paid them, whatever the LLM called it.
  let { supplier, days_ago } = intent;
  if ((name === "record_credit" || name === "record_payment" || name === "record_sale") && !intent.items.length && rules.intent === "pay_supplier") {
    name = "pay_supplier";
    supplier = rules.supplier;
    days_ago = days_ago ?? rules.days_ago;
  }

  // "Sharma Traders ka udhaar chuka diya": a payment whose payee is a supplier, not a customer.
  if (name === "record_payment" && !intent.items.length) {
    const who = intent.supplier ?? intent.customer ?? rules.supplier;
    const isCustomer = intent.customer && resolve(intent.customer, catalog.customers).status !== "none";
    if (who && !isCustomer && resolve(who, catalog.suppliers).status === "found" && resolve(who, catalog.customers).status !== "found") {
      name = "pay_supplier";
      supplier = who;
      days_ago = days_ago ?? rules.days_ago;
    }
  }

  // "Rahul ne 70 ka saamaan kharida" is Rahul buying, not paying back.
  if (name === "record_payment" && customerBought(t)) {
    name = "record_sale";
    payment_method = /\b(udhaa?r|udhar|khaate|khate|credit)\b/.test(t) ? "credit" : null;
  }

  // Items on udhaar are a sale, not a plain udhaar amount.
  if (name === "record_credit" && items.length) {
    name = "record_sale";
    payment_method = "credit";
  }

  if (ITEM_INTENTS.includes(name)) {
    if (!items.length) {
      items = rules.items;
      if (name === "adjust_stock") stock_change = rules.stock_change ?? stock_change;
    } else {
      const productOf = (n: string) => {
        const m = resolve(n, catalog.products);
        return m.status === "found" ? m.entry.name : null;
      };
      // Quantities the LLM left out, when the keyword parser heard them.
      items = items.map((i) => {
        if (i.quantity != null || i.total_rupees != null) return i;
        const same = rules.items.find((r) => r.name === productOf(i.name));
        return same?.quantity != null ? { ...i, quantity: same.quantity, unit: same.unit } : i;
      });
      // Products said word for word in this message that the LLM dropped.
      if (!REMOVING.test(t)) {
        const have = new Set(items.map((i) => productOf(i.name)));
        items = [...items, ...rules.items.filter((r) => !have.has(r.name))];
      }
      // "Maggi asal mein 30 hai": one item, one number in the sentence.
      const numbers = numbersIn(text);
      if (name === "adjust_stock" && items.length === 1 && items[0].quantity == null && numbers.length === 1) items = [{ ...items[0], quantity: numbers[0] }];
    }
  }

  // Product changes: only numbers the owner said, and the product named even if the LLM left items empty.
  let min_stock = intent.min_stock;
  if (name === "update_product" || name === "remove_product") {
    min_stock = name === "update_product" ? keep(intent.min_stock) : null;
    if (!items.length) {
      const named = rules.items[0] ?? (intent.products[0] ? { name: intent.products[0], quantity: null, unit: null, price_rupees: null, cost_rupees: null, total_rupees: null } : null);
      if (named) items = [named];
    }
    items = items.slice(0, 1);
    const ruled = rules.intent === "update_product" ? rules : null;
    if (name === "update_product" && ruled && items[0] && items[0].price_rupees == null && items[0].cost_rupees == null && min_stock == null && !intent.new_name) {
      items = [{ ...items[0], price_rupees: ruled.items[0]?.price_rupees ?? null, cost_rupees: ruled.items[0]?.cost_rupees ?? null }];
      min_stock = ruled.min_stock;
    }
  }

  // The payment way said in this message wins ("haan, par UPI se tha" while a preview is open).
  if (name === "record_sale" || name === "record_payment" || name === "add_stock" || name === "pay_supplier") {
    const said = /\b(upi|gpay|phonepe|paytm|online)\b/.test(t) ? "upi" : /\b(udhaa?r|udhar|khaate|khate|credit)\b/.test(t) ? "credit" : /\b(cash|nakad|naqad)\b/.test(t) ? "cash" : null;
    if (said && !((name === "record_payment" || name === "pay_supplier") && said === "credit")) payment_method = said;
  }

  // A sale on udhaar where part was paid now: "100 diye, baaki Mohan ke khaate mein".
  if (name === "record_sale" && paid == null && (payment_method === "credit" || /\bbaaki|baki\b/.test(t))) {
    const m = t.match(PAID_NOW);
    if (m) {
      paid = Number(m[1].replace("point", "."));
      payment_method = "credit";
    }
  }

  // Several customers paying back at once: the customers the owner named (the keyword parser's reading is the
  // safety net when the LLM saw only one), and only amounts that were really said (none = they paid everything).
  let { customer, amount_rupees } = intent;
  // "Sunita ne 1000 diye lekin 500 hi mile": a payment with an amount said but missed by the parser is that amount (the last
  // one: a correction comes last), never the whole balance. "Udhaar chuka diya" with no amount is the only way to mean everything.
  if (name === "record_payment" && intent.amount_rupees == null && !intent.payments.length) {
    const said = numbersIn(userText).at(-1);
    if (said != null && !/\b(chuk\w*|clear|poora|pura|sab|saara|sara|settle\w*|full|whole)\b/.test(t)) amount_rupees = said;
  }
  // "1000 diye lekin 500 hi mile": the amount that actually came in is the one after the "but" / "only", whatever the parser took.
  if (name === "record_payment" && !intent.payments.length && numbersIn(userText).length >= 2 && /\b(lekin|par|magar|but|however|hi mile|hi mila|hi aaye|sirf|only|bas)\b/.test(t)) {
    const last = numbersIn(userText).at(-1);
    if (last != null) amount_rupees = last;
  }
  let payments: Intent["payments"] = [];
  if (name === "record_payment") {
    const said = intent.payments.length >= 2 ? intent.payments : rules.payments.length >= 2 ? rules.payments : [];
    payments = said.map((p) => ({ ...p, amount_rupees: keep(p.amount_rupees), payment_method: p.payment_method ?? (payment_method === "upi" ? "upi" : null) }));
    if (payments.length >= 2) {
      customer = null;
      amount_rupees = null;
    } else payments = [];
  }

  return { ...intent, intent: name, items, paid_rupees: paid, stock_change, payment_method, min_stock, supplier, days_ago, customer, amount_rupees, payments };
}

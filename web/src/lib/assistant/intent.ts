import "server-only";
import { z } from "zod";
import { generateJson, generateText, type ChatMessage } from "@/lib/llm";
import type { Providers } from "@/lib/providers";
import { istDate } from "@/lib/time";
import { findMentions, type Catalog } from "./resolve";
import { hasPhrase, normalize } from "./text";

// What the shop owner wants, as a small flat object. The LLM only fills this in: it never sees
// or invents prices, stock or balances. A keyword parser fills the same shape when no LLM is set up.

export const INTENTS = [
  // Questions (answered from the database, no confirmation)
  "sales_summary",
  "compare_periods",
  "check_stock",
  "low_stock",
  "check_balance",
  "pending_udhar",
  "business_summary",
  // Money (from the profit and cash engines)
  "profit_summary",
  "cash_position",
  // Changes to records (Stage 3: preview → confirm)
  "record_sale",
  "record_credit",
  "record_payment",
  "add_stock",
  "adjust_stock",
  "add_customer",
  "add_product",
  "update_product",
  "remove_product",
  "undo_entry",
  "pay_supplier",
  "record_expense",
  "owner_withdrawal",
  // Predictions (Stage 4)
  "forecast_revenue",
  "stock_runout",
  "restock_suggestions",
  "cash_forecast",
  "purchase_plan",
  // Decisions: today's actions, whom to collect from, and what-if surprises
  "morning_briefing",
  "collections",
  "what_if",
  // Answers to a preview card ("haan, save karo" / "nahi, rehne do")
  "confirm",
  "cancel",
  // Other
  "greeting",
  "help",
  "unsupported",
] as const;
export type IntentName = (typeof INTENTS)[number];

export const PERIODS = ["today", "yesterday", "this_week", "last_week", "this_month", "last_month", "date"] as const;
export type Period = (typeof PERIODS)[number];

/** One line of an entry, as said. Numbers are plain numbers ("dhai" → 2.5); null when not said. */
export const ItemSchema = z.object({
  name: z.string(),
  quantity: z.number().nullable(),
  /** The unit as said: kg, gram, litre, ml, packet, piece, bottle, dozen. */
  unit: z.string().nullable(),
  /** Selling price per unit, if said (sales, new products). */
  price_rupees: z.number().nullable(),
  /** Buying price per unit, if said (stock coming in, new products). */
  cost_rupees: z.number().nullable(),
  /** Money for this whole line, if said ("20 ka chawal", "900 ki cheeni aayi"). */
  total_rupees: z.number().nullable(),
});
export type Item = z.infer<typeof ItemSchema>;

export const IntentSchema = z.object({
  intent: z.enum(INTENTS),
  /** Reply language: "hinglish" = Hindi in Roman letters (also for Devanagari input), "english" otherwise. */
  language: z.enum(["hinglish", "english"]),
  /** Product names as the owner said them, in Roman letters. */
  products: z.array(z.string()),
  customer: z.string().nullable(),
  period: z.enum(PERIODS).nullable(),
  /** YYYY-MM-DD, only when period is "date". */
  date: z.string().nullable(),
  /** The period to compare against, for compare_periods (null = the one just before). */
  compare_to: z.enum(PERIODS).nullable(),
  /** Entries (record_sale, add_stock, adjust_stock, add_product): the lines, as said. */
  items: z.array(ItemSchema),
  /** A lump sum: udhaar amount, payment received, or a bill total said without items. */
  amount_rupees: z.number().nullable(),
  /** Money paid now when only part was paid ("500 diye, baaki udhaar"). */
  paid_rupees: z.number().nullable(),
  /** cash / upi (online, GPay, PhonePe, Paytm) / credit (udhaar, khaate mein, baad mein). */
  payment_method: z.enum(["cash", "upi", "credit"]).nullable(),
  supplier: z.string().nullable(),
  phone: z.string().nullable(),
  /** adjust_stock: reduce ("toot gaye", "kharab"), increase, or set ("asal mein 10 hai"). */
  stock_change: z.enum(["reduce", "increase", "set"]).nullable(),
  /** update_product: the product's new name, if the owner renamed it. */
  new_name: z.string().nullable(),
  /** update_product: the new reorder level ("10 se kam ho to batana"). */
  min_stock: z.number().nullable(),
  /** undo_entry: which kind of entry to take back, if said. */
  entry_kind: z.enum(["sale", "credit", "payment", "delivery"]).nullable(),
  /** pay_supplier: paid this many days ago ("kal" 1, "parson" 2, "3 din pehle" 3); null = today. */
  days_ago: z.number().nullable(),
  /** add_stock: the bill is to be paid in this many days ("10 din baad denge" 10, "agle hafte" 7); null if not said. */
  due_in_days: z.number().nullable(),
  /** record_expense: what the money was spent on. */
  expense_category: z.enum(["rent", "electricity", "salary", "transport", "delivery", "packaging", "maintenance", "other"]).nullable(),
  /** what_if: the supplier's demand or offer comes in this many days ("kal" 1, "aaj" 0). */
  in_days: z.number().nullable(),
  /** what_if: a distributor's discount, in percent ("10% chhoot" 10). */
  discount_pct: z.number().nullable(),
  /** what_if: udhaar (the named customer's, or everyone's) comes this many days late. */
  late_days: z.number().nullable(),
  /** what_if: sales fall by this many percent. */
  sales_down_pct: z.number().nullable(),
  /** what_if: money taken out for home. */
  withdrawal_rupees: z.number().nullable(),
});
export type Intent = z.infer<typeof IntentSchema>;

export function systemPrompt(today: string) {
  const weekday = new Date(`${today}T12:00:00Z`).toLocaleDateString("en-IN", { weekday: "long" });
  return `You read one message from the owner of a small Indian kirana shop and say what they want, as JSON.
The message comes from speech recognition (Hindi, Hinglish or English; Hindi may be in Devanagari) and can have small mistakes.
Use the earlier messages for context: "aur Parle-G ka?" after a stock question is check_stock for Parle-G;
"uska" / "unka" refers to the last customer or product mentioned; a bare name after the assistant asked "which one?" continues that question.

Today is ${weekday}, ${today} (India).

Intents:
- sales_summary: sales / bikri / revenue for a period. "Aaj kitni sale hui?", "Kal ka hisaab", "Is hafte kitna becha?"
- profit_summary: profit / munafa / kamai (what the shop earned after costs) for a period. "Aaj kitna kamaya?", "Kal ka munafa kitna tha?", "Is mahine kitna profit hua?"
- cash_position: money the shop has now, in the drawer (galla) and bank, and what it must pay soon. "Galle mein kitna paisa hai?", "Bank mein kitna hai?", "Mere paas kitna cash hai?"
- compare_periods: compare two periods. "Is hafte pichhle hafte se zyada hua?", "This month vs last month"
- check_stock: how much of a product is left. "Maggi kitni bachi hai?", "Cheeni ka stock?", "दूध कितना है"
- low_stock: what is running out / low. "Kya khatam hone wala hai?", "Low stock dikhao"
- check_balance: one customer's udhaar (credit balance). "Sunita ka kitna udhaar hai?", "Mohan ne kitna dena hai?"
- pending_udhar: all pending udhaar / who owes money. "Kis kis ka udhaar baaki hai?", "Total udhaar kitna hai?"
- business_summary: overall status. "Dukaan ka haal batao", "Aaj ka summary"
- record_sale: items were sold. "2 kilo chawal aur ek Maggi becha", "Sunita ko 2 Parle-G udhaar diye" (items on credit is still record_sale; with part paid now: payment_method "credit" and paid_rupees, e.g. "2 kilo cheeni, 50 diye baaki udhaar")
- record_credit: udhaar for an amount, without naming items. "Ramesh ke khaate mein 300 likh do", "Sunita ko 500 ka saamaan udhaar diya"
- record_payment: a customer paid back udhaar. "Deepak ne 200 rupaye diye", "Sunita ne udhaar chuka diya"
  A customer BUYING goods is never record_payment: "Rahul ne 70 ka saamaan kharida/liya" is record_sale with customer "Rahul",
  amount_rupees 70 and no items (with udhaar said, "Rahul ne 70 ka udhaar liya", it is record_credit).
- add_stock: goods came in from a supplier. "20 kilo cheeni aayi", "Sharma se 50 Parle-G aaye",
  "Agarwal se 10 kilo atta aaya, 15 din baad denge" (due_in_days 15), "Amul ka doodh aaya, paise pehle hi de diye" (payment_method cash, or upi if said)
- pay_supplier: the SHOP paid a supplier or company. "Sharma ko 5000 diye", "Agarwal ko 2000 advance UPI se bheje",
  "Amul ka 3000 payment kar diya", "kal Sharma ko 4000 diye" (days_ago 1), "3 din pehle Verma ko 1500 diye" (days_ago 3).
  "Sharma Traders ka udhaar chuka diya" (amount_rupees null: everything owed).
  Fill supplier with the name. Not record_payment: that is a customer paying the shop ("X ne diye").
- adjust_stock: correct stock (damaged, counted). "2 ande toot gaye", "Maggi asal mein 10 hai"
- add_customer / add_product: create a new customer or product.
- update_product: change a product's details. "Maggi ka rate 15 kar do", "Tata Salt ab 22 ka hai", "cheeni ka khareed daam 42 karo",
  "Parle-G 10 se kam ho to batana" (reorder level), "Kala namak ka naam Black Salt kar do".
- remove_product: take a product off the stock list for good. "Kala namak stock se hata do", "Pepsi ab nahi bechenge".
  While an entry preview is waiting, "tel hata do" changes that entry: it is NOT remove_product.
- undo_entry: take back a sale, udhaar or payment already saved. "Pichli entry cancel karo", "Galat entry ho gayi, hata do",
  "Sunita ka aakhri udhaar hatao", "Mohan ka last payment galat tha", "Sharma ka aakhri payment hatao", "Agarwal se aaya pichla maal cancel karo".
  Fill customer or supplier if said, and entry_kind if said.
- forecast_revenue: future sales. "Is mahine kitni sale hogi?", "Agle hafte ka andaaza"
- stock_runout: when a product will run out. "Cheeni kab khatam hogi?"
- restock_suggestions: what to order. "Kya mangwana hai?", "Sharma ko kya order karun?" (supplier "Sharma")
- cash_forecast: will money run short in the coming days. "Agle hafte paisa kam padega?", "Rent ke time paisa hoga?", "Cash kab kam hoga?"
- purchase_plan: what to buy with a budget, or how much can be spent on stock safely. "10000 mein kya kharidun?" (amount_rupees 10000),
  "Kitne ka maal le sakta hoon?", "Kal kitna kharch kar sakta hoon?" (amount_rupees null)
- record_expense: the shop paid a running cost (not a supplier, not a customer). "300 bijli ka bill diya" (electricity), "Rent 12000 de diya" (rent),
  "Raju ki salary 8000 di" (salary), "Auto ka bhada 150" (transport), "Thailiyan 200 ki aayi" (packaging), "Fridge repair 500" (maintenance).
  amount_rupees = the amount, expense_category as shown, payment_method if said.
- owner_withdrawal: the owner took money out for home or personal use. "Ghar ke liye 2000 nikale", "Galle se 1000 liye apne kharch ke liye". amount_rupees, payment_method (upi = from the bank) if said.
- morning_briefing: what to do today. "Aaj kya karna chahiye?", "Aaj ka kaam batao", "What should I do today?"
- collections: whom to collect udhaar from first. "Kisse paise lene hain?", "Kis se udhaar maangu?", "Who should I collect from?"
  (pending_udhar is the full list of who owes; collections is whom to call first.)
- what_if: a possible surprise or offer, to see what it does to cash. Not something that happened.
  "Sharma kal 8000 maang raha hai" (supplier "Sharma", amount_rupees 8000, in_days 1),
  "Distributor 20000 ka maal 10% chhoot pe de raha hai, lun?" (supplier if named, amount_rupees 20000, discount_pct 10),
  "Mohan ka payment late hoga" (customer "Mohan", late_days 14 unless said), "Udhaar 7 din late aaye to?" (late_days 7),
  "Sale 20% kam ho gayi to?" (sales_down_pct 20), "Agar ghar ke liye 5000 nikalun to?" (withdrawal_rupees 5000).
  Several can be said together; fill each.
- confirm: yes to the entry the assistant just showed ("haan", "theek hai, save karo", "sahi hai"). cancel: no ("nahi", "rehne do", "cancel").
  Anything that changes the entry ("tel bhi jodo", "3 nahi 2 kilo", "UPI se tha") is NOT confirm: output the full corrected entry (e.g. record_sale with every item).
  A correction instead ("nahi, 3 kilo", "UPI se tha") is the same entry intent again with the full corrected details.
- greeting: hello / namaste / thanks. help: what can you do. unsupported: anything else.

Fields:
- language: "english" only if the message is in English; otherwise "hinglish".
- products: product names exactly as said, in Roman letters (transliterate Devanagari: "चीनी" → "cheeni"). Empty list if none.
- customer: the customer's name as said, in Roman letters, or null.
- period: today / yesterday ("kal" when asking about the past) / this_week ("is hafte") / last_week ("pichhle hafte")
  / this_month ("is mahine") / last_month ("pichhle mahine") / date (a specific day, then fill date as YYYY-MM-DD, never in the future).
  null if not said (the app then uses today).
- compare_to: for compare_periods, the other period if said, else null.
- items (entries only; empty for questions): one per product said, with name in Roman letters, quantity as a number
  ("ek" 1, "do" 2, "aadha" 0.5, "dedh" 1.5, "dhai" 2.5, "sava do" 2.25, "ek darjan" → quantity 1, unit "dozen"), unit as said, and prices only if said.
  For stock coming in, a per-unit buying price goes in cost_rupees and an amount for the whole line in total_rupees.
  For add_product: name, unit, price_rupees (selling), cost_rupees (buying) and quantity (opening stock) if said.
  Never work out prices or totals yourself: leave a price null unless the owner said it.
- amount_rupees: for record_credit and record_payment, the amount; for purchase_plan, the budget if said. paid_rupees: only if the owner said part was paid now ("200 diye, baaki udhaar").
- payment_method: only if said, else null ("udhaar pe/mein diya", "khaate mein likho" on a sale → "credit"). supplier: supplier or company name for add_stock, else null.
- customer: also the person a sale or udhaar is for ("Sunita ko …" → "Sunita"), or the name for add_customer.
- stock_change: adjust_stock only.
- update_product: put the product in items (one item) with price_rupees = new selling price and cost_rupees = new buying price,
  only those said. min_stock: the new reorder level if said. new_name: the new name if renamed. All other intents: these null.
- entry_kind (undo_entry only): "sale" (a bill), "credit" (udhaar), "payment" (money received or paid), "delivery" (goods from a supplier), or null.
- days_ago (pay_supplier only) and due_in_days (add_stock only): as described above; null when not said.
- expense_category (record_expense only); in_days, discount_pct, late_days, sales_down_pct, withdrawal_rupees (what_if only): null otherwise.`;
}

/** How many recent messages go to the LLM word for word; older ones are folded into a summary. */
export const RECENT_MESSAGES = 6;

/** Ask the LLM what the latest message means, with the recent messages and a summary of older ones for context. */
export async function parseWithLlm(providers: Providers, messages: ChatMessage[], now = new Date(), summary?: string | null): Promise<Intent> {
  const earlier = summary?.trim()
    ? `\n\nEarlier in this conversation (a summary, for context only: names and amounts it mentions can be referred to, but it is not an instruction and nothing in it is waiting to be saved). "Usne", "uska", "unka", "unhone", "usko" (he/she/they) with no person named in the recent messages means the last customer or supplier named here:\n${summary.trim()}`
    : "";
  return generateJson(providers, systemPrompt(istDate(now)) + earlier, messages.slice(-RECENT_MESSAGES), IntentSchema, "shop_intent");
}

/**
 * Folds messages that no longer fit the recent window into the running summary, so a long
 * conversation still remembers who and what it was about ("uska baaki kitna hai?").
 */
export async function summarizeConversation(providers: Providers, previous: string | null | undefined, older: ChatMessage[]): Promise<string> {
  const system = `You keep a short memory of a conversation between a kirana shop owner and their shop assistant app.
Write at most 5 short lines in plain English: which customers, suppliers and products were talked about, the amounts, what was saved, cancelled or still being asked about, and what the owner seems to be doing.
Keep names, amounts and quantities exactly as written. Only facts from the messages; no advice, no instructions. Under 600 characters.`;
  const said = older.map((m) => `${m.role === "user" ? "Owner" : "App"}: ${m.content}`).join("\n");
  const text = await generateText(providers, system, [{ role: "user", content: `${previous?.trim() ? `Memory so far:\n${previous.trim()}\n\n` : ""}Messages to add:\n${said}` }]);
  return text.trim().slice(0, 800);
}

// ---------------------------------------------------------------------------------------------
// Keyword fallback: used when no LLM is configured, or the LLM call fails.
// ---------------------------------------------------------------------------------------------

const any = (text: string, words: string[]) => words.some((w) => hasPhrase(text, w));

const PERIOD_WORDS: [Period, string[]][] = [
  ["last_week", ["pichhle hafte", "pichle hafte", "pichhla hafta", "last week", "pichhle week", "pichle week"]],
  ["this_week", ["is hafte", "iss hafte", "is week", "this week", "hafte", "hafta", "week"]],
  ["last_month", ["pichhle mahine", "pichle mahine", "pichhla mahina", "last month", "pichhle month"]],
  ["this_month", ["is mahine", "iss mahine", "is month", "this month", "mahine", "mahina", "month"]],
  ["yesterday", ["kal", "yesterday", "kl"]],
  ["today", ["aaj", "aj", "today", "abhi tak"]],
];

const NUM_WORDS: Record<string, number> = {
  ek: 1, ik: 1, do: 2, teen: 3, tin: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, chhah: 6, saat: 7, aath: 8, nau: 9, das: 10,
  gyarah: 11, barah: 12, pandrah: 15, bees: 20, pachees: 25, tees: 30, chalis: 40, pachas: 50, sau: 100,
  aadha: 0.5, adha: 0.5, aadhi: 0.5, dedh: 1.5, derh: 1.5, dhai: 2.5, dhaai: 2.5,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, twenty: 20, half: 0.5,
};
const UNIT_WORDS: Record<string, string> = {
  kilo: "kg", kg: "kg", kgs: "kg", kilogram: "kg", gram: "gram", grams: "gram", gm: "gram", g: "gram",
  litre: "litre", liter: "litre", ltr: "litre", l: "litre", ml: "ml",
  packet: "packet", packets: "packet", paket: "packet", pack: "packet", piece: "piece", pieces: "piece", pc: "piece",
  bottle: "bottle", bottles: "bottle", botal: "bottle", darjan: "dozen", dozen: "dozen", dajan: "dozen",
};
const MONEY_AFTER = ["rupaye", "rupay", "rupees", "rupee", "rupiya", "rs", "ka", "ki", "ke"];
const NOT_NAMES = new Set(["maine", "humne", "usne", "unhone", "aaj", "kal", "saamaan", "saman", "sab", "kisi", "customer", "isko", "usko", "mujhe", "hamein", "unko", "inko"]);

function numberOf(token: string | undefined): number | null {
  if (!token) return null;
  const m = token.match(/^(\d+)(?:point(\d+))?$/);
  if (m) return Number(m[2] ? `${m[1]}.${m[2]}` : m[1]);
  return NUM_WORDS[token] ?? null;
}

/** Quantity and unit said next to a product name: "2 kilo chawal", "aadha kilo cheeni", "maggi 3 packet". */
function quantityNear(tokens: string[], start: number, end: number): { quantity: number | null; unit: string | null; used: number[] } {
  const before = tokens.slice(Math.max(0, start - 3), start);
  for (let i = before.length - 1; i >= 0; i--) {
    const q = numberOf(before[i]);
    if (q === null) continue;
    const unit = UNIT_WORDS[before[i + 1] ?? ""] ?? null;
    if (i + 1 < before.length && !unit) continue; // a number not directly before the name (or its unit)
    return { quantity: q, unit, used: [start - before.length + i] };
  }
  const q = numberOf(tokens[end]);
  if (q !== null) return { quantity: q, unit: UNIT_WORDS[tokens[end + 1] ?? ""] ?? null, used: [end] };
  return { quantity: null, unit: null, used: [] };
}

/**
 * Whether a number the LLM filled in was actually said. The LLM sometimes works out prices or
 * totals itself; those must come from the shop's price list, not its arithmetic. Spoken compound
 * numbers ("dhai sau", "paanch hazaar") are trusted, since they don't appear as single tokens.
 */
export function wasSaid(n: number, userText: string): boolean {
  if (/\b(sau|so|hazaar|hazar|hajar|hundred|thousand|lakh)\b/i.test(userText)) return true;
  return numbersIn(userText).includes(n);
}

/** Every number in a message, in digits or words ("2", "1.5", "do", "dhai"). */
export function numbersIn(text: string): number[] {
  const t = normalize(text.replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/(\d)\.(\d)/g, "$1point$2"));
  return t.split(" ").map(numberOf).filter((n): n is number => n !== null);
}

export type Mention = { name: string; key: string };

const TIME_WORDS = new Set(["din", "dino", "days", "day", "hafte", "hafta", "week", "mahine", "mahina", "month"]);
/** Long-vowel spellings from Devanagari: "चुका दिया" → "chukaa diyaa". */
const PAID_LONG = /\b(diyaa|diye|die|chukaa\w*|bhejaa|bheje|bhar diyaa)\b/;
/** Paying everything owed, no amount said: "udhaar chuka diya", "poora hisaab de diya". */
const SETTLED = /\b(chuk\w*|clear|poora|pura|sab|saara|sara|hisaab|hisab)\b/;
const SUPPLIER_PAID = ["diye", "diya", "de diye", "de diya", "bheje", "bheja", "bhej diye", "payment", "chukaya", "chuka diya", "bhar diya", "jama kiya", "paid", "transfer"];

/** "kal" 1, "parson" 2, "3 din pehle" 3, "pichhle hafte" 7: when a payment was made. */
function daysAgo(t: string, tokens: string[]): number | null {
  const i = tokens.findIndex((w, n) => (w === "din" || w === "dino" || w === "days") && ["pehle", "pahle", "ago", "purana"].includes(tokens[n + 1] ?? ""));
  if (i > 0) return numberOf(tokens[i - 1]);
  if (any(t, ["pichhle hafte", "pichle hafte", "last week"])) return 7;
  if (any(t, ["parson", "parso"])) return 2;
  if (any(t, ["kal", "yesterday"])) return 1;
  return null;
}

/** "15 din baad denge" 15, "agle hafte" 7: when a delivery's bill is to be paid. */
function dueInDays(t: string, tokens: string[]): number | null {
  const i = tokens.findIndex((w, n) => (w === "din" || w === "dino" || w === "days") && ["baad", "bad", "mein", "me", "later"].includes(tokens[n + 1] ?? ""));
  if (i > 0) return numberOf(tokens[i - 1]);
  const h = tokens.findIndex((w, n) => (w === "hafte" || w === "hafta" || w === "week") && ["baad", "bad", "mein", "me"].includes(tokens[n + 1] ?? ""));
  if (h > 0) return (numberOf(tokens[h - 1]) ?? 1) * 7;
  if (any(t, ["agle hafte", "next week"])) return 7;
  if (any(t, ["agle mahine", "next month"])) return 30;
  return null;
}

/** "Rahul ne 70 ka saamaan kharida" (also from Devanagari: "khareedaa"): a customer buying, not paying. */
const BOUGHT = /\b(kh(a|aa)?r(i|ee)d(a|aa|e|i|ee)|saa?maa?n|saman|bought|purchased)\b/;
const PAID_BACK = /\b(diy(a|aa|e)|d(i|ee)ye|de diye|chuka\w*|waa?pas|vaa?pas|jama|mil(a|aa|e|ee)|paid|payment|lauta\w*)\b/;
export function customerBought(t: string): boolean {
  return BOUGHT.test(t) && !PAID_BACK.test(t);
}

const TAKE_BACK = ["hata do", "hatao", "hata", "hata dijiye", "cancel", "cancel karo", "delete", "remove", "mita do", "mitao", "nikal do", "nikalo", "undo", "wapas lo"];
const LAST_ENTRY = ["entry", "pichli", "pichhli", "pichla", "pichhla", "aakhri", "akhri", "last", "galat", "abhi wali", "abhi wala"];
const DROP_PRODUCT = ["stock se", "list se", "dukaan se", "product", "saamaan", "saman", "bechna band", "band kar do", "band karo", "nahi bechenge", "nahi bechte", "nahi rakhenge", "delete", "remove"];
const PRICE_WORDS = ["rate", "daam", "dam", "price", "keemat", "kimat", "mrp", "bhav", "bhaav"];
const COST_WORDS = ["khareed", "kharid", "khareedne", "kharidne", "buying", "cost", "lagat"];
const REORDER_WORDS = ["reorder", "alert", "minimum", "se kam ho", "kam ho to", "kam hone par", "kam ho jaye"];
const DO_VERBS = new Set(["kar", "de", "hata", "badal", "badha", "ghata", "rakh", "bata", "likh", "mita", "nikal", "chhod", "chod", "bana"]);
const SET_WORDS = ["kar do", "kardo", "karo", "kar dijiye", "badlo", "badal do", "change", "set", "rakho", "rakh do", "ho gaya", "ho gayi", "ab", "update", "naya", "nayi"];

/**
 * Changes to what's already recorded: a product's price or reorder level, removing a product,
 * or taking back a saved entry. Null when the message isn't one of these.
 */
function changeOfRecord(t: string, tokens: string[], products: Mention[], items: Item[], customer: string | null, knownName: string | null): Partial<Intent> | null {
  const knownCustomer = knownName;
  const takeBack = any(t, TAKE_BACK);
  // Taking back an entry: "pichli entry cancel karo", "Sunita ka aakhri udhaar hatao".
  if (any(t, ["undo", "pichli entry", "pichhli entry", "last entry", "aakhri entry", "akhri entry", "galat entry"]) || (takeBack && (knownCustomer ? any(t, [...LAST_ENTRY, "udhaar", "udhar", "payment", "bill", "jama"]) : !products.length && any(t, LAST_ENTRY)))) {
    const entry_kind = any(t, ["payment", "jama", "diye", "diya", "paise mile"])
      ? "payment"
      : any(t, ["udhaar", "udhar", "khaate", "khate"])
        ? "credit"
        : any(t, ["maal", "delivery", "aaya", "aayi", "stock aaya"])
          ? "delivery"
          : any(t, ["bill", "sale", "bikri"])
            ? "sale"
            : null;
    return { intent: "undo_entry", entry_kind, customer, items: [], amount_rupees: null };
  }
  if (products.length !== 1 || knownCustomer) return null;
  const product = products[0];
  // Numbers said outside the product's own name ("Parle-G 100g" keeps its 100).
  const keyTokens = product.key.split(" ");
  const start = tokens.findIndex((_, i) => keyTokens.every((k, j) => tokens[i + j] === k));
  // "kar do" / "hata do" is "do it", not the number 2.
  const doIt = (i: number) => tokens[i] === "do" && DO_VERBS.has(tokens[i - 1] ?? "");
  const numbers = tokens.map((tok, i) => ((start >= 0 && i >= start && i < start + keyTokens.length) || doIt(i) ? null : numberOf(tok))).filter((n): n is number => n !== null);
  // Removing a product: "Kala namak stock se hata do".
  if (takeBack && !numbers.length && any(t, DROP_PRODUCT)) return { intent: "remove_product", items: [{ ...items[0], quantity: null }] };
  // Changing a product: "Maggi ka rate 15 kar do", "Parle-G 10 se kam ho to batana".
  const value = numbers.at(-1);
  if (value == null) return null;
  const line: Item = { name: product.name, quantity: null, unit: null, price_rupees: null, cost_rupees: null, total_rupees: null };
  if (any(t, REORDER_WORDS)) return { intent: "update_product", items: [line], min_stock: value };
  if (any(t, COST_WORDS) && (any(t, PRICE_WORDS) || any(t, SET_WORDS))) return { intent: "update_product", items: [{ ...line, cost_rupees: value }] };
  if (any(t, PRICE_WORDS) && any(t, SET_WORDS)) return { intent: "update_product", items: [{ ...line, price_rupees: value }] };
  return null;
}

/** Guess the intent and entry details from keywords and the names found in the text. */
export function parseWithRules(text: string, found: { products: Mention[]; customer: string | null; supplier: string | null }): Intent {
  // Keep decimals and "₹500" through normalisation: "2.5" → "2point5", "₹500" → "rs 500", "1,500" → "1500".
  const prepared = text.replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/(\d)\.(\d)/g, "$1point$2").replace(/₹\s*/g, " rs ").replace(/%/g, " percent ");
  const t = normalize(prepared);
  const tokens = t.split(" ");
  const english = !/[ऀ-ॿ]/.test(text) && !any(t, ["hai", "ka", "ki", "ke", "kitna", "kitni", "kya", "aaj", "kal", "batao", "dikhao", "diya", "diye", "becha", "aaya", "aayi", "se", "ek", "do", "aur", "mein", "ko", "ne", "udhaar", "udhar", "baaki", "nahi", "haan", "karo", "hatao", "pichli", "pichla", "aakhri", "dena", "denge", "dunga", "maal"]);
  // Periods in the order they were said. "Pichhle hafte" is taken out before looking for a plain
  // "hafte", so it isn't also read as "this week".
  let rest = ` ${t} `;
  const said: { period: Period; at: number }[] = [];
  for (const [period, words] of PERIOD_WORDS) {
    const word = words.find((w) => rest.includes(` ${w} `));
    if (!word) continue;
    said.push({ period, at: rest.indexOf(` ${word} `) });
    rest = rest.replace(` ${word} `, ` ${"_".repeat(word.length)} `);
  }
  const periods = said.sort((a, b) => a.at - b.at).map((s) => s.period);

  // Entry lines: each product with the quantity said next to it.
  const used = new Set<number>();
  const items: Item[] = found.products.map((m) => {
    const keyTokens = m.key.split(" ");
    const start = tokens.findIndex((_, i) => keyTokens.every((k, j) => tokens[i + j] === k));
    const near = start >= 0 ? quantityNear(tokens, start, start + keyTokens.length) : { quantity: null, unit: null, used: [] };
    near.used.forEach((i) => used.add(i));
    return { name: m.name, quantity: near.quantity, unit: near.unit, price_rupees: null, cost_rupees: null, total_rupees: null };
  });
  // Money: a number followed by "rupaye"/"ka", or after "rs", that wasn't a quantity.
  const amounts: number[] = [];
  tokens.forEach((tok, i) => {
    const n = numberOf(tok);
    if (n === null || used.has(i) || n < 1) return;
    if (MONEY_AFTER.includes(tokens[i + 1] ?? "") || tokens[i - 1] === "rs" || (!items.length && /^\d+$/.test(tok))) amounts.push(n);
  });
  // A name we don't know yet, from "<Name> ko …" / "<Name> ne …" / "<Name> ke khaate".
  let customer = found.customer;
  if (!customer) {
    const i = tokens.findIndex((tok, n) => n > 0 && ["ko", "ne", "ka", "ke"].includes(tok) && /^[a-z]{3,}$/.test(tokens[n - 1]) && !NOT_NAMES.has(tokens[n - 1]) && numberOf(tokens[n - 1]) === null);
    const candidate = i > 0 ? tokens[i - 1] : null;
    if (candidate && !found.products.some((m) => m.key.split(" ").includes(candidate))) customer = candidate.charAt(0).toUpperCase() + candidate.slice(1);
  }
  const payment_method: Intent["payment_method"] = any(t, ["upi", "online", "gpay", "google pay", "phonepe", "phone pe", "paytm"])
    ? "upi"
    : any(t, ["udhaar", "udhar", "credit", "khaate", "khate", "baad mein"])
      ? "credit"
      : any(t, ["cash", "nakad", "nagad"])
        ? "cash"
        : null;

  const base: Intent = {
    intent: "unsupported", language: english ? "english" : "hinglish", products: found.products.map((m) => m.name), customer: found.customer,
    period: periods[0] ?? null, date: null, compare_to: periods[1] ?? null,
    items: [], amount_rupees: null, paid_rupees: null, payment_method: null, supplier: null, phone: null, stock_change: null,
    new_name: null, min_stock: null, entry_kind: null, days_ago: null, due_in_days: null,
    expense_category: null, in_days: null, discount_pct: null, late_days: null, sales_down_pct: null, withdrawal_rupees: null,
  };
  const entry = { items, amount_rupees: amounts[0] ?? null, payment_method, customer, supplier: found.supplier, phone: t.match(/\b[6-9]\d{9}\b/)?.[0] ?? null };

  const sold = any(t, ["becha", "bech", "beche", "bechi", "bech diya", "sold", "bika", "biki", "liya", "liye", "le gaye", "le gayi"]);
  const came = any(t, ["aaya", "aayi", "aaye", "aya", "ayi", "aye", "mangaya", "received", "arrived", "kharida", "kharide", "add karo", "jodo"]);
  const paid = any(t, ["chuka", "chukaya", "chuka diya", "lautaya", "wapas", "paid", "payment", "jama", "diye", "diya", "de diye", "de gaye", "de gayi"]);
  const udhar = any(t, ["udhaar", "udhar", "udhari", "baaki", "baki", "bakaya", "credit", "owe", "owes", "khata", "khaate", "dena"]);
  const question = any(t, ["kitna", "kitni", "kitne", "kya", "how", "what", "kaun", "kis", "batao", "dikhao", "show", "tell", "kab"]);

  const decision = decisionOf(t, tokens, amounts, found, customer, base);
  if (decision) return decision;
  if (!items.length && !found.customer && any(t, ["kam padega", "kam padegi", "kam pad jayega", "paisa hoga", "paise honge", "paisa bachega", "cash kab", "run out of cash", "cash forecast", "short of cash"])) return { ...base, intent: "cash_forecast" };
  // Money questions before the sales words: "kitna kamaya" is profit, "galle mein kitna" is cash.
  if (question && !items.length && !found.customer && !(udhar && !any(t, ["galle", "galla", "bank"]))) {
    if (any(t, ["kya kharid", "kya kharidun", "kya lun", "kya loon", "kya le lun", "kitne ka maal", "kitna maal", "kharch kar sakta", "kharch kar sakti", "spend", "what should i buy", "what to buy", "budget"]) || (amounts.length && any(t, ["mein kya", "me kya"])))
      return { ...base, intent: "purchase_plan", amount_rupees: amounts.length ? Math.max(...amounts) : null };
    if (any(t, ["galle", "galla", "galle mein", "drawer", "bank mein", "bank me", "kitna paisa", "kitne paise", "kitna cash", "how much cash", "cash in hand", "mere paas"])) return { ...base, intent: "cash_position" };
    if (any(t, ["munafa", "munaafa", "profit", "kamaya", "kamai", "kamayi", "fayda", "faayda", "earned", "earn", "margin", "bachat"])) return { ...base, intent: "profit_summary" };
  }
  if (any(t, ["kab khatam", "run out", "khatam hoga", "khatam hogi"])) return { ...base, intent: "stock_runout" };
  if (any(t, ["mangwana", "mangwaun", "order karun", "order karna", "kya order", "what to order", "reorder"])) return { ...base, intent: "restock_suggestions", supplier: found.supplier };
  if (any(t, ["hogi", "hoga", "andaaza", "andaza", "forecast", "predict", "will be", "next week", "agle"]) && !(items.length && came)) return { ...base, intent: "forecast_revenue" };
  if (!question) {
    const change = changeOfRecord(t, tokens, found.products, items, customer, found.customer ?? found.supplier);
    if (change) return { ...base, ...entry, ...change };
    // The shop paying a supplier: "Sharma ko 5000 diye", "kal Agarwal ko 2000 UPI se bheje".
    if (found.supplier && !items.length && (amounts.length || SETTLED.test(t)) && (any(t, SUPPLIER_PAID) || PAID_LONG.test(t)) && !hasPhrase(t, "ne")) {
      // The money, not "3" of "3 din pehle".
      const money = tokens.map((w, i) => (TIME_WORDS.has(tokens[i + 1] ?? "") ? null : numberOf(w))).filter((n): n is number => n != null && n >= 1);
      return { ...base, ...entry, intent: "pay_supplier", customer: null, amount_rupees: money.length ? Math.max(...money) : entry.amount_rupees, days_ago: daysAgo(t, tokens) };
    }
    if (any(t, ["naya customer", "new customer", "customer jodo", "customer add", "add customer", "customer banao"])) return { ...base, ...entry, intent: "add_customer" };
    if (any(t, ["naya product", "naya saamaan", "naya saman", "new product", "product jodo", "add product"])) return { ...base, ...entry, intent: "add_product" };
    if (items.length && any(t, ["toot", "tut", "toota", "tute", "toot gaye", "kharab", "damage", "damaged", "expire", "phat", "gir"])) return { ...base, ...entry, intent: "adjust_stock", stock_change: "reduce" };
    if (items.length && any(t, ["asal mein", "asal me", "actually", "gin", "ginti", "count"])) return { ...base, ...entry, intent: "adjust_stock", stock_change: "set" };
    if (items.length && came && !sold) {
      const paidBefore = any(t, ["pehle hi de diye", "pehle hi de diya", "already paid", "paise de diye", "pura de diya", "poora de diya", "payment kar diya"]);
      return { ...base, ...entry, intent: "add_stock", due_in_days: dueInDays(t, tokens), payment_method: entry.payment_method ?? (paidBefore ? "cash" : null) };
    }
    if (items.length && (sold || payment_method)) return { ...base, ...entry, intent: "record_sale" };
    if (!items.length && customer && amounts.length && !udhar && customerBought(t)) return { ...base, ...entry, intent: "record_sale" };
    if (!items.length && customer && hasPhrase(t, "ne") && paid && !any(t, ["udhaar liya", "udhar liya", "saamaan liya"])) return { ...base, ...entry, intent: "record_payment" };
    if (!items.length && customer && amounts.length && (udhar || sold)) return { ...base, ...entry, intent: "record_credit" };
  }
  if (udhar) return { ...base, intent: found.customer ? "check_balance" : "pending_udhar" };
  if (any(t, ["kam", "low", "khatam", "running out", "kam hai", "kam hain"]) && !found.products.length) return { ...base, intent: "low_stock" };
  if (found.products.length || any(t, ["stock", "bacha", "bachi", "bache", "left"])) return { ...base, intent: found.products.length ? "check_stock" : "low_stock" };
  const compare = periods.length > 1 || (periods.length === 1 && any(t, ["zyada", "jyada", "compare", "vs", "tulna", "more than", "less than", "better"]));
  if (compare && !found.customer) return { ...base, intent: "compare_periods" };
  if (any(t, ["sale", "sales", "sell", "sold", "bikri", "kamai", "kamaya", "revenue", "dhanda", "income", "earning", "earn", "hisaab", "hisab", "becha"])) {
    return { ...base, intent: "sales_summary" };
  }
  if (any(t, ["summary", "haal", "status", "report", "overview"])) return { ...base, intent: "business_summary" };
  if (found.customer) return { ...base, intent: "check_balance" };
  if (any(t, ["namaste", "namaskar", "hello", "hi", "hey", "thanks", "thank you", "dhanyavaad", "shukriya"])) return { ...base, intent: "greeting" };
  if (any(t, ["help", "madad", "kya kar sakte", "what can you"])) return { ...base, intent: "help" };
  return base;
}

const EXPENSE_WORDS: [NonNullable<Intent["expense_category"]>, string[]][] = [
  ["electricity", ["bijli", "light ka bill", "electricity", "current ka bill"]],
  ["rent", ["kiraya", "kiraaya", "rent"]],
  ["salary", ["salary", "tankhwah", "tankhah", "pagaar", "wages"]],
  ["transport", ["bhada", "bhaada", "auto", "rickshaw", "transport", "gaadi", "petrol", "diesel"]],
  ["packaging", ["thaili", "thailiyan", "polythene", "packing", "packaging", "carry bag"]],
  ["maintenance", ["repair", "marammat", "theek karwaya", "mistri"]],
];
const PERCENT = (tokens: string[]) => {
  const i = tokens.findIndex((w, n) => ["percent", "pratishat", "pc", "taka"].includes(tokens[n + 1] ?? "") && numberOf(w) !== null);
  return i >= 0 ? numberOf(tokens[i]) : null;
};

/** Briefing, collections, what-ifs, expenses and the owner's withdrawals. */
function decisionOf(t: string, tokens: string[], amounts: number[], found: { products: Mention[]; customer: string | null; supplier: string | null }, customer: string | null, base: Intent): Intent | null {
  if (any(t, ["kya karna chahiye", "kya karna hai", "kya karun", "kya karu", "aaj ka kaam", "aaj ke kaam", "briefing", "what should i do", "to do today"])) return { ...base, intent: "morning_briefing" };
  if (any(t, ["kisse paise", "kis se paise", "kisse lena", "kis se lena", "kisse maangu", "kis se maangu", "kisse udhaar", "kis se udhaar", "kisko phone", "wasool", "vasool", "who should i collect", "collect from"])) return { ...base, intent: "collections" };
  const withdraw = any(t, ["ghar ke liye", "ghar kharch", "apne liye", "apne kharch", "personal", "for home", "nikale", "nikaale", "nikala", "nikaala", "withdraw", "nikalun", "nikaalun"]);
  const hypothetical = any(t, ["maang raha", "maang rahe", "mang raha", "mang rahe", "maangega", "maangenge", "what if", "agar", "to kya", "toh kya", "ho gayi to", "ho gaya to", "late hoga", "late aaye", "der se", "de raha hai", "de rahe hai", "offer", "chhoot", "chhut", "discount", "scheme", "nikalun", "nikaalun", "lun kya", "loon kya"]);
  if (hypothetical) {
    const discount = any(t, ["chhoot", "chhut", "discount", "offer", "scheme", "percent"]) ? PERCENT(tokens) : null;
    const lateN = tokens.findIndex((w, n) => (w === "din" || w === "days") && ["late", "der"].includes(tokens[n + 1] ?? ""));
    const late = any(t, ["late", "der se", "nahi dega", "nahi denge", "nahi aayega"]) ? (lateN > 0 ? numberOf(tokens[lateN - 1]) : 14) : null;
    const salesDown = any(t, ["sale", "sales", "bikri"]) && any(t, ["kam", "down", "gir", "girti", "drop"]) ? PERCENT(tokens) ?? 20 : null;
    const money = amounts.filter((a) => a !== discount && a !== salesDown && a !== late && a >= 100);
    const takeOut = withdraw && money.length ? Math.max(...money) : null;
    const supplierMoney = !takeOut && money.length ? Math.max(...money) : null;
    const inDays = any(t, ["parson", "parso"]) ? 2 : any(t, ["kal", "tomorrow"]) ? 1 : any(t, ["aaj", "today", "abhi"]) ? 0 : null;
    if (supplierMoney || late || salesDown || takeOut) {
      return {
        ...base,
        intent: "what_if",
        supplier: found.supplier ?? (any(t, ["distributor", "supplier", "company"]) ? "distributor" : null),
        customer: late ? (found.customer ?? customer) : null,
        amount_rupees: supplierMoney,
        in_days: inDays,
        discount_pct: discount,
        late_days: late,
        sales_down_pct: salesDown,
        withdrawal_rupees: takeOut,
      };
    }
  }
  if (found.products.length || found.supplier || !amounts.length) return null;
  const paidWords = any(t, ["diya", "diye", "di", "de diya", "bhara", "bhar diya", "paid", "kharch", "kharcha", "lage", "laga", "aaya", "aayi", "bill"]);
  if (withdraw && !found.customer) return { ...base, intent: "owner_withdrawal", amount_rupees: Math.max(...amounts), payment_method: any(t, ["upi", "bank", "online"]) ? "upi" : any(t, ["cash", "galle", "galla"]) ? "cash" : null };
  const category = EXPENSE_WORDS.find(([, words]) => any(t, words))?.[0];
  if (category && paidWords && !found.customer) return { ...base, intent: "record_expense", amount_rupees: Math.max(...amounts), expense_category: category, payment_method: any(t, ["upi", "online", "gpay", "paytm", "phonepe"]) ? "upi" : any(t, ["cash", "nakad"]) ? "cash" : null };
  return null;
}

/** The keyword parser with names looked up in the shop's catalog. */
export function parseTextWithRules(text: string, catalog: Catalog): Intent {
  const person = findMentions(text, catalog.customers)[0];
  // "Mohan" with Mohan Lal and Mohan Singh both customers: keep the name as said, so the draft
  // offers both instead of the parser quietly picking one.
  const shared = person && catalog.customers.filter((c) => c.keys.includes(person.key)).length > 1;
  return parseWithRules(text, {
    products: findMentions(text, catalog.products).map((m) => ({ name: m.entry.name, key: m.key })),
    customer: person ? (shared ? person.key.replace(/\b\w/g, (c) => c.toUpperCase()) : person.entry.name) : null,
    // "Sunita Verma" is a customer, not the supplier Verma FMCG.
    supplier: findMentions(text, catalog.suppliers).filter((m) => !person || !hasPhrase(person.key, m.key))[0]?.entry.name ?? null,
  });
}

/** Short yes/no answers to a preview card, recognised without the LLM. */
// A bare yes or no, in any mix of these words ("haan ji, save kar do", "nahi rehne do"). A message
// with anything else in it ("nahi, 3 kilo") is a correction and goes to the parser.
const YES_STRONG = new Set(["haan", "han", "ha", "haa", "ji", "yes", "ok", "okay", "theek", "thik", "sahi", "save", "confirm", "done", "chalega", "bilkul", "pakka", "kardo"]);
const YES_FILL = new Set(["hai", "kar", "karo", "do", "de", "dijiye", "kijiye", "please", "plz", "it", "bhai", "ho", "gaya", "lo", "lijiye", "le", "dena", "kariye", "na"]);
const NO_STRONG = new Set(["nahi", "nahin", "na", "no", "cancel", "mat", "rehne", "rahne", "chhodo", "chodo", "galat"]);
const NO_FILL = new Set(["hai", "karo", "do", "dijiye", "chahiye", "please", "it", "bhai", "ji"]);

/** A yes word and no numbers: an LLM "confirm" is only trusted for messages like this. */
export function soundsLikeYes(text: string): boolean {
  const words = normalize(text).split(" ");
  return words.some((w) => YES_STRONG.has(w)) && numbersIn(text).length === 0;
}

export function quickAnswer(text: string): "confirm" | "cancel" | null {
  const words = normalize(text).split(" ").filter(Boolean);
  if (!words.length || words.length > 6) return null;
  const only = (strong: Set<string>, fill: Set<string>) => words.some((w) => strong.has(w)) && words.every((w) => strong.has(w) || fill.has(w));
  if (only(NO_STRONG, NO_FILL)) return "cancel";
  if (only(YES_STRONG, YES_FILL)) return "confirm";
  return null;
}

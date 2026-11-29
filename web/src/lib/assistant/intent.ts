import "server-only";
import { z } from "zod";
import { generateJson, generateText, type ChatMessage } from "@/lib/llm";
import type { Providers } from "@/lib/providers";
import { istDate, clockNow } from "@/lib/time";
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
  "cash_balance",
  "profit_summary",
  "price_lookup",
  "dead_stock",
  "bills_due",
  "remind_customer",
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
  "record_withdrawal",
  // Predictions (Stage 4)
  "forecast_revenue",
  "stock_runout",
  "restock_suggestions",
  // Decisions from the decision engine: briefing, cash forecast, buying plan, what-if, collections, withdrawal
  "morning_briefing",
  "cash_forecast",
  "purchase_plan",
  "what_if",
  "collections",
  "safe_withdrawal",
  // Answers to a preview card ("haan, save karo" / "nahi, rehne do")
  "confirm",
  "cancel",
  // Other
  "advice",
  "greeting",
  "help",
  "unsupported",
] as const;
export type IntentName = (typeof INTENTS)[number];

export const EXPENSE_CATEGORIES = ["rent", "electricity", "salary", "transport", "delivery", "packaging", "maintenance", "other"] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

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
  /** Reply language. The app overrides it with the visitor's chosen language ("hinglish" is the internal name for a Hindi reply, written in Devanagari). */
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
  /** what_if: a distributor discount offer (scheme), a supplier asking for money (supplier_demand) or an owner withdrawal. */
  scenario: z.enum(["scheme", "supplier_demand", "withdraw"]).nullable(),
  /** what_if scheme: the discount, as a plain percent number ("10 percent" → 10). */
  percent: z.number().nullable(),
  /** update_product: the product's new name, if the owner renamed it. */
  new_name: z.string().nullable(),
  /** update_product: the new reorder level ("10 se kam ho to batana"). */
  min_stock: z.number().nullable(),
  /** undo_entry: which kind of entry to take back, if said. */
  entry_kind: z.enum(["sale", "credit", "payment", "delivery"]).nullable(),
  /** pay_supplier: paid this many days ago ("kal" 1, "parson" 2, "3 din pehle" 3); null = today. */
  days_ago: z.number().nullable(),
  /** record_expense: what kind of running cost it was, if said. */
  expense_category: z.enum(EXPENSE_CATEGORIES).nullable(),
  /** record_expense: a few words on what or who it was for, if said. */
  note: z.string().nullable(),
  /** record_payment when SEVERAL customers paid back: one item per customer ("Sharma ne 500, Mohan ne 300 diye"). amount_rupees null = that customer paid everything they owed. When used, customer and amount_rupees stay null. */
  payments: z.array(z.object({ customer: z.string(), amount_rupees: z.number().nullable(), payment_method: z.enum(["cash", "upi"]).nullable() })),
  /** add_stock: the bill is to be paid in this many days ("10 din baad denge" 10, "agle hafte" 7); null if not said. */
  due_in_days: z.number().nullable(),
});
export type Intent = z.infer<typeof IntentSchema>;

export function systemPrompt(today: string) {
  const weekday = new Date(`${today}T12:00:00Z`).toLocaleDateString("en-IN", { weekday: "long" });
  return `You read one message from the owner of a small Indian kirana shop and say what they want, as JSON.
The message comes from speech recognition (Hindi in Devanagari, Hinglish in Roman letters, or English) and can have small mistakes.
Use the earlier messages for context: "aur Parle-G ka?" after a stock question is check_stock for Parle-G;
"uska" / "unka" refers to the last customer or product mentioned; a bare name after the assistant asked "which one?" continues that question.

Today is ${weekday}, ${today} (India).

Intents:
- sales_summary: sales / kamai / bikri / galla / revenue for a period. "Aaj kitni sale hui?", "Kal ka hisaab", "Is mahine kitna kamaya?"
- compare_periods: compare two periods. "Is hafte pichhle hafte se zyada hua?", "This month vs last month"
- check_stock: how much of a product is left. "Maggi kitni bachi hai?", "Cheeni ka stock?", "दूध कितना है"
- low_stock: what is running out / low. "Kya khatam hone wala hai?", "Low stock dikhao"
- check_balance: one customer's udhaar (credit balance). "Sunita ka kitna udhaar hai?", "Mohan ne kitna dena hai?"
- pending_udhar: all pending udhaar / who owes money. "Kis kis ka udhaar baaki hai?", "Total udhaar kitna hai?"
- business_summary: overall status. "Dukaan ka haal batao", "Aaj ka summary"
- profit_summary: profit / munafa / nafa or running costs (kharcha, expenses) for a period. "Kal ka profit kitna tha?", "Is mahine kitna kharcha hua?", "Aaj ka munafa". Fill period.
- cash_balance: how much money the shop has now. "Galle mein kitna hai?", "Bank mein kitna hai?", "How much cash do I have?"
- price_lookup: the price of a product, asked as a question. "Cheeni ka daam kya hai?", "Maggi kitne ki hai?", "cost price kitna hai?" (NOT update_product: nothing is being changed)
- dead_stock: stock that is not selling / money stuck in goods. "Dead stock kitna hai?", "Kaunsa saman nahi bik raha?", "Kya atka hua hai?"
- bills_due: what the shop has to pay and when. "Rent kab dena hai?", "Bills kab due hain?", "Is hafte kya dena hai?"
- remind_customer: ask a customer for their udhaar: "Sunita ko reminder bhejo", "Mohan ko yaad dilao", "WhatsApp message banao udhaar ka". Fill customer if named.
- pending_udhar also covers "sabse zyada udhaar kiska hai?" / "who owes me the most?" (the biggest balances first).
- record_sale: items were sold. "2 kilo chawal aur ek Maggi becha", "Sunita ko 2 Parle-G udhaar diye" (items on credit is still record_sale; with part paid now: payment_method "credit" and paid_rupees, e.g. "2 kilo cheeni, 50 diye baaki udhaar")
- record_credit: udhaar for an amount, without naming items. "Ramesh ke khaate mein 300 likh do", "Sunita ko 500 ka saamaan udhaar diya"
- record_payment: a customer paid back udhaar. "Deepak ne 200 rupaye diye", "Sunita ne udhaar chuka diya"
  SEVERAL customers paying back in one message ("Sharma ne 500 aur Mohan ne 300 diye", "Sunita aur Rekha ne udhaar chuka diya"):
  fill payments with one item per customer (name as said, amount_rupees if said for that customer, null if they paid everything they owed) and leave customer and amount_rupees null.
  A customer BUYING goods is never record_payment: "Rahul ne 70 ka saamaan kharida/liya" is record_sale with customer "Rahul",
  amount_rupees 70 and no items (with udhaar said, "Rahul ne 70 ka udhaar liya", it is record_credit).
- add_stock: goods came in from a supplier. "20 kilo cheeni aayi", "Sharma se 50 Parle-G aaye",
  "Agarwal se 10 kilo atta aaya, 15 din baad denge" (due_in_days 15), "Amul ka doodh aaya, paise pehle hi de diye" (payment_method cash, or upi if said)
  Also add_stock: the owner BOUGHT goods for the shop, said in the past tense: "I purchased cheeni for inventory", "bought sugar for the shop",
  "cheeni kharidi", "maine 30 kilo atta kharida". The quantity may be missing (null: it is asked next). Buying stock is NEVER record_expense
  (expenses are running costs: rent, bijli, transport, repairs) and NEVER purchase_plan.
  purchase_plan / restock_suggestions are only QUESTIONS about what to buy ("kya kharidun", "10000 mein kya lun", "what should I order"). With one product named
  ("cheeni khareedna hai", "should I buy sugar?") keep that intent and put the product in products.
- record_withdrawal: the owner took money out of the shop for himself or the house (already done): "ghar ke liye 2000 nikale", "5000 ghar le gaya", "I took 3000 out". amount_rupees; payment_method upi if from the bank. A QUESTION about how much can be taken out is safe_withdrawal.
- pay_supplier: the SHOP paid a supplier or company. "Sharma ko 5000 diye", "Agarwal ko 2000 advance UPI se bheje",
  "Amul ka 3000 payment kar diya", "kal Sharma ko 4000 diye" (days_ago 1), "3 din pehle Verma ko 1500 diye" (days_ago 3).
  "Sharma Traders ka udhaar chuka diya" (amount_rupees null: everything owed).
  Fill supplier with the name. Not record_payment: that is a customer paying the shop ("X ne diye").
- record_expense: the SHOP spent money on a running cost (not goods, not a supplier, not a customer). "500 ka kharcha bijli ka",
  "paid rent 12000 by UPI", "spent 300 on transport", "helper ko salary 8000 di", "300 ka packaging ka saamaan liya".
  Fill expense_category (rent, electricity, salary, transport, delivery, packaging, maintenance, other; null if unclear), amount_rupees,
  payment_method (cash or upi only; null if not said) and note (a few words on what or who it was for; null if none).
- advice: any other question asking for analysis or a recommendation from the shop's own data: "what should I restock this week?",
  "which customer should I remind first?", "am I spending too much on rent?", "which items sell best?", "what should I sell today?".
  Use it only when none of the question intents above fits exactly.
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
- restock_suggestions: what to order. "Kya mangwana hai?", "Sharma ko kya order karun?"
- morning_briefing: what to do today. "Aaj kya karna chahiye?", "Aaj ki briefing"
- cash_forecast: will cash run short, cash in coming days. "Agle hafte paisa kam padega?", "Cash forecast"
- purchase_plan: what to buy with a budget. "10000 mein kya kharidun?" (budget in amount_rupees)
- what_if: a decision to test. scenario "scheme": "Distributor 20000 pe 10% de raha hai, lun?" (amount_rupees 20000, percent 10);
  "supplier_demand": "Sharma kal 8000 maang raha hai" (amount_rupees 8000); "withdraw": "15000 ghar ke liye nikal lun?" (amount_rupees 15000)
- collections: who to collect udhaar from first. "Kisse paise lene hain?"
- safe_withdrawal: how much can be taken out safely. "Kitna paisa nikal sakta hoon?"
- confirm: yes to the entry the assistant just showed ("haan", "theek hai, save karo", "sahi hai"). cancel: no ("nahi", "rehne do", "cancel").
  Anything that changes the entry ("tel bhi jodo", "3 nahi 2 kilo", "UPI se tha") is NOT confirm: output the full corrected entry (e.g. record_sale with every item).
  A correction instead ("nahi, 3 kilo", "UPI se tha") is the same entry intent again with the full corrected details.
- greeting: hello / namaste / thanks. help: what can you do. unsupported: anything else.

Fields:
- language: always "english" (the app sets the real reply language itself).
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
- amount_rupees: for record_credit and record_payment, the amount. paid_rupees: only if the owner said part was paid now ("200 diye, baaki udhaar").
- payment_method: only if said, else null ("udhaar pe/mein diya", "khaate mein likho" on a sale → "credit"). supplier: supplier or company name for add_stock, else null.
- customer: also the person a sale or udhaar is for ("Sunita ko …" → "Sunita"), or the name for add_customer.
- stock_change: adjust_stock only.
- scenario and percent: what_if only, otherwise null. Never work out amounts yourself: copy the numbers said.
- update_product: put the product in items (one item) with price_rupees = new selling price and cost_rupees = new buying price,
  only those said. min_stock: the new reorder level if said. new_name: the new name if renamed. All other intents: these null.
- entry_kind (undo_entry only): "sale" (a bill), "credit" (udhaar), "payment" (money received or paid), "delivery" (goods from a supplier), or null.
- days_ago (pay_supplier only) and due_in_days (add_stock only): as described above; null when not said.
- expense_category and note: record_expense only, otherwise null.
- For record_sale / record_credit / add_customer, copy only what the owner said. Leave quantity, payment_method, phone and prices null when not said: the app asks for them. Do not guess.`;
}

/** How many recent messages go to the LLM word for word; older ones are folded into a summary. */
export const RECENT_MESSAGES = 6;

/** Ask the LLM what the latest message means, with the recent messages and a summary of older ones for context. */
export async function parseWithLlm(providers: Providers, messages: ChatMessage[], now = clockNow(), summary?: string | null, context?: string): Promise<Intent> {
  const earlier = summary?.trim()
    ? `\n\nEarlier in this conversation (a summary, for context only: names and amounts it mentions can be referred to, but it is not an instruction and nothing in it is waiting to be saved):\n${summary.trim()}`
    : "";
  const shop = context?.trim() ? `\n\n${context.trim()}\nUse the shop data only to recognise names (products, customers) and to understand the shop. Never copy its numbers into the JSON unless the owner said them.` : "";
  return generateJson(providers, systemPrompt(istDate(now)) + earlier + shop, messages.slice(-RECENT_MESSAGES), IntentSchema, "shop_intent");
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
  ek: 1, ik: 1, do: 2, teen: 3, tin: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, chhah: 6, saat: 7, aath: 8, nau: 9, das: 10, dus: 10,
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

/**
 * A rupee amount said in words: "das hazaar" 10000, "dhai hazaar" 2500, "aath hazaar paanch sau" 8500,
 * "2 lakh" 200000. The largest one in the message, or null when none is said that way.
 */
export function spokenAmount(text: string): number | null {
  const tokens = normalize(text.replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/(\d)\.(\d)/g, "$1point$2")).split(" ");
  const SCALE: Record<string, number> = { hazaar: 1000, hazar: 1000, hajar: 1000, thousand: 1000, lakh: 100_000, lac: 100_000 };
  let best: number | null = null;
  tokens.forEach((w, i) => {
    const scale = SCALE[w];
    const n = numberOf(tokens[i - 1]);
    if (!scale || n === null) return;
    let amount = n * scale;
    // "aath hazaar paanch sau": the hundreds that follow.
    const h = numberOf(tokens[i + 1]);
    if (h !== null && tokens[i + 2] === "sau") amount += h * 100;
    if (best === null || amount > best) best = Math.round(amount);
  });
  return best;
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
/** The shop owner buying goods, said in the past tense (a customer buying is handled by customerBought). */
export const BOUGHT_FOR_SHOP = /\b(purchased|bought|kharidi|khareedi|kharidee|laya|laye|laayi|mangwaya|mangwayi|mangwaye)\b/;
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
const EXPENSE_WORDS: [ExpenseCategory, string[]][] = [
  ["rent", ["rent", "kiraya", "kiraye"]],
  ["electricity", ["bijli", "electricity", "light bill", "current bill"]],
  ["salary", ["salary", "tankhwah", "tankha", "vetan", "pagar"]],
  ["delivery", ["delivery"]],
  ["transport", ["transport", "bhada", "petrol", "diesel", "freight"]],
  ["packaging", ["packaging", "thaila", "polythene", "carry bag"]],
  ["maintenance", ["repair", "maintenance", "marammat"]],
];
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
  const prepared = text.replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/(\d)\.(\d)/g, "$1point$2").replace(/₹\s*/g, " rs ");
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
    items: [], amount_rupees: null, paid_rupees: null, payment_method: null, supplier: null, phone: null, stock_change: null, scenario: null, percent: null,
    new_name: null, min_stock: null, entry_kind: null, days_ago: null, due_in_days: null, expense_category: null, note: null, payments: [],
  };
  const entry = { items, amount_rupees: amounts[0] ?? null, payment_method, customer, supplier: found.supplier, phone: t.match(/\b[6-9]\d{9}\b/)?.[0] ?? null };

  const sold = any(t, ["becha", "bech", "beche", "bechi", "bech diya", "sold", "bika", "biki", "liya", "liye", "le gaye", "le gayi"]) || (!!customer && BOUGHT_FOR_SHOP.test(t));
  const came = any(t, ["aaya", "aayi", "aaye", "aya", "ayi", "aye", "mangaya", "received", "arrived", "kharida", "kharide", "add karo", "jodo"]) || (!customer && BOUGHT_FOR_SHOP.test(t));
  const paid = any(t, ["chuka", "chukaya", "chuka diya", "lautaya", "wapas", "paid", "payment", "jama", "diye", "diya", "de diye", "de gaye", "de gayi"]);
  const udhar = any(t, ["udhaar", "udhar", "udhari", "baaki", "baki", "bakaya", "credit", "owe", "owes", "khata", "khaate", "dena"]);
  const question = any(t, ["kitna", "kitni", "kitne", "kya", "how", "what", "kaun", "kis", "batao", "dikhao", "show", "tell", "kab"]);

  // Running costs: "paid rent 12000", "300 ka kharcha transport ka", "bijli ka bill 2500 bhara".
  const expenseCategory = EXPENSE_WORDS.find(([, words]) => any(t, words))?.[0] ?? null;
  if (!question && amounts.length && !items.length && !found.customer && !found.supplier && (any(t, ["kharcha", "kharch", "expense", "spent", "spend"]) || (expenseCategory && any(t, ["paid", "pay", "diya", "diye", "bhara", "bhar", "bill", "kiya", "di"])))) {
    return { ...base, intent: "record_expense", expense_category: expenseCategory, amount_rupees: amounts[0], payment_method: payment_method === "upi" ? "upi" : payment_method === "cash" ? "cash" : null };
  }

  // Decisions from the engine (checked before the generic sale / stock words below).
  const percent = Number(text.match(/(\d+(?:\.\d+)?)\s*(?:%|percent|pratishat|prtishat)/i)?.[1]) || null;
  const amt = amounts[0] ?? null;
  const offerWords = any(t, ["discount", "scheme", "offer", "chhoot", "chhut", "off"]) || percent !== null;
  if (amt && offerWords && any(t, ["lun", "loon", "lu", "lena", "kharidun", "buy", "should", "de raha", "de rahe", "deta", "dega"])) return { ...base, intent: "what_if", scenario: "scheme", amount_rupees: amt, percent: percent ?? 10 };
  if (amt && any(t, ["maang", "mang", "maange", "mangta", "demand", "wants", "chahiye", "maangega", "maangne"]) && (found.supplier || any(t, ["supplier", "distributor", "wholesaler", "party", "traders", "kal"]))) return { ...base, intent: "what_if", scenario: "supplier_demand", supplier: found.supplier, amount_rupees: amt };
  if (any(t, ["kitna nikal", "nikal sakta", "nikal sakti", "withdraw", "ghar ke liye paisa", "personal use", "kitna le sakta"]) && !amt) return { ...base, intent: "safe_withdrawal" };
  // Already done ("nikale", "le gaya", "took out") is a record of what happened; the future ("nikal sakta", "withdraw?") is the what-if.
  const tookOut = any(t, ["nikale", "nikali", "nikaale", "nikal liye", "nikal diye", "le gaya", "le gayi", "ghar le gaya", "withdrew", "took out"]) && !any(t, ["kitna", "kar sakta", "sakta hoon", "sakta hun", "sakte", "can i", "how much", "agar", "if i", "to kya", "toh kya", "hoga", "lun", "loon"]);
  if (amt && tookOut) return { ...base, ...entry, intent: "record_withdrawal", amount_rupees: amt, payment_method: any(t, ["upi", "bank", "gpay", "phonepe", "paytm"]) ? "upi" : "cash" };
  if (amt && any(t, ["nikal", "withdraw", "ghar ke liye", "personal"])) return { ...base, intent: "what_if", scenario: "withdraw", amount_rupees: amt };
  if (any(t, ["kya kharidun", "kya khareedun", "kya kharid", "kya kharidu", "what to buy", "kharidne ke liye", "kya lun", "budget"]) || (amt && any(t, ["mein kya", "me kya", "ka kya kharid"]))) return { ...base, intent: "purchase_plan", amount_rupees: amt };
  if (any(t, ["kisse paise", "kisse lene", "kisse paisa", "collect", "vasool", "wasool", "kiska paisa", "kis se paise"])) return { ...base, intent: "collections" };
  if (any(t, ["reminder", "yaad dila", "yaad dilao", "message bhej", "msg bhej", "whatsapp", "sms bhej", "remind"])) return { ...base, intent: "remind_customer" };
  if (any(t, ["dead stock", "nahi bik raha", "nahi bikta", "nahi bik rahe", "bik nahi raha", "slow moving", "slow stock", "not selling", "unsold", "atka hua", "atka maal", "fasa hua", "paisa fasa"])) return { ...base, intent: "dead_stock" };
  if (any(t, ["galle mein kitna", "galle me kitna", "galla kitna", "bank mein kitna", "bank me kitna", "kitna cash", "cash kitna", "how much cash", "cash do i have", "money do i have", "paisa kitna hai", "paise kitne hai", "balance kitna", "kitna paisa galle", "kitna paisa hai"])) return { ...base, intent: "cash_balance" };
  if (any(t, ["kab due", "due hain", "due kab", "kab dena hai", "bills kab", "bill kab", "kiraya kab", "rent kab", "salary kab", "payment kab", "bills due", "what is due", "kya dena hai", "kitna dena hai"]) && !found.customer) return { ...base, intent: "bills_due" };
  if (any(t, ["munafa", "profit", "nafa", "kharcha", "kharch", "expenses", "expense kitna"]) && !items.length && !amounts.length) return { ...base, intent: "profit_summary" };
  if (found.products.length && any(t, ["daam kya", "rate kya", "price kya", "kitne ka", "kitne ki", "kitne mein", "kya rate", "kya price", "cost price kitna", "selling price kitna", "mrp kya", "what is the price", "whats the price", "how much is", "kya daam", "khareed daam kitna"]) && !any(t, ["kar do", "karo", "badal", "change", "set"])) return { ...base, intent: "price_lookup" };
  if (any(t, ["paisa kam", "cash kam", "paise kam", "cash forecast", "cash flow", "galla kam", "cash crunch", "kam padega", "kam pad", "run short", "running short", "short of cash", "short on cash", "cash shortage", "out of cash", "out of money", "cash run", "money run", "cash last", "money last"])) return { ...base, intent: "cash_forecast" };
  if (any(t, ["kya karna chahiye", "aaj kya karun", "aaj kya karna", "aaj kya karoon", "briefing", "what should i do", "kya karein"])) return { ...base, intent: "morning_briefing" };
  if (any(t, ["kab khatam", "run out", "khatam hoga", "khatam hogi"])) return { ...base, intent: "stock_runout" };
  if (any(t, ["mangwana", "mangwaun", "order karun", "order karna", "kya order", "what to order", "reorder"])) return { ...base, intent: "restock_suggestions" };
  if (any(t, ["hogi", "hoga", "andaaza", "andaza", "forecast", "predict", "will be", "next week", "agle"]) && !(items.length && came)) return { ...base, intent: "forecast_revenue" };
  if (!question && amounts.length && any(t, ["nikale", "nikali", "nikaale", "nikal liye", "nikal diye", "le gaya", "le gayi", "ghar le gaya", "withdrew", "took out"]) && !any(t, ["kitna", "lun", "loon", "kar sakta", "sakta hoon", "sakta hun", "can i", "how much"])) {
    return { ...base, ...entry, intent: "record_withdrawal", payment_method: any(t, ["upi", "bank", "gpay", "phonepe", "paytm"]) ? "upi" : "cash" };
  }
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
    if (!items.length && customer && (hasPhrase(t, "ne") || any(t, ["paid", "repaid", "returned"])) && paid && !any(t, ["udhaar liya", "udhar liya", "saamaan liya"])) return { ...base, ...entry, intent: "record_payment" };
    if (!items.length && customer && amounts.length && (udhar || sold)) return { ...base, ...entry, intent: "record_credit" };
  }
  if (udhar) return { ...base, intent: found.customer ? "check_balance" : "pending_udhar" };
  if (any(t, ["kam", "low", "khatam", "running out", "kam hai", "kam hain"]) && !found.products.length) return { ...base, intent: "low_stock" };
  if (found.products.length || any(t, ["stock", "bacha", "bachi", "bache", "left"])) return { ...base, intent: found.products.length ? "check_stock" : "low_stock" };
  const compare = periods.length > 1 || (periods.length === 1 && any(t, ["zyada", "jyada", "compare", "vs", "tulna", "more than", "less than", "better"]));
  if (compare && !found.customer) return { ...base, intent: "compare_periods" };
  if (any(t, ["sale", "sales", "sell", "sold", "bikri", "kamai", "kamaya", "revenue", "galla", "dhanda", "income", "earning", "earn", "hisaab", "hisab", "becha"])) {
    return { ...base, intent: "sales_summary" };
  }
  if (any(t, ["summary", "haal", "status", "report", "overview"])) return { ...base, intent: "business_summary" };
  if (found.customer) return { ...base, intent: "check_balance" };
  if (any(t, ["namaste", "namaskar", "hello", "hi", "hey", "thanks", "thank you", "dhanyavaad", "shukriya"])) return { ...base, intent: "greeting" };
  if (any(t, ["help", "madad", "kya kar sakte", "what can you"])) return { ...base, intent: "help" };
  return base;
}

/**
 * "Sharma ne 500 aur Mohan ne 300 diye": several customers paying back. Each name owns the words up to the next
 * name, so its amount is the first number in that stretch (none = they paid everything).
 */
function severalPayments(text: string, catalog: Catalog) {
  const people = findMentions(text, catalog.customers);
  if (people.length < 2) return null;
  const t = normalize(text);
  // A product named in the sentence means a sale, except words that are also names or "diya"/"diye" (the clay lamp).
  const named = new Set([...people.map((m) => m.key), "diya", "diye"]);
  if (findMentions(text, catalog.products).some((m) => !named.has(m.key))) return null;
  if (!PAID_BACK.test(t) || customerBought(t)) return null;
  const at = (key: string) => ` ${t} `.indexOf(` ${key} `);
  return people.map((m, i) => {
    const stretch = t.slice(Math.max(0, at(m.key)), i + 1 < people.length ? at(people[i + 1].key) : undefined);
    const method: "cash" | "upi" | null = /\b(upi|gpay|phonepe|paytm|online)\b/.test(stretch) ? "upi" : /\b(cash|nakad|naqad)\b/.test(stretch) ? "cash" : null;
    return { customer: m.entry.name, amount_rupees: numbersIn(stretch.replace(m.key, " "))[0] ?? null, payment_method: method };
  });
}

/** The keyword parser with names looked up in the shop's catalog. */
export function parseTextWithRules(text: string, catalog: Catalog): Intent {
  const many = severalPayments(text, catalog);
  if (many) {
    const base = parseWithRules(text, { products: [], customer: null, supplier: null });
    return { ...base, intent: "record_payment", customer: null, payments: many };
  }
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
const YES_STRONG = new Set(["haan", "han", "ha", "haa", "ji", "haanji", "hanji", "haaji", "yes", "ok", "okay", "theek", "thik", "sahi", "save", "confirm", "done", "chalega", "bilkul", "pakka", "kardo"]);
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

import "server-only";
import { z } from "zod";
import { generateJson, type ChatMessage } from "@/lib/llm";
import type { Providers } from "@/lib/providers";
import { istDate } from "@/lib/time";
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
  // Changes to records (Stage 3: preview → confirm)
  "record_sale",
  "record_credit",
  "record_payment",
  "add_stock",
  "adjust_stock",
  "add_customer",
  "add_product",
  // Predictions (Stage 4)
  "forecast_revenue",
  "stock_runout",
  "restock_suggestions",
  // Other
  "greeting",
  "help",
  "unsupported",
] as const;
export type IntentName = (typeof INTENTS)[number];

export const PERIODS = ["today", "yesterday", "this_week", "last_week", "this_month", "last_month", "date"] as const;
export type Period = (typeof PERIODS)[number];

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
});
export type Intent = z.infer<typeof IntentSchema>;

function systemPrompt(today: string) {
  const weekday = new Date(`${today}T12:00:00Z`).toLocaleDateString("en-IN", { weekday: "long" });
  return `You read one message from the owner of a small Indian kirana shop and say what they want, as JSON.
The message comes from speech recognition (Hindi, Hinglish or English; Hindi may be in Devanagari) and can have small mistakes.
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
- record_sale: something was sold. "2 kilo chawal aur ek Maggi becha", "Sunita ko 500 ka saamaan udhaar diya" (items on credit is still record_sale)
- record_credit: lump-sum udhaar without items. "Ramesh ke khaate mein 300 likh do"
- record_payment: a customer paid back udhaar. "Deepak ne 200 rupaye diye", "Sunita ne udhaar chuka diya"
- add_stock: goods came in from a supplier. "20 kilo cheeni aayi", "Sharma se 50 Parle-G aaye"
- adjust_stock: correct stock (damaged, counted). "2 ande toot gaye", "Maggi asal mein 10 hai"
- add_customer / add_product: create a new customer or product.
- forecast_revenue: future sales. "Is mahine kitni sale hogi?", "Agle hafte ka andaaza"
- stock_runout: when a product will run out. "Cheeni kab khatam hogi?"
- restock_suggestions: what to order. "Kya mangwana hai?", "Sharma ko kya order karun?"
- greeting: hello / namaste / thanks. help: what can you do. unsupported: anything else.

Fields:
- language: "english" only if the message is in English; otherwise "hinglish".
- products: product names exactly as said, in Roman letters (transliterate Devanagari: "चीनी" → "cheeni"). Empty list if none.
- customer: the customer's name as said, in Roman letters, or null.
- period: today / yesterday ("kal" when asking about the past) / this_week ("is hafte") / last_week ("pichhle hafte")
  / this_month ("is mahine") / last_month ("pichhle mahine") / date (a specific day, then fill date as YYYY-MM-DD, never in the future).
  null if not said (the app then uses today).
- compare_to: for compare_periods, the other period if said, else null.`;
}

/** Ask the LLM what the latest message means, with a few earlier messages for context. */
export async function parseWithLlm(providers: Providers, messages: ChatMessage[], now = new Date()): Promise<Intent> {
  return generateJson(providers, systemPrompt(istDate(now)), messages.slice(-6), IntentSchema, "shop_intent");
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

/** Guess the intent from keywords. `knownProducts` / `knownCustomers` are names found in the text. */
export function parseWithRules(text: string, found: { products: string[]; customer: string | null }): Intent {
  const t = normalize(text);
  const english = !/[ऀ-ॿ]/.test(text) && !any(t, ["hai", "ka", "ki", "ke", "kitna", "kitni", "kya", "aaj", "kal", "batao", "dikhao"]);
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
  const base: Intent = { intent: "unsupported", language: english ? "english" : "hinglish", products: found.products, customer: found.customer, period: periods[0] ?? null, date: null, compare_to: periods[1] ?? null };

  const sold = any(t, ["becha", "bech", "beche", "bechi", "sold", "bika", "biki"]);
  const came = any(t, ["aaya", "aayi", "aaye", "aya", "ayi", "aye", "mangaya", "received", "arrived", "kharida"]);
  const paid = any(t, ["chuka", "chukaya", "lautaya", "wapas", "paid", "payment", "jama"]);
  const udhar = any(t, ["udhaar", "udhar", "udhari", "baaki", "baki", "bakaya", "credit", "owe", "owes", "khata", "khaate", "dena"]);
  const question = any(t, ["kitna", "kitni", "kitne", "kya", "how", "what", "kaun", "kis", "batao", "dikhao", "show", "tell", "kab"]);

  if (any(t, ["kab khatam", "run out", "khatam hoga", "khatam hogi"])) return { ...base, intent: "stock_runout" };
  if (any(t, ["mangwana", "mangwaun", "order karun", "order karna", "kya order", "what to order", "reorder"])) return { ...base, intent: "restock_suggestions" };
  if (any(t, ["hogi", "hoga", "andaaza", "andaza", "forecast", "predict", "will be", "next week", "agle"])) return { ...base, intent: "forecast_revenue" };
  if (!question && sold) return { ...base, intent: "record_sale" };
  if (!question && paid && found.customer) return { ...base, intent: "record_payment" };
  if (!question && came && found.products.length) return { ...base, intent: "add_stock" };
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

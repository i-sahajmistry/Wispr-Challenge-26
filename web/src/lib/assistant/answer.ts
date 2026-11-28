import "server-only";
import { formatDate, formatShortDate } from "@/lib/format";
import { formatINR } from "@/lib/money";
import {
  getCustomerLedger,
  getCustomers,
  getInventory,
  getLowStock,
  getPeriodSummary,
  getTodayOverview,
  getUdharSummary,
  type InventoryItem,
} from "@/lib/queries";
import { addDays, istDate, istDayStart } from "@/lib/time";
import type { Intent, Period } from "./intent";
import { resolve, type Catalog, type CatalogEntry } from "./resolve";

// Turns an intent into an answer from the shop's records. Replies are built from templates, so every
// number is exactly what the database says, and only one LLM call (understanding) is needed per question.

export type Card = {
  title: string;
  rows: { label: string; value: string; tone?: "green" | "amber" | "red" }[];
  link?: { label: string; href: string };
};
/**
 * A quick-reply button: `label` is shown, `say` is sent as the next message. `fill` puts `say` in
 * the text box to finish instead ("Rahul ne " + an amount). `customerId` picks one of several
 * customers with the same name, which the words alone can't.
 */
export type Option = { label: string; say: string; fill?: boolean; customerId?: string };
export type AssistantReply = { reply: string; card?: Card; options?: Option[] };

export type Lang = Intent["language"];
export const pick = (lang: Lang, hi: string, en: string) => (lang === "english" ? en : hi);

/** Whole rupees read better aloud: ₹4,349 rather than ₹4,348.50. */
export const rs = (paise: number) => formatINR(Math.round(paise / 100) * 100);

export const count = (n: number) => n.toLocaleString("en-IN");
/** Names read aloud without pack details in brackets: "Cheeni (loose)" → "Cheeni". */
export const spoken = (name: string) => name.replace(/\s*\(.*?\)/g, "").trim();

const UNIT_HI: Record<string, string> = { kg: "kilo", litre: "litre", packet: "packet", piece: "piece", bottle: "bottle", dozen: "darjan" };
const UNIT_EN: Record<string, [string, string]> = {
  kg: ["kg", "kg"], litre: ["litre", "litres"], packet: ["packet", "packets"], piece: ["piece", "pieces"], bottle: ["bottle", "bottles"], dozen: ["dozen", "dozen"],
};
export function qty(lang: Lang, q: number, unit: string) {
  const n = Math.round(q * 1000) / 1000;
  const shown = n.toLocaleString("en-IN", { maximumFractionDigits: 3 });
  if (lang === "english") {
    const [one, many] = UNIT_EN[unit] ?? [unit, unit];
    return `${shown} ${n === 1 ? one : many}`;
  }
  return `${shown} ${UNIT_HI[unit] ?? unit}`;
}

// --- Periods ------------------------------------------------------------------------------------

type Range = { start: Date; end: Date; hi: string; en: string; current: boolean; day?: string };

const weekStart = (day: string) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
const monthStart = (day: string) => `${day.slice(0, 7)}-01`;
const prevMonthStart = (day: string) => {
  const [y, m] = day.split("-").map(Number);
  return m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, "0")}-01`;
};
const at = (day: string) => new Date(`${day}T12:00:00+05:30`);

function periodRange(period: Period | null, date: string | null, now: Date): Range {
  const today = istDate(now);
  const nowEnd = now;
  switch (period ?? "today") {
    case "yesterday": {
      const d = addDays(today, -1);
      return { start: istDayStart(d), end: istDayStart(today), hi: "Kal", en: "Yesterday", current: false, day: d };
    }
    case "this_week":
      return { start: istDayStart(weekStart(today)), end: nowEnd, hi: "Is hafte ab tak", en: "This week so far", current: true };
    case "last_week": {
      const ws = weekStart(today);
      return { start: istDayStart(addDays(ws, -7)), end: istDayStart(ws), hi: "Pichhle hafte", en: "Last week", current: false };
    }
    case "this_month":
      return { start: istDayStart(monthStart(today)), end: nowEnd, hi: "Is mahine ab tak", en: "This month so far", current: true };
    case "last_month":
      return { start: istDayStart(prevMonthStart(today)), end: istDayStart(monthStart(today)), hi: "Pichhle mahine", en: "Last month", current: false };
    case "date": {
      const d = date && /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= today ? date : today;
      if (d === today) return periodRange("today", null, now);
      return { start: istDayStart(d), end: istDayStart(addDays(d, 1)), hi: `${formatShortDate(at(d))} ko`, en: `On ${formatShortDate(at(d))}`, current: false, day: d };
    }
    default:
      return { start: istDayStart(today), end: nowEnd, hi: "Aaj ab tak", en: "Today so far", current: true, day: today };
  }
}

/** The period just before, cut to the same elapsed time when the current one is still running. */
function previousRange(period: Period | null, date: string | null, now: Date): Range {
  const r = periodRange(period, date, now);
  const today = istDate(now);
  const elapsed = now.getTime() - r.start.getTime();
  switch (period ?? "today") {
    case "today": {
      const s = istDayStart(addDays(today, -1));
      return { start: s, end: new Date(s.getTime() + elapsed), hi: "kal isi samay tak", en: "by this time yesterday", current: false };
    }
    case "this_week": {
      const s = istDayStart(addDays(weekStart(today), -7));
      return { start: s, end: new Date(s.getTime() + elapsed), hi: "pichhle hafte isi din tak", en: "by the same day last week", current: false };
    }
    case "this_month": {
      const s = istDayStart(prevMonthStart(today));
      return { start: s, end: new Date(Math.min(s.getTime() + elapsed, istDayStart(monthStart(today)).getTime())), hi: "pichhle mahine isi tareekh tak", en: "by the same date last month", current: false };
    }
    case "last_week": {
      const ws = addDays(weekStart(today), -7);
      return { start: istDayStart(addDays(ws, -7)), end: istDayStart(ws), hi: "usse pichhle hafte", en: "the week before", current: false };
    }
    case "last_month": {
      const lm = prevMonthStart(today);
      return { start: istDayStart(prevMonthStart(lm)), end: istDayStart(lm), hi: "usse pichhle mahine", en: "the month before", current: false };
    }
    default: {
      const d = addDays(r.day ?? today, -1);
      return { start: istDayStart(d), end: istDayStart(addDays(d, 1)), hi: "usse pichhle din", en: "the day before", current: false };
    }
  }
}

function changeText(lang: Lang, now: number, before: number) {
  if (before <= 0) return "";
  const pct = Math.round(((now - before) / before) * 100);
  if (pct === 0) return pick(lang, "lagbhag utni hi", "about the same");
  return pick(lang, `${Math.abs(pct)}% ${pct > 0 ? "zyada" : "kam"}`, `${Math.abs(pct)}% ${pct > 0 ? "more" : "less"}`);
}

// --- Handlers -----------------------------------------------------------------------------------

async function salesSummary(intent: Intent, now: Date): Promise<AssistantReply> {
  const lang = intent.language;
  const r = periodRange(intent.period, intent.date, now);
  const s = await getPeriodSummary(r.start, r.end);
  const link = r.day ? { label: pick(lang, "Report kholiye", "Open report"), href: `/sales?day=${r.day}` } : { label: pick(lang, "Report kholiye", "Open report"), href: "/sales" };
  if (s.bills === 0) {
    return { reply: pick(lang, `${r.hi} koi sale nahi hui.`, `${r.en}: no sales yet.`), card: { title: pick(lang, "Sale", "Sales"), rows: [{ label: pick(lang, "Sale", "Sales"), value: rs(0) }], link } };
  }
  let compare = "";
  if ((intent.period ?? "today") === "today") {
    const p = previousRange("today", null, now);
    const prev = await getPeriodSummary(p.start, p.end);
    if (prev.salesPaise > 0) compare = pick(lang, ` Kal isi samay tak ${rs(prev.salesPaise)} thi, yaani ${changeText(lang, s.salesPaise, prev.salesPaise)}.`, ` By this time yesterday it was ${rs(prev.salesPaise)}, so ${changeText(lang, s.salesPaise, prev.salesPaise)}.`);
  }
  const reply = pick(
    lang,
    `${r.hi} ${rs(s.salesPaise)} ki sale hui, ${count(s.bills)} bill. Cash ${rs(s.cashPaise)}, UPI ${rs(s.upiPaise)} aur udhaar ${rs(s.udharGivenPaise)}. Andaazan munafa ${rs(s.grossProfitPaise)}.${compare}`,
    `${r.en}: ${rs(s.salesPaise)} in sales from ${count(s.bills)} bills. Cash ${rs(s.cashPaise)}, UPI ${rs(s.upiPaise)} and udhaar ${rs(s.udharGivenPaise)}. Estimated profit ${rs(s.grossProfitPaise)}.${compare}`,
  );
  return {
    reply,
    card: {
      title: pick(lang, `${r.hi.replace(" ab tak", "")} ki sale`, `${r.en.replace(" so far", "")}: sales`),
      rows: [
        { label: pick(lang, "Kul sale", "Total sales"), value: rs(s.salesPaise) },
        { label: pick(lang, "Bill", "Bills"), value: count(s.bills) },
        { label: "Cash", value: rs(s.cashPaise) },
        { label: "UPI", value: rs(s.upiPaise) },
        { label: pick(lang, "Udhaar diya", "Udhaar given"), value: rs(s.udharGivenPaise), tone: "amber" },
        { label: pick(lang, "Andaazan munafa", "Est. profit"), value: rs(s.grossProfitPaise), tone: "green" },
      ],
      link,
    },
  };
}

const NATURAL_PREVIOUS: Partial<Record<Period, Period>> = { today: "yesterday", this_week: "last_week", this_month: "last_month" };

async function comparePeriods(intent: Intent, now: Date): Promise<AssistantReply> {
  const lang = intent.language;
  const period = intent.period && intent.period !== "today" ? intent.period : "this_week";
  const a = periodRange(period, intent.date, now);
  // "This week vs last week" compares with last week up to the same day, unless another period is named.
  const explicit = intent.compare_to && intent.compare_to !== period && intent.compare_to !== NATURAL_PREVIOUS[period] ? intent.compare_to : null;
  const b = explicit ? periodRange(explicit, null, now) : previousRange(period, intent.date, now);
  const [sa, sb] = await Promise.all([getPeriodSummary(a.start, a.end), getPeriodSummary(b.start, b.end)]);
  const bLabel = explicit ? (lang === "english" ? b.en.toLowerCase() : b.hi.toLowerCase()) : lang === "english" ? b.en : b.hi;
  const diff = changeText(lang, sa.salesPaise, sb.salesPaise);
  const reply = pick(
    lang,
    `${a.hi} ${rs(sa.salesPaise)} ki sale hui, aur ${bLabel} ${rs(sb.salesPaise)}${diff ? `, yaani ${diff}` : ""}.`,
    `${a.en}: ${rs(sa.salesPaise)} in sales, compared with ${rs(sb.salesPaise)} ${bLabel}${diff ? ` (${diff})` : ""}.`,
  );
  return {
    reply,
    card: {
      title: pick(lang, "Tulna", "Comparison"),
      rows: [
        { label: lang === "english" ? a.en : a.hi, value: rs(sa.salesPaise) },
        { label: lang === "english" ? b.en : b.hi, value: rs(sb.salesPaise) },
        ...(diff ? [{ label: pick(lang, "Badlaav", "Change"), value: diff, tone: sa.salesPaise >= sb.salesPaise ? ("green" as const) : ("amber" as const) }] : []),
      ],
      link: { label: pick(lang, "Report kholiye", "Open report"), href: "/sales" },
    },
  };
}

function stockLine(lang: Lang, item: InventoryItem) {
  const p = { ...item, name: spoken(item.name) };
  const left = qty(lang, p.quantity, p.unit);
  if (p.quantity <= 0) return pick(lang, `${p.name} khatam ho gaya hai.`, `${p.name} is out of stock.`);
  if (p.quantity < p.minStock)
    return pick(lang, `${p.name}: sirf ${left} bacha hai. Yeh kam hai, aap aam taur par kam se kam ${qty(lang, p.minStock, p.unit)} rakhte hain.`, `${p.name}: only ${left} left. That's low; you usually keep at least ${qty(lang, p.minStock, p.unit)}.`);
  return pick(lang, `${p.name}: ${left} bacha hai.`, `${p.name}: ${left} in stock.`);
}

async function checkStock(intent: Intent, catalog: Catalog): Promise<AssistantReply> {
  const lang = intent.language;
  if (!intent.products.length) return lowStock(intent);
  const inventory = await getInventory();
  const byId = new Map(inventory.map((p) => [p.id, p]));
  const lines: string[] = [];
  const shown: InventoryItem[] = [];
  const options: Option[] = [];
  for (const spoken of intent.products.slice(0, 5)) {
    const m = resolve(spoken, catalog.products);
    if (m.status === "found") shown.push(byId.get(m.entry.id)!);
    else if (m.status === "ambiguous") shown.push(...m.options.map((o) => byId.get(o.id)!)); // reads: just show all the matches
    else {
      lines.push(notFound(lang, spoken, "product", m.suggestions));
      options.push(...m.suggestions.map((s) => ({ label: s.name, say: pick(lang, `${s.name} kitna bacha hai?`, `How much ${s.name} is left?`) })));
    }
  }
  const unique = Array.from(new Map(shown.filter(Boolean).map((p) => [p.id, p])).values());
  lines.unshift(...unique.map((p) => stockLine(lang, p)));
  return {
    reply: lines.join(" "),
    card: unique.length
      ? {
          title: pick(lang, "Stock", "Stock"),
          rows: unique.map((p) => ({ label: p.name, value: qty(lang, p.quantity, p.unit), tone: p.quantity <= p.minStock / 3 ? "red" : p.quantity < p.minStock ? "amber" : "green" })),
          link: { label: pick(lang, "Stock kholiye", "Open stock"), href: "/inventory" },
        }
      : undefined,
    options: options.length ? options : undefined,
  };
}

async function lowStock(intent: Intent): Promise<AssistantReply> {
  const lang = intent.language;
  const low = await getLowStock(20);
  if (!low.length) return { reply: pick(lang, "Sab kuch stock mein hai. Abhi kuch kam nahi hai.", "Everything is well stocked. Nothing is low right now.") };
  const top = low.slice(0, 5).map((p) => `${spoken(p.name)} (${qty(lang, p.quantity, p.unit)})`);
  const extra = low.length - top.length;
  const list = (and: string) => (top.length > 1 ? `${top.slice(0, -1).join(", ")} ${and} ${top[top.length - 1]}` : top[0]);
  const more = extra > 0 ? pick(lang, ` Iske alaava ${extra} aur ${extra === 1 ? "cheez" : "cheezein"}.`, ` Plus ${extra} more.`) : "";
  return {
    reply: pick(
      lang,
      `${low.length} ${low.length === 1 ? "cheez kam hai" : "cheezein kam hain"}: ${list("aur")}.${more} Inhe jaldi mangwa lijiye.`,
      `${low.length} ${low.length === 1 ? "item is" : "items are"} low: ${list("and")}.${more} Order them soon.`,
    ),
    card: {
      title: pick(lang, "Kam stock", "Low stock"),
      rows: low.slice(0, 8).map((p) => ({ label: p.name, value: qty(lang, p.quantity, p.unit), tone: p.quantity <= p.minStock / 3 ? "red" : "amber" })),
      link: { label: pick(lang, "Sab dekhiye", "See all"), href: "/inventory?filter=low" },
    },
  };
}

function notFound(lang: Lang, spoken: string, kind: "product" | "customer", suggestions: CatalogEntry[]) {
  const guess = suggestions[0]?.name;
  if (kind === "customer")
    return pick(lang, `"${spoken}" naam ka koi customer nahi mila.${guess ? ` Kya aapka matlab ${guess} tha?` : ""}`, `I couldn't find a customer called "${spoken}".${guess ? ` Did you mean ${guess}?` : ""}`);
  return pick(lang, `"${spoken}" naam ka koi saamaan nahi mila.${guess ? ` Kya aapka matlab ${guess} tha?` : ""}`, `I couldn't find "${spoken}" in your stock.${guess ? ` Did you mean ${guess}?` : ""}`);
}

async function checkBalance(intent: Intent, catalog: Catalog): Promise<AssistantReply> {
  const lang = intent.language;
  if (!intent.customer) return pendingUdhar(intent);
  const m = resolve(intent.customer, catalog.customers);
  const ask = (name: string) => pick(lang, `${name} ka kitna udhaar hai?`, `How much does ${name} owe?`);
  if (m.status === "ambiguous") {
    const names = m.options.map((o) => o.name);
    return {
      reply: pick(lang, `${names.length} ${intent.customer} hain: ${names.join(" aur ")}. Kaun se?`, `There are ${names.length} customers called ${intent.customer}: ${names.join(" and ")}. Which one?`),
      options: m.options.map((o) => ({ label: o.name, say: ask(o.name) })),
    };
  }
  if (m.status === "none") return { reply: notFound(lang, intent.customer, "customer", m.suggestions), options: m.suggestions.map((s) => ({ label: s.name, say: ask(s.name) })) };

  const data = await getCustomerLedger(m.entry.id);
  if (!data) return { reply: notFound(lang, intent.customer, "customer", []) };
  const { customer, balancePaise, ledger } = data;
  const lastPaid = [...ledger].reverse().find((l) => l.creditPaise > 0);
  const lastPaidText = lastPaid
    ? pick(lang, ` Aakhri payment ${formatShortDate(lastPaid.at)} ko ${rs(lastPaid.creditPaise)} ki thi.`, ` Last payment was ${rs(lastPaid.creditPaise)} on ${formatShortDate(lastPaid.at)}.`)
    : "";
  const reply =
    balancePaise > 0
      ? pick(lang, `${customer.name} ka ${rs(balancePaise)} udhaar baaki hai.${lastPaidText}`, `${customer.name} owes ${rs(balancePaise)}.${lastPaidText}`)
      : balancePaise < 0
        ? pick(lang, `${customer.name} ka koi udhaar nahi hai, balki ${rs(-balancePaise)} advance jama hai.`, `${customer.name} owes nothing and has ${rs(-balancePaise)} paid in advance.`)
        : pick(lang, `${customer.name} ka koi udhaar baaki nahi hai.`, `${customer.name} has no udhaar pending.`);
  return {
    reply,
    card: {
      title: customer.name,
      rows: [
        { label: pick(lang, "Udhaar baaki", "Udhaar due"), value: rs(Math.max(balancePaise, 0)), tone: balancePaise > 0 ? "amber" : "green" },
        ...(lastPaid ? [{ label: pick(lang, "Aakhri payment", "Last payment"), value: `${rs(lastPaid.creditPaise)}, ${formatDate(lastPaid.at)}` }] : []),
      ],
      link: { label: pick(lang, "Khata kholiye", "Open khata"), href: `/customers/${customer.id}` },
    },
  };
}

async function pendingUdhar(intent: Intent): Promise<AssistantReply> {
  const lang = intent.language;
  const customers = (await getCustomers()).filter((c) => c.balancePaise > 0);
  if (!customers.length) return { reply: pick(lang, "Kisi ka udhaar baaki nahi hai.", "Nobody owes you anything right now.") };
  const total = customers.reduce((s, c) => s + c.balancePaise, 0);
  const top = customers.slice(0, 3).map((c) => `${c.name} ${rs(c.balancePaise)}`);
  const overdue = (c: (typeof customers)[number]) => Date.now() - (c.lastPayment ? Date.parse(c.lastPayment) : 0) > 30 * 86_400_000;
  return {
    reply: pick(lang, `Kul ${rs(total)} udhaar baaki hai, ${customers.length} logon se. Sabse zyada: ${top.join(", ")}.`, `${rs(total)} of udhaar is pending from ${customers.length} customers. The biggest: ${top.join(", ")}.`),
    card: {
      title: pick(lang, "Baaki udhaar", "Pending udhaar"),
      rows: customers.slice(0, 6).map((c) => ({ label: c.name, value: rs(c.balancePaise), tone: overdue(c) ? "red" : "amber" })),
      link: { label: pick(lang, "Sab dekhiye", "See all"), href: "/customers" },
    },
  };
}

async function businessSummary(intent: Intent, now: Date): Promise<AssistantReply> {
  const lang = intent.language;
  const r = periodRange("this_month", null, now);
  const [today, month, udhar, low] = await Promise.all([getTodayOverview(now), getPeriodSummary(r.start, r.end), getUdharSummary(), getLowStock(100)]);
  return {
    reply: pick(
      lang,
      `Aaj ab tak ${rs(today.salesPaise)} ki sale hui, ${count(today.bills)} bill. Is mahine ab tak ${rs(month.salesPaise)}. ${rs(udhar.totalPaise)} udhaar baaki hai ${udhar.customers} logon se, aur ${low.length} cheezein kam hain.`,
      `Today so far: ${rs(today.salesPaise)} from ${count(today.bills)} bills. This month so far: ${rs(month.salesPaise)}. ${rs(udhar.totalPaise)} of udhaar is pending from ${udhar.customers} customers, and ${low.length} items are low.`,
    ),
    card: {
      title: pick(lang, "Dukaan ka haal", "Shop at a glance"),
      rows: [
        { label: pick(lang, "Aaj ki sale", "Today's sales"), value: rs(today.salesPaise) },
        { label: pick(lang, "Is mahine", "This month"), value: rs(month.salesPaise) },
        { label: pick(lang, "Baaki udhaar", "Udhaar pending"), value: rs(udhar.totalPaise), tone: "amber" },
        { label: pick(lang, "Kam stock", "Low stock"), value: String(low.length), tone: low.length ? "red" : "green" },
      ],
      link: { label: pick(lang, "Home kholiye", "Open Home"), href: "/" },
    },
  };
}

export const EXAMPLES: Option[] = [
  { label: "Aaj kitni sale hui?", say: "Aaj kitni sale hui?" },
  { label: "Kya khatam hone wala hai?", say: "Kya khatam hone wala hai?" },
  { label: "Kis kis ka udhaar baaki hai?", say: "Kis kis ka udhaar baaki hai?" },
];

const WRITE_LABEL: Record<string, [string, string]> = {
  record_sale: ["sale record karna", "recording a sale"],
  record_credit: ["udhaar likhna", "writing udhaar"],
  record_payment: ["payment record karna", "recording a payment"],
  add_stock: ["naya stock jodna", "adding new stock"],
  adjust_stock: ["stock theek karna", "correcting stock"],
  add_customer: ["naya customer jodna", "adding a customer"],
  add_product: ["naya saamaan jodna", "adding a product"],
};

/** The assistant's answer to one parsed message. */
export async function answer(intent: Intent, catalog: Catalog, now = new Date()): Promise<AssistantReply> {
  const lang = intent.language;
  switch (intent.intent) {
    case "sales_summary":
      return salesSummary(intent, now);
    case "compare_periods":
      return comparePeriods(intent, now);
    case "check_stock":
      return checkStock(intent, catalog);
    case "low_stock":
      return lowStock(intent);
    case "check_balance":
      return checkBalance(intent, catalog);
    case "pending_udhar":
      return pendingUdhar(intent);
    case "business_summary":
      return businessSummary(intent, now);
    case "record_sale":
    case "record_credit":
    case "record_payment":
    case "add_stock":
    case "adjust_stock":
    case "add_customer":
    case "add_product": {
      const [hi, en] = WRITE_LABEL[intent.intent];
      return {
        reply: pick(lang, `Bolkar ${hi} agla feature hai, jo jaldi aa raha hai. Abhi main sale, stock aur udhaar ke sawaalon ka jawab de sakta hoon.`, `Voice entry for ${en} is coming next. For now I can answer questions about sales, stock and udhaar.`),
        options: EXAMPLES,
      };
    }
    case "forecast_revenue":
    case "stock_runout":
    case "restock_suggestions":
      return {
        reply: pick(lang, "Andaaze (aage ki sale aur kya mangwana hai) jaldi aa rahe hain. Tab tak main kam stock wali cheezein bata sakta hoon.", "Predictions (future sales and what to order) are coming soon. Meanwhile I can tell you what is running low."),
        options: [{ label: pick(lang, "Kam stock dikhao", "Show low stock"), say: pick(lang, "Kya khatam hone wala hai?", "What is running low?") }],
      };
    case "greeting":
      return { reply: pick(lang, "Namaste! Boliye, dukaan ka kya hisaab dekhna hai?", "Namaste! What would you like to know about the shop?"), options: EXAMPLES };
    case "help":
      return {
        reply: pick(lang, "Main aapki dukaan ki sale, stock aur udhaar ke baare mein bata sakta hoon, aur entry likh, badal ya hata sakta hoon. Jaise: aaj kitni sale hui, Maggi ka rate 15 kar do, ya pichli entry cancel karo.", "I can tell you about your sales, stock and udhaar, and write, change or take back entries. For example: today's sales, make Maggi's price 15, or cancel the last entry."),
        options: EXAMPLES,
      };
    default:
      return {
        reply: pick(lang, "Maaf kijiye, yeh main samajh nahi paaya. Aap sale, stock ya udhaar ke baare mein pooch sakte hain.", "Sorry, I didn't understand that. You can ask about sales, stock or udhaar."),
        options: EXAMPLES,
      };
  }
}

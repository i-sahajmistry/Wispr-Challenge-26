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
import { inr } from "@/lib/engine/fmt";
import { attempt, getBriefing, getCollections, getForecast, getPlan, runWhatIf, type Scenario } from "@/lib/engine/advice";
import { getSupplierOptions } from "@/lib/engine/advice";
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
/** `fallback: "engine"` means the decision engine could not answer (too little history), so the caller may answer from the shop data instead. */
export type AssistantReply = { reply: string; card?: Card; options?: Option[]; fallback?: "engine" };

export type Lang = Intent["language"];
export const pick = (lang: Lang, hi: string, en: string) => (lang === "english" ? en : hi);

/** Whole rupees read better aloud: ₹4,349 rather than ₹4,348.50. */
export const rs = (paise: number) => formatINR(Math.round(paise / 100) * 100);

export const count = (n: number) => n.toLocaleString("en-IN");
/** Names read aloud without pack details in brackets: "Cheeni (loose)" → "Cheeni". */
export const spoken = (name: string) => name.replace(/\s*\(.*?\)/g, "").trim();

const UNIT_HI: Record<string, string> = { kg: "किलो", litre: "लीटर", packet: "पैकेट", piece: "नग", bottle: "बोतल", dozen: "दर्जन" };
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
      return { start: istDayStart(d), end: istDayStart(today), hi: "कल", en: "Yesterday", current: false, day: d };
    }
    case "this_week":
      return { start: istDayStart(weekStart(today)), end: nowEnd, hi: "इस हफ़्ते अब तक", en: "This week so far", current: true };
    case "last_week": {
      const ws = weekStart(today);
      return { start: istDayStart(addDays(ws, -7)), end: istDayStart(ws), hi: "पिछले हफ़्ते", en: "Last week", current: false };
    }
    case "this_month":
      return { start: istDayStart(monthStart(today)), end: nowEnd, hi: "इस महीने अब तक", en: "This month so far", current: true };
    case "last_month":
      return { start: istDayStart(prevMonthStart(today)), end: istDayStart(monthStart(today)), hi: "पिछले महीने", en: "Last month", current: false };
    case "date": {
      const d = date && /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= today ? date : today;
      if (d === today) return periodRange("today", null, now);
      return { start: istDayStart(d), end: istDayStart(addDays(d, 1)), hi: `${formatShortDate(at(d))} को`, en: `On ${formatShortDate(at(d))}`, current: false, day: d };
    }
    default:
      return { start: istDayStart(today), end: nowEnd, hi: "आज अब तक", en: "Today so far", current: true, day: today };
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
      return { start: s, end: new Date(s.getTime() + elapsed), hi: "कल इसी समय तक", en: "by this time yesterday", current: false };
    }
    case "this_week": {
      const s = istDayStart(addDays(weekStart(today), -7));
      return { start: s, end: new Date(s.getTime() + elapsed), hi: "पिछले हफ़्ते इसी दिन तक", en: "by the same day last week", current: false };
    }
    case "this_month": {
      const s = istDayStart(prevMonthStart(today));
      return { start: s, end: new Date(Math.min(s.getTime() + elapsed, istDayStart(monthStart(today)).getTime())), hi: "पिछले महीने इसी तारीख़ तक", en: "by the same date last month", current: false };
    }
    case "last_week": {
      const ws = addDays(weekStart(today), -7);
      return { start: istDayStart(addDays(ws, -7)), end: istDayStart(ws), hi: "उससे पिछले हफ़्ते", en: "the week before", current: false };
    }
    case "last_month": {
      const lm = prevMonthStart(today);
      return { start: istDayStart(prevMonthStart(lm)), end: istDayStart(lm), hi: "उससे पिछले महीने", en: "the month before", current: false };
    }
    default: {
      const d = addDays(r.day ?? today, -1);
      return { start: istDayStart(d), end: istDayStart(addDays(d, 1)), hi: "उससे पिछले दिन", en: "the day before", current: false };
    }
  }
}

function changeText(lang: Lang, now: number, before: number) {
  if (before <= 0) return "";
  const pct = Math.round(((now - before) / before) * 100);
  if (pct === 0) return pick(lang, "लगभग उतनी ही", "about the same");
  return pick(lang, `${Math.abs(pct)}% ${pct > 0 ? "ज़्यादा" : "कम"}`, `${Math.abs(pct)}% ${pct > 0 ? "more" : "less"}`);
}

// --- Handlers -----------------------------------------------------------------------------------

async function salesSummary(intent: Intent, now: Date): Promise<AssistantReply> {
  const lang = intent.language;
  const r = periodRange(intent.period, intent.date, now);
  const s = await getPeriodSummary(r.start, r.end);
  const link = r.day ? { label: pick(lang, "रिपोर्ट खोलिए", "Open report"), href: `/sales?day=${r.day}` } : { label: pick(lang, "रिपोर्ट खोलिए", "Open report"), href: "/sales" };
  if (s.bills === 0) {
    return { reply: pick(lang, `${r.hi} कोई बिक्री नहीं हुई।`, `${r.en}: no sales yet.`), card: { title: pick(lang, "बिक्री", "Sales"), rows: [{ label: pick(lang, "बिक्री", "Sales"), value: rs(0) }], link } };
  }
  let compare = "";
  if ((intent.period ?? "today") === "today") {
    const p = previousRange("today", null, now);
    const prev = await getPeriodSummary(p.start, p.end);
    if (prev.salesPaise > 0) compare = pick(lang, ` कल इसी समय तक ${rs(prev.salesPaise)} थी, यानी ${changeText(lang, s.salesPaise, prev.salesPaise)}।`, ` By this time yesterday it was ${rs(prev.salesPaise)}, so ${changeText(lang, s.salesPaise, prev.salesPaise)}.`);
  }
  const reply = pick(
    lang,
    `${r.hi} ${rs(s.salesPaise)} की बिक्री हुई, ${count(s.bills)} बिल। नकद ${rs(s.cashPaise)}, UPI ${rs(s.upiPaise)} और उधार ${rs(s.udharGivenPaise)}। अनुमानित मुनाफ़ा ${rs(s.grossProfitPaise)}।${compare}`,
    `${r.en}: ${rs(s.salesPaise)} in sales from ${count(s.bills)} bills. Cash ${rs(s.cashPaise)}, UPI ${rs(s.upiPaise)} and credit ${rs(s.udharGivenPaise)}. Estimated profit ${rs(s.grossProfitPaise)}.${compare}`,
  );
  return {
    reply,
    card: {
      title: pick(lang, `${r.hi.replace(" अब तक", "")} की बिक्री`, `${r.en.replace(" so far", "")}: sales`),
      rows: [
        { label: pick(lang, "कुल बिक्री", "Total sales"), value: rs(s.salesPaise) },
        { label: pick(lang, "बिल", "Bills"), value: count(s.bills) },
        { label: pick(lang, "नकद", "Cash"), value: rs(s.cashPaise) },
        { label: "UPI", value: rs(s.upiPaise) },
        { label: pick(lang, "उधार दिया", "Credit given"), value: rs(s.udharGivenPaise), tone: "amber" },
        { label: pick(lang, "अनुमानित मुनाफ़ा", "Est. profit"), value: rs(s.grossProfitPaise), tone: "green" },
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
    `${a.hi} ${rs(sa.salesPaise)} की बिक्री हुई, और ${bLabel} ${rs(sb.salesPaise)}${diff ? `, यानी ${diff}` : ""}।`,
    `${a.en}: ${rs(sa.salesPaise)} in sales, compared with ${rs(sb.salesPaise)} ${bLabel}${diff ? ` (${diff})` : ""}.`,
  );
  return {
    reply,
    card: {
      title: pick(lang, "तुलना", "Comparison"),
      rows: [
        { label: lang === "english" ? a.en : a.hi, value: rs(sa.salesPaise) },
        { label: lang === "english" ? b.en : b.hi, value: rs(sb.salesPaise) },
        ...(diff ? [{ label: pick(lang, "बदलाव", "Change"), value: diff, tone: sa.salesPaise >= sb.salesPaise ? ("green" as const) : ("amber" as const) }] : []),
      ],
      link: { label: pick(lang, "रिपोर्ट खोलिए", "Open report"), href: "/sales" },
    },
  };
}

function stockLine(lang: Lang, item: InventoryItem) {
  const p = { ...item, name: spoken(item.name) };
  const left = qty(lang, p.quantity, p.unit);
  if (p.quantity <= 0) return pick(lang, `${p.name} ख़त्म हो गया है।`, `${p.name} is out of stock.`);
  if (p.quantity < p.minStock)
    return pick(lang, `${p.name}: सिर्फ़ ${left} बचा है। यह कम है, आप आम तौर पर कम से कम ${qty(lang, p.minStock, p.unit)} रखते हैं।`, `${p.name}: only ${left} left. That's low; you usually keep at least ${qty(lang, p.minStock, p.unit)}.`);
  return pick(lang, `${p.name}: ${left} बचा है।`, `${p.name}: ${left} in stock.`);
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
      options.push(...m.suggestions.map((s) => ({ label: s.name, say: pick(lang, `${s.name} कितना बचा है?`, `How much ${s.name} is left?`) })));
    }
  }
  const unique = Array.from(new Map(shown.filter(Boolean).map((p) => [p.id, p])).values());
  lines.unshift(...unique.map((p) => stockLine(lang, p)));
  return {
    reply: lines.join(" "),
    card: unique.length
      ? {
          title: pick(lang, "स्टॉक", "Stock"),
          rows: unique.map((p) => ({ label: p.name, value: qty(lang, p.quantity, p.unit), tone: p.quantity <= p.minStock / 3 ? "red" : p.quantity < p.minStock ? "amber" : "green" })),
          link: { label: pick(lang, "स्टॉक खोलिए", "Open stock"), href: "/inventory" },
        }
      : undefined,
    options: options.length ? options : undefined,
  };
}

async function lowStock(intent: Intent): Promise<AssistantReply> {
  const lang = intent.language;
  const low = await getLowStock(20);
  if (!low.length) return { reply: pick(lang, "सब कुछ स्टॉक में है। अभी कुछ भी कम नहीं है।", "Everything is well stocked. Nothing is low right now.") };
  const top = low.slice(0, 5).map((p) => `${spoken(p.name)} (${qty(lang, p.quantity, p.unit)})`);
  const extra = low.length - top.length;
  const list = (and: string) => (top.length > 1 ? `${top.slice(0, -1).join(", ")} ${and} ${top[top.length - 1]}` : top[0]);
  const more = extra > 0 ? pick(lang, ` इसके अलावा ${extra} और ${extra === 1 ? "चीज़" : "चीज़ें"}।`, ` Plus ${extra} more.`) : "";
  return {
    reply: pick(
      lang,
      `${low.length} ${low.length === 1 ? "चीज़ कम है" : "चीज़ें कम हैं"}: ${list("और")}।${more} इन्हें जल्दी मँगवा लीजिए।`,
      `${low.length} ${low.length === 1 ? "item is" : "items are"} low: ${list("and")}.${more} Order them soon.`,
    ),
    card: {
      title: pick(lang, "कम स्टॉक", "Low stock"),
      rows: low.slice(0, 8).map((p) => ({ label: p.name, value: qty(lang, p.quantity, p.unit), tone: p.quantity <= p.minStock / 3 ? "red" : "amber" })),
      link: { label: pick(lang, "सब देखिए", "See all"), href: "/inventory?filter=low" },
    },
  };
}

function notFound(lang: Lang, spoken: string, kind: "product" | "customer", suggestions: CatalogEntry[]) {
  const guess = suggestions[0]?.name;
  if (kind === "customer")
    return pick(lang, `"${spoken}" नाम का कोई ग्राहक नहीं मिला।${guess ? ` क्या आपका मतलब ${guess} था?` : ""}`, `I couldn't find a customer called "${spoken}".${guess ? ` Did you mean ${guess}?` : ""}`);
  return pick(lang, `"${spoken}" नाम का कोई सामान नहीं मिला।${guess ? ` क्या आपका मतलब ${guess} था?` : ""}`, `I couldn't find "${spoken}" in your stock.${guess ? ` Did you mean ${guess}?` : ""}`);
}

async function checkBalance(intent: Intent, catalog: Catalog): Promise<AssistantReply> {
  const lang = intent.language;
  if (!intent.customer) return pendingUdhar(intent);
  const m = resolve(intent.customer, catalog.customers);
  const ask = (name: string) => pick(lang, `${name} का कितना उधार है?`, `How much does ${name} owe?`);
  if (m.status === "ambiguous") {
    const names = m.options.map((o) => o.name);
    return {
      reply: pick(lang, `${names.length} ${intent.customer} हैं: ${names.join(" और ")}। कौन सा?`, `There are ${names.length} customers called ${intent.customer}: ${names.join(" and ")}. Which one?`),
      options: m.options.map((o) => ({ label: o.name, say: ask(o.name) })),
    };
  }
  if (m.status === "none") return { reply: notFound(lang, intent.customer, "customer", m.suggestions), options: m.suggestions.map((s) => ({ label: s.name, say: ask(s.name) })) };

  const data = await getCustomerLedger(m.entry.id);
  if (!data) return { reply: notFound(lang, intent.customer, "customer", []) };
  const { customer, balancePaise, ledger } = data;
  const lastPaid = [...ledger].reverse().find((l) => l.creditPaise > 0);
  const lastPaidText = lastPaid
    ? pick(lang, ` आख़िरी भुगतान ${formatShortDate(lastPaid.at)} को ${rs(lastPaid.creditPaise)} का था।`, ` Last payment was ${rs(lastPaid.creditPaise)} on ${formatShortDate(lastPaid.at)}.`)
    : "";
  const reply =
    balancePaise > 0
      ? pick(lang, `${customer.name} का ${rs(balancePaise)} उधार बाकी है।${lastPaidText}`, `${customer.name} owes ${rs(balancePaise)}.${lastPaidText}`)
      : balancePaise < 0
        ? pick(lang, `${customer.name} का कोई उधार नहीं है, बल्कि ${rs(-balancePaise)} अग्रिम जमा है।`, `${customer.name} owes nothing and has ${rs(-balancePaise)} paid in advance.`)
        : pick(lang, `${customer.name} का कोई उधार बाकी नहीं है।`, `${customer.name} has no credit pending.`);
  return {
    reply,
    card: {
      title: customer.name,
      rows: [
        { label: pick(lang, "बाकी उधार", "Credit due"), value: rs(Math.max(balancePaise, 0)), tone: balancePaise > 0 ? "amber" : "green" },
        ...(lastPaid ? [{ label: pick(lang, "आख़िरी भुगतान", "Last payment"), value: `${rs(lastPaid.creditPaise)}, ${formatDate(lastPaid.at)}` }] : []),
      ],
      link: { label: pick(lang, "खाता खोलिए", "Open ledger"), href: `/customers/${customer.id}` },
    },
  };
}

async function pendingUdhar(intent: Intent): Promise<AssistantReply> {
  const lang = intent.language;
  const customers = (await getCustomers()).filter((c) => c.balancePaise > 0);
  if (!customers.length) return { reply: pick(lang, "किसी का उधार बाकी नहीं है।", "Nobody owes you anything right now.") };
  const total = customers.reduce((s, c) => s + c.balancePaise, 0);
  const top = customers.slice(0, 3).map((c) => `${c.name} ${rs(c.balancePaise)}`);
  const overdue = (c: (typeof customers)[number]) => Date.now() - (c.lastPayment ? Date.parse(c.lastPayment) : 0) > 30 * 86_400_000;
  return {
    reply: pick(lang, `कुल ${rs(total)} उधार बाकी है, ${customers.length} लोगों से। सबसे ज़्यादा: ${top.join(", ")}।`, `${rs(total)} in credit is pending from ${customers.length} customers. The biggest: ${top.join(", ")}.`),
    card: {
      title: pick(lang, "बाकी उधार", "Pending credit"),
      rows: customers.slice(0, 6).map((c) => ({ label: c.name, value: rs(c.balancePaise), tone: overdue(c) ? "red" : "amber" })),
      link: { label: pick(lang, "सब देखिए", "See all"), href: "/customers" },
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
      `आज अब तक ${rs(today.salesPaise)} की बिक्री हुई, ${count(today.bills)} बिल। इस महीने अब तक ${rs(month.salesPaise)}। ${udhar.customers} लोगों से ${rs(udhar.totalPaise)} उधार बाकी है, और ${low.length} चीज़ें कम हैं।`,
      `Today so far: ${rs(today.salesPaise)} from ${count(today.bills)} bills. This month so far: ${rs(month.salesPaise)}. ${rs(udhar.totalPaise)} in credit is pending from ${udhar.customers} customers, and ${low.length} items are low.`,
    ),
    card: {
      title: pick(lang, "दुकान का हाल", "Shop at a glance"),
      rows: [
        { label: pick(lang, "आज की बिक्री", "Today's sales"), value: rs(today.salesPaise) },
        { label: pick(lang, "इस महीने", "This month"), value: rs(month.salesPaise) },
        { label: pick(lang, "बाकी उधार", "Credit pending"), value: rs(udhar.totalPaise), tone: "amber" },
        { label: pick(lang, "कम स्टॉक", "Low stock"), value: String(low.length), tone: low.length ? "red" : "green" },
      ],
      link: { label: pick(lang, "होम खोलिए", "Open Home"), href: "/" },
    },
  };
}

// --- Decisions from the decision engine ------------------------------------------------------------
// Every rupee below comes from the engine's response, formatted by a template; the LLM never writes numbers.

const offline = (lang: Lang, error = ""): AssistantReply => ({
  // A new shop has no history to forecast from; that is not the engine being down.
  reply: /not enough sales/i.test(error)
    ? pick(lang, "पक्का अनुमान देने के लिए कम से कम 7 दिन की बिक्री चाहिए। बिल दर्ज करते रहिए। तब तक मैं आपके हिसाब से जवाब देता हूँ।", "I need at least 7 days of recorded sales before I can forecast. Keep recording bills. Meanwhile I'll answer from what is in your books.")
    : pick(lang, "अभी निर्णय इंजन बंद है, इसलिए अनुमान नहीं बता पाऊँगा। बाकी हिसाब (बिक्री, स्टॉक, उधार) पूछ सकते हैं।", "The decision engine is offline right now, so I can't give forecasts. I can still answer questions about sales, stock and customer credit."),
  options: examples(lang),
  fallback: "engine",
});

async function briefingAnswer(intent: Intent): Promise<AssistantReply> {
  const lang = intent.language, r = await attempt(getBriefing(lang === "hinglish" ? "hi" : "en"));
  if (!r.ok) return offline(lang, r.error);
  const { score, actions } = r.data, top = actions.slice(0, 3);
  return {
    reply: pick(lang, `सर्वाइवल स्कोर ${score.score}/100। आज के सबसे ज़रूरी काम: ${top.map((a) => a.title).join("; ")}।`, `Survival score ${score.score}/100. Most important today: ${top.map((a) => a.title).join("; ")}.`),
    card: { title: pick(lang, "आज क्या करना है", "Today's briefing"), rows: top.map((a) => ({ label: a.title, value: inr(a.impact), tone: a.priority === "high" ? "red" : a.priority === "medium" ? "amber" : "green" })), link: { label: pick(lang, "होम खोलिए", "Open Home"), href: "/" } },
  };
}

async function cashForecastAnswer(intent: Intent): Promise<AssistantReply> {
  const lang = intent.language, r = await attempt(getForecast());
  if (!r.ok) return offline(lang, r.error);
  const { cash: c, score } = r.data;
  const crunch = c.crunch_day;
  return {
    reply: crunch
      ? pick(lang, `हाँ, दिन ${crunch} के आसपास पैसा कम पड़ सकता है। आज ${inr(c.now)} है, 30 दिन में आम तौर पर ${inr(c.p50[29])}, बुरी हालत में ${inr(c.p10[29])}।`, `Yes, cash may run short around day ${crunch}. Today ${inr(c.now)}; in 30 days likely ${inr(c.p50[29])}, bad case ${inr(c.p10[29])}.`)
      : pick(lang, `पैसा ठीक रहेगा। आज ${inr(c.now)}, 30 दिन में आम तौर पर ${inr(c.p50[29])}, बुरी हालत में ${inr(c.p10[29])}।`, `Cash looks fine. Today ${inr(c.now)}; in 30 days likely ${inr(c.p50[29])}, bad case ${inr(c.p10[29])}.`),
    card: {
      title: pick(lang, "पैसा, अगले 30 दिन", "Cash, next 30 days"),
      rows: [
        { label: pick(lang, "आज", "Today"), value: inr(c.now) },
        { label: pick(lang, "7 दिन बाद (आम तौर पर)", "In 7 days (likely)"), value: inr(c.p50[6]) },
        { label: pick(lang, "30 दिन बाद (बुरी हालत)", "In 30 days (bad case)"), value: inr(c.p10[29]), tone: c.p10[29] < 0 ? "red" : "green" },
        { label: pick(lang, "सर्वाइवल स्कोर", "Survival score"), value: `${score.score}/100`, tone: score.score >= 70 ? "green" : score.score >= 40 ? "amber" : "red" },
      ],
      link: { label: pick(lang, "पूरा पूर्वानुमान", "Full forecast"), href: "/forecast" },
    },
  };
}

/** Whether to buy one product now: stock, days left at the current pace, and how much to order (with the cost). */
async function productBuyAnswer(intent: Intent, catalog: Catalog): Promise<AssistantReply> {
  const lang = intent.language;
  const m = resolve(intent.products[0], catalog.products);
  if (m.status !== "found") return planAnswer({ ...intent, products: [] });
  const [r, inv] = await Promise.all([attempt(getForecast()), getInventory()]);
  if (!r.ok) return offline(lang, r.error);
  const row = r.data.stock.find((x) => x.id === m.entry.id), p = inv.find((x) => x.id === m.entry.id);
  if (!row || !p) return planAnswer({ ...intent, products: [] });
  const name = spoken(p.name);
  const days = row.days_left >= 999 ? null : Math.round(row.days_left);
  const left = qty(lang, p.quantity, p.unit);
  const pace = days === null ? pick(lang, "बिक्री नहीं हो रही", "not selling lately") : days < 1 ? pick(lang, "आज ही ख़त्म हो सकता है", "may run out today") : pick(lang, `करीब ${days} दिन चलेगा`, `about ${days} days at this pace`);
  if (row.buy > 0) {
    const cost = Math.round((row.buy * p.purchasePricePaise) / 100);
    const order = qty(lang, row.buy, p.unit);
    return {
      reply: pick(lang, `${name}: ${left} बचा है, ${pace}। ${order} मँगवाइए (लगभग ${inr(cost)})${p.supplier ? `, ${p.supplier} से` : ""}।`, `${name}: ${left} left, ${pace}. Order ${order} (about ${inr(cost)})${p.supplier ? ` from ${p.supplier}` : ""}.`),
      card: { title: pick(lang, `${name}: कितना मँगवाएँ`, `${name}: how much to order`), rows: [{ label: pick(lang, "अभी स्टॉक", "On hand"), value: left }, { label: pick(lang, "चलेगा", "Lasts"), value: pace, tone: days !== null && days < 3 ? "red" : "amber" }, { label: pick(lang, "मँगवाएँ", "Order"), value: `${order} · ${inr(cost)}`, tone: "green" }], link: { label: pick(lang, "पूरी ख़रीद सूची", "Full buying plan"), href: "/plan" } },
      options: [{ label: pick(lang, `${order} आ गया`, `${order} received`), say: pick(lang, `${row.buy} ${unitHi(p.unit)} ${p.name} आया`, `${row.buy} ${p.unit} ${p.name} came`) }],
    };
  }
  return {
    reply: pick(lang, `${name}: ${left} बचा है, ${pace}। अभी मँगवाने की ज़रूरत नहीं है।`, `${name}: ${left} on hand, ${pace}. No need to order yet.`),
    card: { title: name, rows: [{ label: pick(lang, "अभी स्टॉक", "On hand"), value: left }, { label: pick(lang, "चलेगा", "Lasts"), value: pace, tone: "green" }] },
  };
}

async function planAnswer(intent: Intent): Promise<AssistantReply> {
  const lang = intent.language, r = await attempt(getPlan(intent.amount_rupees ?? undefined));
  if (!r.ok) return offline(lang, r.error);
  const p = r.data, top = p.items.slice(0, 5);
  // Cash is too tight for any purchase: say so plainly and point at the money that is owed.
  if (!top.length) {
    const c = await attempt(getCollections());
    const overdue = c.ok ? c.data.overdue : 0;
    return {
      reply: pick(
        lang,
        `अभी ${inr(p.budget)} का सामान लेना सुरक्षित नहीं है: आने वाले बिल और किराए के बाद पैसा कम पड़ सकता है। सुरक्षित ख़रीद-सीमा ${inr(p.default_budget)} है।${overdue > 0 ? ` पहले ${inr(overdue)} का रुका हुआ उधार वसूलिए।` : ""}`,
        `Not safely right now: after upcoming bills and rent, buying ${inr(p.budget)} of stock could leave you short of cash. Your safe buying budget today is ${inr(p.default_budget)}.${overdue > 0 ? ` Collect the ${inr(overdue)} of overdue udhaar first.` : ""}`,
      ),
      options: [{ label: pick(lang, "किससे पैसे लेने हैं?", "Who owes me money?"), say: pick(lang, "किससे पैसे लेने हैं?", "Who owes me money?") }],
    };
  }
  return {
    reply: pick(lang, `${inr(p.budget)} में यह लीजिए: ${top.map((i) => `${spoken(i.name)} ${Math.round(i.qty * 10) / 10} ${unitHi(i.unit)}`).join(", ")}। ख़र्च ${inr(p.spend)}, अनुमानित कमाई ${inr(p.expected_profit)}।`, `With ${inr(p.budget)}, buy: ${top.map((i) => `${spoken(i.name)} ${Math.round(i.qty * 10) / 10} ${i.unit}`).join(", ")}. Spend ${inr(p.spend)}, expected profit ${inr(p.expected_profit)}.`),
    card: {
      title: pick(lang, "क्या ख़रीदें", "What to buy"),
      rows: [...top.map((i) => ({ label: spoken(i.name), value: inr(i.cost) })), { label: pick(lang, "कुल ख़र्च", "Total spend"), value: inr(p.spend), tone: "green" as const }, { label: pick(lang, "बजट के बाद नकद", "Cash after"), value: inr(p.cash_after) }],
      link: { label: pick(lang, "पूरी सूची", "Full basket"), href: `/plan?budget=${Math.round(p.budget)}` },
    },
  };
}

async function whatIfAnswer(intent: Intent): Promise<AssistantReply> {
  const lang = intent.language, amount = intent.amount_rupees;
  if (!intent.scenario || !amount) return { reply: pick(lang, "कितने रुपये की बात है? जैसे: 'शर्मा कल 8000 माँग रहा है' या 'डिस्ट्रीब्यूटर 20000 पर 10% दे रहा है'।", "What amount is it? For example: 'Sharma wants 8000 tomorrow' or 'distributor offers 10% on 20000'."), options: examples(lang) };
  let action: Scenario, href: string;
  if (intent.scenario === "scheme") {
    const sups = await getSupplierOptions(), sup = Math.max(0, sups.findIndex((s) => intent.supplier && s.name.toLowerCase().includes(intent.supplier.toLowerCase().split(" ")[0])));
    action = { type: "scheme", sup, spend: amount, disc: (intent.percent ?? 10) / 100 }; href = `/simulate?s=scheme&sup=${sup}&spend=${amount}&disc=${intent.percent ?? 10}`;
  } else if (intent.scenario === "supplier_demand") { action = { type: "supplier_demand", amount, day: 1, delay_days: 10 }; href = `/simulate?s=shock&amount=${amount}`; }
  else { action = { type: "withdraw", amount }; href = `/simulate?s=withdraw&amount=${amount}`; }
  const r = await attempt(runWhatIf(action));
  if (!r.ok) return offline(lang, r.error);
  const w = r.data, a = w.alternative, bad = w.verdict === "no-go" || w.verdict === "at-risk";
  const head = bad ? pick(lang, intent.scenario === "supplier_demand" ? "पैसा कम पड़ सकता है।" : "ऐसा मत कीजिए।", intent.scenario === "supplier_demand" ? "Cash may run short." : "Don't do it as planned.") : pick(lang, "ठीक है, कर सकते हैं।", "That works.");
  return {
    reply: `${head} ${pick(lang, `पैसा ख़त्म होने का ख़तरा ${Math.round(w.before.p_cashout * 100)}% से ${Math.round(w.after.p_cashout * 100)}% हो जाएगा।`, `Chance of running out of cash goes from ${Math.round(w.before.p_cashout * 100)}% to ${Math.round(w.after.p_cashout * 100)}%.`)}${a && bad ? ` ${pick(lang, "बेहतर योजना", "Better plan")}: ${a.label.replace(/^Recovery plan: /, "")}.` : ""}`,
    card: {
      title: pick(lang, "सिमुलेशन (30 दिन)", "Simulation (30 days)"),
      rows: [
        { label: pick(lang, "नकद ख़त्म होने का ख़तरा", "Cash-out risk"), value: `${Math.round(w.before.p_cashout * 100)}% → ${Math.round(w.after.p_cashout * 100)}%`, tone: bad ? "red" : "green" },
        { label: pick(lang, "बुरी हालत में नकद", "Bad-case cash"), value: `${inr(w.before.p10_cash)} → ${inr(w.after.p10_cash)}` },
        ...(a ? [{ label: pick(lang, "रिकवरी योजना के साथ ख़तरा", "Risk with recovery plan"), value: `${Math.round(a.metrics.p_cashout * 100)}%`, tone: "green" as const }] : []),
      ],
      link: { label: pick(lang, "पूरा सिमुलेशन", "Full simulation"), href },
    },
  };
}

async function collectionsAnswer(intent: Intent): Promise<AssistantReply> {
  const lang = intent.language, r = await attempt(getCollections());
  if (!r.ok) return offline(lang, r.error);
  const over = r.data.customers.filter((c) => c.overdue).slice(0, 4);
  if (!over.length) return { reply: pick(lang, "अभी किसी का उधार अपनी आम समय-सीमा से ज़्यादा नहीं रुका है।", "Nobody is past their usual repayment time right now."), options: examples(lang) };
  return {
    reply: pick(lang, `${inr(r.data.overdue)} अपने समय से ज़्यादा रुका है। पहले इनसे माँगिए: ${over.map((c) => `${spoken(c.customer)} (${inr(c.amount)})`).join(", ")}।`, `${inr(r.data.overdue)} is past its usual time. Start with: ${over.map((c) => `${spoken(c.customer)} (${inr(c.amount)})`).join(", ")}.`),
    card: { title: pick(lang, "पहले यह वसूल करें", "Collect these first"), rows: over.map((c) => ({ label: `${spoken(c.customer)} · ${c.age} ${pick(lang, "दिन", "days")}`, value: inr(c.amount), tone: "amber" as const })), link: { label: pick(lang, "ग्राहकों का उधार", "Customer credit"), href: "/customers" } },
  };
}

async function withdrawalAnswer(intent: Intent): Promise<AssistantReply> {
  const lang = intent.language, r = await attempt(getBriefing(lang === "hinglish" ? "hi" : "en"));
  if (!r.ok) return offline(lang, r.error);
  const s = r.data.score;
  return {
    reply: s.safe_withdrawal > 0
      ? pick(lang, `आप ${inr(s.safe_withdrawal)} तक निकाल सकते हैं, तब भी अगले 30 दिन में पैसा ख़त्म होने का ख़तरा 5% से कम रहेगा।`, `You can safely take out up to ${inr(s.safe_withdrawal)}; the chance of running out of cash in 30 days stays under 5%.`)
      : pick(lang, "अभी दुकान से पैसा निकालना ठीक नहीं होगा: अगले 30 दिन में पैसा कम पड़ सकता है।", "Better not to take money out right now: cash could run short in the next 30 days."),
    card: { title: pick(lang, "निकालने योग्य पैसा", "Safe to withdraw"), rows: [{ label: pick(lang, "सुरक्षित रकम", "Safe amount"), value: inr(s.safe_withdrawal), tone: "green" }, { label: "Survival score", value: `${s.score}/100` }], link: { label: pick(lang, "रकम जाँचें", "Check an amount"), href: "/simulate?s=withdraw" } },
  };
}

async function runoutAnswer(intent: Intent): Promise<AssistantReply> {
  const lang = intent.language, r = await attempt(getForecast());
  if (!r.ok) return offline(lang, r.error);
  const wanted = intent.products.map((p) => p.toLowerCase().split(" ")[0]);
  const rows = (wanted.length ? r.data.stock.filter((s) => wanted.some((w) => s.name.toLowerCase().includes(w))) : r.data.stock).sort((a, b) => a.days_left - b.days_left).slice(0, 5);
  if (!rows.length) return { reply: pick(lang, "इस नाम का सामान नहीं मिला।", "I couldn't find that product."), options: examples(lang) };
  const when = (d: number) => (d < 1 ? pick(lang, "अभी ख़त्म", "out now") : d > 60 ? pick(lang, "60+ दिन", "60+ days") : pick(lang, `${Math.round(d)} दिन में`, `in ${Math.round(d)} days`));
  return {
    reply: rows.map((s) => `${spoken(s.name)}: ${when(s.days_left)}`).join("; ") + ".",
    card: { title: pick(lang, "कब ख़त्म होगा", "When it runs out"), rows: rows.map((s) => ({ label: spoken(s.name), value: when(s.days_left), tone: s.days_left < 3 ? ("red" as const) : s.days_left < 7 ? ("amber" as const) : ("green" as const) })), link: { label: pick(lang, "पूरा पूर्वानुमान", "Full forecast"), href: "/forecast" } },
  };
}

/** Quick-reply buttons; `say` is sent back as the next message, so in Hindi it is plain Devanagari Hindi. */
const examples = (lang: Lang): Option[] => [
  { label: pick(lang, "आज कितनी बिक्री हुई?", "How much did I sell today?"), say: pick(lang, "आज कितनी बिक्री हुई?", "How much did I sell today?") },
  { label: pick(lang, "क्या ख़त्म होने वाला है?", "What is running low?"), say: pick(lang, "क्या ख़त्म होने वाला है?", "What is running low?") },
  { label: pick(lang, "किस-किस का उधार बाकी है?", "Who owes me money?"), say: pick(lang, "किस-किस का उधार बाकी है?", "Who owes me money?") },
];

const unitHi = (u: string) => UNIT_HI[u] ?? u;

const WRITE_LABEL: Record<string, [string, string]> = {
  record_sale: ["बिक्री दर्ज करना", "recording a sale"],
  record_credit: ["उधार लिखना", "recording credit"],
  record_payment: ["भुगतान दर्ज करना", "recording a payment"],
  add_stock: ["नया स्टॉक जोड़ना", "adding new stock"],
  adjust_stock: ["स्टॉक ठीक करना", "correcting stock"],
  add_customer: ["नया ग्राहक जोड़ना", "adding a customer"],
  add_product: ["नया सामान जोड़ना", "adding a product"],
};

/** The assistant's answer to one parsed message. */
/** "Agle hafte kitni sale hogi?": next 7 days of expected sales (demand × selling price), what sells most, what will run out first. */
async function revenueForecastAnswer(intent: Intent): Promise<AssistantReply> {
  const lang = intent.language;
  const [r, inv] = await Promise.all([attempt(getForecast()), getInventory()]);
  if (!r.ok) return offline(lang, r.error);
  const price = new Map(inv.map((p) => [p.id, p.sellingPricePaise / 100]));
  const rows = r.data.stock.map((s) => ({ ...s, rev: s.demand_7d * (price.get(s.id) ?? 0) })).sort((a, b) => b.rev - a.rev);
  const total = rows.reduce((t, x) => t + x.rev, 0);
  const top = rows.slice(0, 3);
  const short = rows.filter((x) => x.days_left < 7 && x.demand_7d >= 1).sort((a, b) => a.days_left - b.days_left).slice(0, 3);
  const names = (l: typeof rows) => l.map((x) => spoken(x.name)).join(", ");
  return {
    reply: pick(
      lang,
      `अगले 7 दिन में लगभग ${inr(total)} की बिक्री होने का अनुमान है। सबसे ज़्यादा बिकेगा: ${names(top)}।${short.length ? ` ${names(short)} 7 दिन से पहले ख़त्म हो सकता है, मँगवा लीजिए।` : ""}`,
      `Expect about ${inr(total)} of sales in the next 7 days. Top sellers: ${names(top)}.${short.length ? ` ${names(short)} may run out within 7 days, so reorder.` : ""}`,
    ),
    card: {
      title: pick(lang, "अगले 7 दिन", "Next 7 days"),
      rows: [
        { label: pick(lang, "अनुमानित बिक्री", "Expected sales"), value: inr(total), tone: "green" as const },
        ...top.map((x) => ({ label: spoken(x.name), value: inr(x.rev) })),
        ...short.map((x) => ({ label: pick(lang, `${spoken(x.name)} ख़त्म`, `${spoken(x.name)} runs out`), value: x.days_left < 1 ? pick(lang, "अभी", "now") : pick(lang, `${Math.round(x.days_left)} दिन में`, `in ${Math.round(x.days_left)} days`), tone: "red" as const })),
      ],
      link: { label: pick(lang, "पूरा पूर्वानुमान", "Full forecast"), href: "/forecast" },
    },
    options: [{ label: pick(lang, "क्या ख़रीदूँ?", "What should I buy?"), say: pick(lang, "10000 में क्या ख़रीदूँ?", "What should I buy with 10000?") }],
  };
}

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
        reply: pick(lang, `बोलकर ${hi} अगला फ़ीचर है, जो जल्दी आ रहा है। अभी मैं बिक्री, स्टॉक और उधार के सवालों का जवाब दे सकता हूँ।`, `Voice entry for ${en} is coming next. For now I can answer questions about sales, stock and customer credit.`),
        options: examples(lang),
      };
    }
    case "morning_briefing":
      return briefingAnswer(intent);
    case "cash_forecast":
      return cashForecastAnswer(intent);
    case "purchase_plan":
    case "restock_suggestions":
      // "Cheeni khareedna hai": about that product, not the whole shop's basket.
      return intent.products.length ? productBuyAnswer(intent, catalog) : planAnswer(intent);
    case "what_if":
      return whatIfAnswer(intent);
    case "collections":
      return collectionsAnswer(intent);
    case "safe_withdrawal":
      return withdrawalAnswer(intent);
    case "stock_runout":
      return runoutAnswer(intent);
    case "forecast_revenue":
      return revenueForecastAnswer(intent);
    case "greeting":
      return { reply: pick(lang, "नमस्ते! बोलिए, दुकान का क्या हिसाब देखना है?", "Hello! What would you like to know about the shop?"), options: examples(lang) };
    case "help":
      return {
        reply: pick(lang, "मैं आपकी दुकान की बिक्री, स्टॉक और उधार के बारे में बता सकता हूँ। जैसे: आज कितनी बिक्री हुई, कौन सी चीज़ कम है, या किसका कितना उधार है।", "I can tell you about your sales, stock and customer credit. For example: today's sales, what is running low, or how much a customer owes."),
        options: examples(lang),
      };
    default:
      return {
        reply: pick(lang, "माफ़ कीजिए, यह मैं समझ नहीं पाया। आप बिक्री, स्टॉक या उधार के बारे में पूछ सकते हैं।", "Sorry, I didn't understand that. You can ask about sales, stock or customer credit."),
        options: examples(lang),
      };
  }
}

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
import { getCashPosition, getPeriodBooks } from "@/lib/engine/books";
import { getForecast } from "@/lib/engine/forecast";
import { getPlan } from "@/lib/engine/plan";
import { addDays, istDate, istDayStart } from "@/lib/time";
import { collections, morningBriefing, whatIf } from "./cfo";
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

/** `from` / `to`: the India dates the range covers (inclusive), for the profit engine. */
type Range = { start: Date; end: Date; hi: string; en: string; current: boolean; day?: string; from: string; to: string };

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
      return { start: istDayStart(d), end: istDayStart(today), hi: "Kal", en: "Yesterday", current: false, day: d, from: d, to: d };
    }
    case "this_week":
      return { start: istDayStart(weekStart(today)), end: nowEnd, hi: "Is hafte ab tak", en: "This week so far", current: true, from: weekStart(today), to: today };
    case "last_week": {
      const ws = weekStart(today);
      return { start: istDayStart(addDays(ws, -7)), end: istDayStart(ws), hi: "Pichhle hafte", en: "Last week", current: false, from: addDays(ws, -7), to: addDays(ws, -1) };
    }
    case "this_month":
      return { start: istDayStart(monthStart(today)), end: nowEnd, hi: "Is mahine ab tak", en: "This month so far", current: true, from: monthStart(today), to: today };
    case "last_month":
      return { start: istDayStart(prevMonthStart(today)), end: istDayStart(monthStart(today)), hi: "Pichhle mahine", en: "Last month", current: false, from: prevMonthStart(today), to: addDays(monthStart(today), -1) };
    case "date": {
      const d = date && /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= today ? date : today;
      if (d === today) return periodRange("today", null, now);
      return { start: istDayStart(d), end: istDayStart(addDays(d, 1)), hi: `${formatShortDate(at(d))} ko`, en: `On ${formatShortDate(at(d))}`, current: false, day: d, from: d, to: d };
    }
    default:
      return { start: istDayStart(today), end: nowEnd, hi: "Aaj ab tak", en: "Today so far", current: true, day: today, from: today, to: today };
  }
}

/** The period just before, cut to the same elapsed time when the current one is still running. */
function previousRange(period: Period | null, date: string | null, now: Date): Omit<Range, "from" | "to"> {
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
  const [s, books] = await Promise.all([getPeriodSummary(r.start, r.end), getPeriodBooks(r.from, r.to, now)]);
  const net = books.pnl.netProfitPaise;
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
    `${r.hi} ${rs(s.salesPaise)} ki sale hui, ${count(s.bills)} bill. Cash ${rs(s.cashPaise)}, UPI ${rs(s.upiPaise)} aur udhaar ${rs(s.udharGivenPaise)}. ${profitWords(lang, net)}${compare}`,
    `${r.en}: ${rs(s.salesPaise)} in sales from ${count(s.bills)} bills. Cash ${rs(s.cashPaise)}, UPI ${rs(s.upiPaise)} and udhaar ${rs(s.udharGivenPaise)}. ${profitWords(lang, net)}${compare}`,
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
        { label: pick(lang, "Shuddh munafa", "Net profit"), value: rs(net), tone: net >= 0 ? "green" : "red" },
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
  const y = periodRange("yesterday", null, now);
  const [today, month, udhar, low, books, cash] = await Promise.all([getTodayOverview(now), getPeriodSummary(r.start, r.end), getUdharSummary(), getLowStock(100), getPeriodBooks(y.from, y.to, now), getCashPosition(now, 7)]);
  const net = books.pnl.netProfitPaise;
  return {
    reply: pick(
      lang,
      `Aaj ab tak ${rs(today.salesPaise)} ki sale hui, ${count(today.bills)} bill. Kal ${net >= 0 ? `shuddh munafa ${rs(net)} tha` : `${rs(-net)} ka nuksaan hua`}. Galle aur bank mein kul ${rs(cash.availablePaise)} hai, aur agle 7 din mein ${rs(cash.duePaise)} dena hai. ${rs(udhar.totalPaise)} udhaar baaki hai ${udhar.customers} logon se, aur ${low.length} cheezein kam hain.`,
      `Today so far: ${rs(today.salesPaise)} from ${count(today.bills)} bills. Yesterday's ${net >= 0 ? `net profit was ${rs(net)}` : `loss was ${rs(-net)}`}. You have ${rs(cash.availablePaise)} in the drawer and bank, with ${rs(cash.duePaise)} due in the next 7 days. ${rs(udhar.totalPaise)} of udhaar is pending from ${udhar.customers} customers, and ${low.length} items are low.`,
    ),
    card: {
      title: pick(lang, "Dukaan ka haal", "Shop at a glance"),
      rows: [
        { label: pick(lang, "Aaj ki sale", "Today's sales"), value: rs(today.salesPaise) },
        { label: pick(lang, "Is mahine ki sale", "This month's sales"), value: rs(month.salesPaise) },
        { label: pick(lang, "Kal ka shuddh munafa", "Yesterday's net profit"), value: rs(net), tone: net >= 0 ? "green" : "red" },
        { label: pick(lang, "Kul paisa (galla + bank)", "Cash (drawer + bank)"), value: rs(cash.availablePaise) },
        { label: pick(lang, "Baaki udhaar", "Udhaar pending"), value: rs(udhar.totalPaise), tone: "amber" },
        { label: pick(lang, "Kam stock", "Low stock"), value: String(low.length), tone: low.length ? "red" : "green" },
      ],
      link: { label: pick(lang, "Home kholiye", "Open Home"), href: "/" },
    },
  };
}

// --- Money and forecasts (all numbers from the engines) ---------------------------------------

function profitWords(lang: Lang, netPaise: number) {
  return netPaise >= 0
    ? pick(lang, `Saare kharche nikaalkar munafa ${rs(netPaise)}.`, `Profit after all costs: ${rs(netPaise)}.`)
    : pick(lang, `Saare kharche nikaalkar ${rs(-netPaise)} ka nuksaan.`, `A loss of ${rs(-netPaise)} after all costs.`);
}

/** A coming day said simply: "aaj", "kal", or "5 Dec". */
function when(lang: Lang, day: string, today: string) {
  if (day <= today) return pick(lang, "aaj", "today");
  if (day === addDays(today, 1)) return pick(lang, "kal", "tomorrow");
  return formatShortDate(at(day));
}

/** "Cheeni, Atta aur Tel" / "Cheeni, Atta and Tel". */
function listOf(lang: Lang, parts: string[]) {
  if (parts.length < 2) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} ${pick(lang, "aur", "and")} ${parts[parts.length - 1]}`;
}

/** "1 cheez" / "3 cheezein", "1 item" / "3 items". */
const things = (lang: Lang, n: number) => pick(lang, `${count(n)} ${n === 1 ? "cheez" : "cheezein"}`, `${count(n)} ${n === 1 ? "item" : "items"}`);

/** A spoken list that may be cut short: "A, B aur C" or "A, B, C aur 3 doosri cheezein". */
function shortList(lang: Lang, parts: string[], total: number) {
  if (total <= parts.length) return listOf(lang, parts);
  const rest = total - parts.length;
  return `${parts.join(", ")} ${pick(lang, `aur ${count(rest)} ${rest === 1 ? "doosri cheez" : "doosri cheezein"}`, `and ${things(lang, rest).replace(/items?$/, rest === 1 ? "other item" : "other items")}`)}`;
}

/** How much to buy, in the supplier's packs when it comes in packs: "2 bag (50 kilo)". */
function packs(lang: Lang, l: { packs: number; packSize: number; qty: number; unit: string }) {
  if (l.packSize <= 1) return qty(lang, l.qty, l.unit);
  return `${count(l.packs)} ${lang === "english" && l.packs !== 1 ? "packs" : "pack"} (${qty(lang, l.qty, l.unit)})`;
}

async function profitSummary(intent: Intent, now: Date): Promise<AssistantReply> {
  const lang = intent.language;
  const r = periodRange(intent.period, intent.date, now);
  const books = await getPeriodBooks(r.from, r.to, now);
  const p = books.pnl;
  const link = { label: pick(lang, "Munafa dekhiye", "Open profit"), href: "/profit" };
  if (books.bills === 0) return { reply: pick(lang, `${r.hi} koi sale nahi hui, isliye munafa abhi kuch nahi.`, `${r.en}: no sales, so no profit yet.`), card: undefined, options: undefined };
  const roughly = p.grossEstimated ? pick(lang, " (kuch cheezon ki laagat andaazan hai)", " (some costs are estimated)") : "";
  const others = p.variableExpensesPaise > 0 ? pick(lang, ` aur doosre kharche ${rs(p.variableExpensesPaise)}`, ` and other expenses of ${rs(p.variableExpensesPaise)}`) : "";
  const reply = pick(
    lang,
    `${r.hi} ${rs(p.revenuePaise)} ki sale hui. Saamaan ki laagat nikaalkar ${rs(p.grossProfitPaise)} bache${roughly}. Kiraya, salary aur bijli ka hissa ${rs(p.fixedAllocationPaise)}${others} ghatakar, ${p.netProfitPaise >= 0 ? `shuddh munafa ${rs(p.netProfitPaise)}` : `${rs(-p.netProfitPaise)} ka nuksaan`}.`,
    `${r.en}: sales of ${rs(p.revenuePaise)}. After the cost of goods, ${rs(p.grossProfitPaise)} is left${roughly}. Taking off ${rs(p.fixedAllocationPaise)} for rent, salary and electricity${others}, ${p.netProfitPaise >= 0 ? `the net profit is ${rs(p.netProfitPaise)}` : `that is a loss of ${rs(-p.netProfitPaise)}`}.`,
  );
  // The whole day's share of rent and salary is taken even while the day is still running.
  const running = r.current && (intent.period ?? "today") === "today" && p.netProfitPaise < 0
    ? pick(lang, ` Din abhi baaki hai: kharche poore karne ke liye ${rs(-p.netProfitPaise)} aur munafa chahiye.`, ` The day isn't over: ${rs(-p.netProfitPaise)} more profit covers today's costs.`)
    : "";
  return {
    reply: reply + running,
    card: {
      title: pick(lang, `${r.hi.replace(" ab tak", "")} ka munafa`, `${r.en.replace(" so far", "")}: profit`),
      rows: [
        { label: pick(lang, "Sale", "Sales"), value: rs(p.revenuePaise) },
        { label: pick(lang, "Saamaan ki laagat", "Cost of goods"), value: rs(p.cogsPaise) },
        { label: pick(lang, "Kul munafa", "Gross profit"), value: `${rs(p.grossProfitPaise)} (${Math.round(p.marginPct)}%)` },
        { label: pick(lang, "Kiraya, salary, bijli", "Rent, salary, power"), value: rs(p.fixedAllocationPaise) },
        ...(p.variableExpensesPaise > 0 ? [{ label: pick(lang, "Doosre kharche", "Other expenses"), value: rs(p.variableExpensesPaise) }] : []),
        { label: pick(lang, "Shuddh munafa", "Net profit"), value: rs(p.netProfitPaise), tone: p.netProfitPaise >= 0 ? ("green" as const) : ("red" as const) },
      ],
      link,
    },
  };
}

async function cashPosition(intent: Intent, now: Date): Promise<AssistantReply> {
  const lang = intent.language;
  const today = istDate(now);
  const c = await getCashPosition(now, 7);
  const big = [...c.dues].sort((a, b) => b.amountPaise - a.amountPaise)[0];
  const dues = c.duePaise > 0
    ? pick(lang, ` Agle 7 din mein ${rs(c.duePaise)} dena hai${big ? `, sabse bada ${big.title} ${rs(big.amountPaise)} (${when(lang, big.on, today)})` : ""}.`, ` ${rs(c.duePaise)} falls due in the next 7 days${big ? `, the biggest ${big.title} ${rs(big.amountPaise)} (${when(lang, big.on, today)})` : ""}.`)
    : pick(lang, " Agle 7 din mein koi bada bill nahi hai.", " Nothing big falls due in the next 7 days.");
  const owed = c.receivablePaise > 0 ? pick(lang, ` Customers se ${rs(c.receivablePaise)} udhaar lena baaki hai.`, ` Customers owe you ${rs(c.receivablePaise)}.`) : "";
  return {
    reply: pick(
      lang,
      `Abhi galle mein ${rs(c.cashPaise)} aur bank/UPI mein ${rs(c.bankPaise)} hai, kul ${rs(c.availablePaise)}.${dues}${owed}`,
      `Right now there is ${rs(c.cashPaise)} in the drawer and ${rs(c.bankPaise)} in the bank/UPI, ${rs(c.availablePaise)} in all.${dues}${owed}`,
    ),
    card: {
      title: pick(lang, "Paisa abhi", "Money now"),
      rows: [
        { label: pick(lang, "Galla (cash)", "Drawer (cash)"), value: rs(c.cashPaise) },
        { label: "Bank / UPI", value: rs(c.bankPaise) },
        { label: pick(lang, "Kul paisa", "Total"), value: rs(c.availablePaise), tone: "green" },
        { label: pick(lang, "7 din mein dena", "Due in 7 days"), value: rs(c.duePaise), tone: c.duePaise > c.availablePaise ? "red" : "amber" },
        { label: pick(lang, "Udhaar lena hai", "Udhaar to collect"), value: rs(c.receivablePaise) },
      ],
      link: { label: pick(lang, "Paise ka andaaza", "Cash forecast"), href: "/forecast" },
    },
    options: [
      { label: pick(lang, "Kitne ka maal le sakta hoon?", "How much stock can I buy?"), say: pick(lang, "Kitne ka maal le sakta hoon?", "How much stock can I buy?") },
      { label: pick(lang, "Agle hafte paisa kam padega?", "Will cash run short?"), say: pick(lang, "Agle hafte paisa kam padega?", "Will cash run short next week?") },
    ],
  };
}

async function cashForecast(intent: Intent, now: Date): Promise<AssistantReply> {
  const lang = intent.language;
  const f = await getForecast(7, now);
  const c = f.cash;
  const today = f.today;
  const late = f.lateCustomers.filter((x) => x.owedPaise > 0).slice(0, 2);
  const collect = late.length
    ? pick(lang, ` ${listOf(lang, late.map((x) => `${x.name} (${rs(x.owedPaise)})`))} se udhaar wasool kijiye.`, ` Collect udhaar from ${listOf(lang, late.map((x) => `${x.name} (${rs(x.owedPaise)})`))}.`)
    : "";
  let reply: string;
  if (c.crunch) {
    const why = c.crunch.events.slice(0, 2).map((e) => `${e.title} ${rs(e.amountPaise)}`);
    reply = pick(
      lang,
      `Haan, dhyaan dijiye: ${when(lang, c.crunch.day, today)} raat tak paisa ${rs(c.crunch.paise)} reh jayega, jabki kam se kam ${rs(c.bufferPaise)} rakhna chahiye.${why.length ? ` Us din ${listOf(lang, why)} dena hai.` : ""}${collect} Tab tak gair-zaroori maal mat lijiye.`,
      `Yes, careful: by ${when(lang, c.crunch.day, today)} night cash falls to ${rs(c.crunch.paise)}, below the ${rs(c.bufferPaise)} cushion.${why.length ? ` ${listOf(lang, why)} ${why.length > 1 ? "are" : "is"} due that day.` : ""}${collect} Hold off on non-essential stock until then.`,
    );
  } else if (c.pessimisticCrunch) {
    reply = pick(
      lang,
      `Aam taur par theek rahega: sabse kam ${rs(c.lowest.paise)}, ${when(lang, c.lowest.day, today)}. Par agar sale kam rahi aur udhaar der se aaya, to ${when(lang, c.pessimisticCrunch.day, today)} ko ${rs(c.pessimisticCrunch.paise)} tak gir sakta hai.${collect}`,
      `It should be fine: the lowest is ${rs(c.lowest.paise)}, ${when(lang, c.lowest.day, today)}. But if sales are slow and udhaar comes in late, it could drop to ${rs(c.pessimisticCrunch.paise)} on ${when(lang, c.pessimisticCrunch.day, today)}.${collect}`,
    );
  } else {
    reply = pick(
      lang,
      `Nahi, agle 7 din paisa theek rahega. Sabse kam ${rs(c.lowest.paise)} hoga, ${when(lang, c.lowest.day, today)}, jo safety cushion ${rs(c.bufferPaise)} se upar hai.`,
      `No, cash looks fine for the next 7 days. The lowest is ${rs(c.lowest.paise)}, ${when(lang, c.lowest.day, today)}, above the ${rs(c.bufferPaise)} cushion.`,
    );
  }
  const tight = c.lowest.paise < c.bufferPaise;
  return {
    reply,
    card: {
      title: pick(lang, "Agle 7 din ka paisa", "Cash, next 7 days"),
      rows: [
        { label: pick(lang, "Abhi", "Now"), value: rs(c.startPaise) },
        { label: pick(lang, `Sabse kam (${formatShortDate(at(c.lowest.day))})`, `Lowest (${formatShortDate(at(c.lowest.day))})`), value: rs(c.lowest.paise), tone: c.lowest.paise < 0 ? "red" : tight ? "amber" : "green" },
        { label: pick(lang, "Safety cushion", "Safety cushion"), value: rs(c.bufferPaise) },
        { label: pick(lang, "Bill aur kharche", "Bills and costs"), value: rs(c.totals.billsPaise) },
      ],
      link: { label: pick(lang, "Andaaza kholiye", "Open forecast"), href: "/forecast" },
    },
  };
}

async function forecastRevenue(intent: Intent, now: Date): Promise<AssistantReply> {
  const lang = intent.language;
  const today = istDate(now);
  const period = intent.period ?? "this_week";
  const monthEnd = addDays(`${addDays(monthStart(today), 32).slice(0, 7)}-01`, -1);
  const days = period === "today" ? 1 : period === "this_month" ? Math.round((Date.parse(monthEnd) - Date.parse(today)) / 86_400_000) + 1 : 7;
  const sofar = period === "today" ? periodRange("today", null, now) : period === "this_month" ? periodRange("this_month", null, now) : null;
  const [f, done] = await Promise.all([getForecast(days, now), sofar ? getPeriodSummary(sofar.start, sofar.end) : Promise.resolve(null)]);
  const expected = Math.round(f.demand.products.reduce((s, p) => s + p.daily.reduce((a, b) => a + b, 0) * p.pricePaise, 0));
  const link = { label: pick(lang, "Andaaza kholiye", "Open forecast"), href: "/forecast" };
  if (done && sofar) {
    const total = done.salesPaise + expected;
    const label = period === "today" ? pick(lang, "din khatam hone tak", "by closing time") : pick(lang, "mahine ke ant tak", "by the end of the month");
    return {
      reply: pick(lang, `${sofar.hi} ${rs(done.salesPaise)} ki sale hui. Andaaza hai ki ${label} kul lagbhag ${rs(total)} tak pahunchegi.`, `${sofar.en}: ${rs(done.salesPaise)} in sales. Expect about ${rs(total)} in all ${label}.`),
      card: {
        title: pick(lang, "Sale ka andaaza", "Sales forecast"),
        rows: [
          { label: pick(lang, "Ab tak", "So far"), value: rs(done.salesPaise) },
          { label: pick(lang, "Aur hogi (andaaza)", "Still to come (est.)"), value: rs(expected) },
          { label: pick(lang, "Kul (andaaza)", "Total (est.)"), value: rs(total), tone: "green" },
        ],
        link,
      },
    };
  }
  return {
    reply: pick(lang, `Agle 7 din mein lagbhag ${rs(expected)} ki sale ka andaaza hai, yaani roz kareeb ${rs(expected / 7)}.`, `Expect about ${rs(expected)} in sales over the next 7 days, around ${rs(expected / 7)} a day.`),
    card: {
      title: pick(lang, "Sale ka andaaza", "Sales forecast"),
      rows: [
        { label: pick(lang, "Agle 7 din", "Next 7 days"), value: rs(expected), tone: "green" },
        { label: pick(lang, "Roz lagbhag", "Per day, about"), value: rs(expected / 7) },
      ],
      link,
    },
  };
}

async function stockRunout(intent: Intent, catalog: Catalog, now: Date): Promise<AssistantReply> {
  const lang = intent.language;
  const f = await getForecast(7, now);
  const today = f.today;
  const byId = new Map(f.demand.products.map((p) => [p.id, p]));
  const link = { label: pick(lang, "Andaaza kholiye", "Open forecast"), href: "/forecast" };
  if (intent.products.length) {
    const lines: string[] = [];
    const rows: Card["rows"] = [];
    for (const said of intent.products.slice(0, 4)) {
      const m = resolve(said, catalog.products);
      const hits = m.status === "found" ? [m.entry] : m.status === "ambiguous" ? m.options : [];
      if (!hits.length) lines.push(notFound(lang, said, "product", m.status === "none" ? m.suggestions : []));
      for (const hit of hits) {
        const p = byId.get(hit.id);
        if (!p) continue;
        const name = spoken(p.name);
        const left = qty(lang, p.stock, p.unit);
        const reorder = p.order.qty > 0 && p.nextDelivery ? pick(lang, ` ${packs(lang, { ...p.order, packSize: p.packSize, unit: p.unit })} mangwa lijiye${p.supplier ? ` ${p.supplier} se` : ""}.`, ` Order ${packs(lang, { ...p.order, packSize: p.packSize, unit: p.unit })}${p.supplier ? ` from ${p.supplier}` : ""}.`) : "";
        if (p.stock <= 0) lines.push(pick(lang, `${name} khatam ho gaya hai.${reorder}`, `${name} is out of stock.${reorder}`));
        else if (p.runsOutOn) lines.push(pick(lang, `${name}: ${left} bacha hai, roz lagbhag ${qty(lang, Math.round(p.perDay * 10) / 10, p.unit)} bikta hai, to ${when(lang, p.runsOutOn, today)} tak khatam ho jayega.${reorder}`, `${name}: ${left} left, selling about ${qty(lang, Math.round(p.perDay * 10) / 10, p.unit)} a day, so it runs out ${when(lang, p.runsOutOn, today)}.${reorder}`));
        else if (p.coverDays === null) lines.push(pick(lang, `${name}: ${left} bacha hai, aajkal bik nahi raha.`, `${name}: ${left} left; it isn't selling lately.`));
        else lines.push(pick(lang, `${name}: ${left} bacha hai, mahine bhar chalega.`, `${name}: ${left} left, enough for a month.`));
        rows.push({ label: p.name, value: p.runsOutOn ? formatShortDate(at(p.runsOutOn)) : p.stock <= 0 ? pick(lang, "Khatam", "Out") : pick(lang, "30+ din", "30+ days"), tone: p.stock <= 0 || p.status === "out" ? "red" : p.status === "order" ? "amber" : "green" });
      }
    }
    return { reply: lines.join(" "), card: rows.length ? { title: pick(lang, "Kab khatam hoga", "Runs out on"), rows, link } : undefined };
  }
  const soon = f.demand.products.filter((p) => p.runsOutOn && p.runsOutOn <= addDays(today, 7)).sort((a, b) => a.runsOutOn!.localeCompare(b.runsOutOn!));
  if (!soon.length) return { reply: pick(lang, "Agle 7 din mein kuch khatam hone ka andaaza nahi hai.", "Nothing is expected to run out in the next 7 days."), card: undefined };
  const top = soon.slice(0, 5).map((p) => `${spoken(p.name)} (${when(lang, p.runsOutOn!, today)})`);
  return {
    reply: pick(lang, `Agle 7 din mein ${things(lang, soon.length)} khatam ho sakti hain: ${shortList(lang, top, soon.length)}.`, `${things(lang, soon.length)} may run out in the next 7 days: ${shortList(lang, top, soon.length)}.`),
    card: { title: pick(lang, "Jaldi khatam honge", "Running out soon"), rows: soon.slice(0, 8).map((p) => ({ label: p.name, value: formatShortDate(at(p.runsOutOn!)), tone: p.runsOutOn! <= addDays(today, 2) ? "red" : "amber" })), link },
    options: [{ label: pick(lang, "Kya mangwana hai?", "What should I order?"), say: pick(lang, "Kya mangwana hai?", "What should I order?") }],
  };
}

async function restockSuggestions(intent: Intent, catalog: Catalog, now: Date): Promise<AssistantReply> {
  const lang = intent.language;
  const f = await getForecast(7, now);
  const supplier = intent.supplier ? resolve(intent.supplier, catalog.suppliers) : null;
  const only = supplier?.status === "found" ? supplier.entry : null;
  const list = f.demand.products.filter((p) => p.order.qty > 0 && (p.status === "out" || p.status === "order") && (!only || p.supplierId === only.id));
  const excess = f.demand.products.filter((p) => p.status === "excess" && p.excess && (!only || p.supplierId === only.id)).sort((a, b) => (b.excess?.lockedPaise ?? 0) - (a.excess?.lockedPaise ?? 0))[0];
  const avoid = excess ? pick(lang, ` ${spoken(excess.name)} mat mangwaiye, ${excess.coverDays === null ? "bik nahi raha" : `${Math.round(excess.coverDays)} din ka stock pada hai`}.`, ` Don't order ${spoken(excess.name)}: ${excess.coverDays === null ? "it isn't selling" : `${Math.round(excess.coverDays)} days of stock is on the shelf`}.`) : "";
  const from = only ? pick(lang, `${only.name} se `, `from ${only.name} `) : "";
  const options: Option[] = [{ label: pick(lang, "Kitne ka maal le sakta hoon?", "How much can I spend?"), say: pick(lang, "Kitne ka maal le sakta hoon?", "How much stock can I buy?") }];
  if (!list.length) return { reply: pick(lang, `Abhi ${from}kuch mangwane ki zaroorat nahi hai.${avoid}`, `Nothing needs ordering ${from}right now.${avoid}`), options };
  const total = list.reduce((s, p) => s + p.order.costPaise, 0);
  const top = list.slice(0, 4).map((p) => `${spoken(p.name)} ${packs(lang, { ...p.order, packSize: p.packSize, unit: p.unit })}`);
  return {
    reply: pick(lang, `${from}${things(lang, list.length)} mangwani hain, kul lagbhag ${rs(total)}: ${shortList(lang, top, list.length)}.${avoid}`, `Order ${things(lang, list.length)} ${from}for about ${rs(total)}: ${shortList(lang, top, list.length)}.${avoid}`),
    card: {
      title: pick(lang, "Kya mangwana hai", "To order"),
      rows: [...list.slice(0, 8).map((p) => ({ label: `${p.name} · ${packs(lang, { ...p.order, packSize: p.packSize, unit: p.unit })}`, value: rs(p.order.costPaise), tone: p.status === "out" ? ("red" as const) : ("amber" as const) })), { label: pick(lang, "Kul", "Total"), value: rs(total) }],
      link: { label: pick(lang, "Kharid plan kholiye", "Open purchase plan"), href: "/plan" },
    },
    options,
  };
}

async function purchasePlan(intent: Intent, now: Date): Promise<AssistantReply> {
  const lang = intent.language;
  const asked = intent.amount_rupees != null && intent.amount_rupees > 0 ? Math.round(intent.amount_rupees) * 100 : null;
  const plan = await getPlan(asked, now);
  const today = plan.today;
  const lines = [...plan.basket.lines].sort((a, b) => b.costPaise - a.costPaise);
  const what = shortList(lang, lines.slice(0, 4).map((l) => `${spoken(l.name)} ${packs(lang, l)}`), lines.length);
  const gain = plan.basket.profitPaise > 0 ? pick(lang, ` Isse agle hafte lagbhag ${rs(plan.basket.profitPaise)} munafa hoga.`, ` It should earn about ${rs(plan.basket.profitPaise)} in profit next week.`) : "";
  const link = { label: pick(lang, "Plan kholiye", "Open plan"), href: asked ? `/plan?budget=${asked / 100}` : "/plan" };
  let reply: string;
  if (!lines.length) {
    reply = asked
      ? pick(lang, `${rs(asked)} mein abhi kuch lena faayde ka nahi hai, ya cash safety cushion ${rs(plan.bufferPaise)} se neeche chala jayega.`, `Nothing is worth buying for ${rs(asked)} right now, or cash would fall below the ${rs(plan.bufferPaise)} cushion.`)
      : pick(lang, `Abhi naya maal lena theek nahi: aane wale bill ke baad cash safety cushion ${rs(plan.bufferPaise)} se kam reh jayega.`, `Better not to buy stock now: after the coming bills, cash would be below the ${rs(plan.bufferPaise)} cushion.`);
  } else if (!asked) {
    reply = pick(
      lang,
      `Abhi bina cash ki tension ke ${rs(plan.safePaise)} tak ka maal le sakte hain. Sabse faayde ka: ${what}, kul ${rs(plan.basket.costPaise)}.${gain}`,
      `You can safely spend up to ${rs(plan.safePaise)} on stock now. The best buy: ${what}, ${rs(plan.basket.costPaise)} in all.${gain}`,
    );
  } else if (plan.cut) {
    reply = pick(
      lang,
      `${rs(asked)} poora lagaya to ${when(lang, plan.cut.lowest.day, today)} ko cash ${rs(plan.cut.lowest.paise)} reh jayega, jo safety cushion ${rs(plan.bufferPaise)} se kam hai. Isliye ${rs(plan.basket.costPaise)} ka maal lijiye: ${what}.${gain}`,
      `Spending all ${rs(asked)} would leave ${rs(plan.cut.lowest.paise)} on ${when(lang, plan.cut.lowest.day, today)}, below the ${rs(plan.bufferPaise)} cushion. So buy ${rs(plan.basket.costPaise)} of stock: ${what}.${gain}`,
    );
  } else {
    const enough = plan.basket.costPaise < asked * 0.9 ? pick(lang, " Isse zyada lena zaroori nahi.", " More than that isn't needed.") : "";
    reply = pick(lang, `${rs(asked)} mein yeh lijiye: ${what}. Kul ${rs(plan.basket.costPaise)}.${enough}${gain}`, `For ${rs(asked)}, buy: ${what}. ${rs(plan.basket.costPaise)} in all.${enough}${gain}`);
  }
  return {
    reply,
    card: lines.length
      ? {
          title: asked ? pick(lang, `${rs(asked)} ka plan`, `Plan for ${rs(asked)}`) : pick(lang, "Kharid plan", "Purchase plan"),
          rows: [
            ...lines.slice(0, 6).map((l) => ({ label: `${l.name} · ${packs(lang, l)}`, value: rs(l.costPaise) })),
            { label: pick(lang, "Kul kharid", "Total"), value: rs(plan.basket.costPaise), tone: "green" as const },
            { label: pick(lang, `Sabse kam cash (${formatShortDate(at(plan.cash.lowest.day))})`, `Lowest cash (${formatShortDate(at(plan.cash.lowest.day))})`), value: rs(plan.cash.lowest.paise), tone: plan.cash.lowest.paise < plan.bufferPaise ? ("amber" as const) : ("green" as const) },
          ],
          link,
        }
      : { title: pick(lang, "Kharid plan", "Purchase plan"), rows: [{ label: pick(lang, "Safety cushion", "Safety cushion"), value: rs(plan.bufferPaise) }], link },
  };
}

export const EXAMPLES: Option[] = [
  { label: "Aaj kya karna chahiye?", say: "Aaj kya karna chahiye?" },
  { label: "Aaj kitni sale hui?", say: "Aaj kitni sale hui?" },
  { label: "Kya khatam hone wala hai?", say: "Kya khatam hone wala hai?" },
  { label: "Kis kis ka udhaar baaki hai?", say: "Kis kis ka udhaar baaki hai?" },
  { label: "Kal kitna kamaya?", say: "Kal kitna kamaya?" },
  { label: "10000 mein kya kharidun?", say: "10000 mein kya kharidun?" },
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
    case "profit_summary":
      return profitSummary(intent, now);
    case "cash_position":
      return cashPosition(intent, now);
    case "cash_forecast":
      return cashForecast(intent, now);
    case "forecast_revenue":
      return forecastRevenue(intent, now);
    case "stock_runout":
      return stockRunout(intent, catalog, now);
    case "restock_suggestions":
      return restockSuggestions(intent, catalog, now);
    case "purchase_plan":
      return purchasePlan(intent, now);
    case "morning_briefing":
      return morningBriefing(intent, now);
    case "collections":
      return collections(intent, now);
    case "what_if":
      return whatIf(intent, catalog, now);
    case "greeting":
      return { reply: pick(lang, "Namaste! Boliye, dukaan ka kya hisaab dekhna hai?", "Namaste! What would you like to know about the shop?"), options: EXAMPLES };
    case "help":
      return {
        reply: pick(lang, "Main aapki dukaan ki sale, munafa, galle ka paisa, stock aur udhaar bata sakta hoon, aage ka andaaza aur kya kharidna hai bata sakta hoon, aur entry likh, badal ya hata sakta hoon. Jaise: aaj kya karna chahiye, kal kitna kamaya, 10000 mein kya kharidun, Sharma kal 8000 maange to kya hoga, ya 300 bijli ka bill diya.", "I can tell you your sales, profit, cash, stock and udhaar, forecast what's coming and what to buy, and write, change or take back entries. For example: what to do today, yesterday's profit, what to buy with 10,000, what if Sharma wants 8,000 tomorrow, or paid 300 for electricity."),
        options: EXAMPLES,
      };
    default:
      return {
        reply: pick(lang, "Maaf kijiye, yeh main samajh nahi paaya. Aap sale, stock ya udhaar ke baare mein pooch sakte hain.", "Sorry, I didn't understand that. You can ask about sales, stock or udhaar."),
        options: EXAMPLES,
      };
  }
}

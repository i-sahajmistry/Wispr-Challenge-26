// Display helpers in Indian formats. Shared by server and client components.
import { translate, localeTag, type Locale } from "@/lib/i18n/core";
import { formatINR } from "@/lib/money";
import { clockNow } from "@/lib/time";
export { formatINR };

/** Whole rupees for summaries and reports: ₹32,342 (exact paise stay in bills and khata). */
export const formatRs = (paise: number) => formatINR(Math.round(paise / 100) * 100);

const TZ = "Asia/Kolkata";
// Dates follow the language (28 Nov 2026 / 28 नव॰ 2026); digits stay 0-9 in both.
const tag = (l: Locale) => `${localeTag(l)}-u-nu-latn`;
const fmt = (l: Locale, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(tag(l), { timeZone: TZ, ...o });

/** 28 Nov 2026 */
export const formatDate = (d: Date | string, l: Locale = "en") => fmt(l, { day: "numeric", month: "short", year: "numeric" }).format(new Date(d));
/** 28 Nov */
export const formatShortDate = (d: Date | string, l: Locale = "en") => fmt(l, { day: "numeric", month: "short" }).format(new Date(d));
/** 10:30 am / 10:30 pm */
export const formatTime = (d: Date | string, l: Locale = "en") => {
  const s = fmt(l, { hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(d));
  return l === "en" ? s.replace(/\s?(am|pm)/i, (m) => ` ${m.trim().toLowerCase()}`) : s;
};
/** Saturday */
export const formatWeekday = (d: Date | string, l: Locale = "en") => fmt(l, { weekday: "long" }).format(new Date(d));

/** "Today, 10:30 am", "Yesterday, 6:05 pm" or "26 Nov, 9:00 am" (India time). */
export function formatWhen(d: Date | string, now = clockNow(), l: Locale = "en"): string {
  const day = (x: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(x);
  const at = new Date(d);
  const yesterday = new Date(now.getTime() - 86_400_000);
  const prefix = day(at) === day(now) ? translate(l, "Today") : day(at) === day(yesterday) ? translate(l, "Yesterday") : formatShortDate(at, l);
  return `${prefix}, ${formatTime(at, l)}`;
}

const UNIT_LABEL: Record<string, [string, string]> = {
  kg: ["kg", "kg"],
  litre: ["litre", "litres"],
  packet: ["packet", "packets"],
  piece: ["piece", "pieces"],
  bottle: ["bottle", "bottles"],
  dozen: ["dozen", "dozen"],
};
const UNIT_HI: Record<string, string> = { kg: "किलो", litre: "लीटर", packet: "पैकेट", piece: "नग", bottle: "बोतल", dozen: "दर्जन" };

/** The unit's name in the chosen language (plural when `plural`). */
export const unitName = (unit: string, plural = true, l: Locale = "en") =>
  l === "hi" ? (UNIT_HI[unit] ?? unit) : ((plural ? UNIT_LABEL[unit]?.[1] : UNIT_LABEL[unit]?.[0]) ?? unit);

/** "1.5 kg", "1 packet", "12 pieces" / "1.5 किलो", "12 नग" */
export function formatQty(quantity: number, unit: string, l: Locale = "en"): string {
  const q = Math.round(quantity * 1000) / 1000;
  return `${q.toLocaleString("en-IN", { maximumFractionDigits: 3 })} ${unitName(unit, q !== 1, l)}`;
}

/** English labels; pass through t() to show them in the chosen language. */
export const PAYMENT_LABEL: Record<string, string> = { cash: "Cash", upi: "UPI", credit: "On credit", mixed: "Part credit" };

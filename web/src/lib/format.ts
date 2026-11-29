// Display helpers in Indian formats. Shared by server and client components.
import { formatINR } from "@/lib/money";
export { formatINR };

/** Whole rupees for summaries and reports: ₹32,342 (exact paise stay in bills and khata). */
export const formatRs = (paise: number) => formatINR(Math.round(paise / 100) * 100);

const TZ = "Asia/Kolkata";
const dateFmt = new Intl.DateTimeFormat("en-IN", { timeZone: TZ, day: "numeric", month: "short", year: "numeric" });
const shortDateFmt = new Intl.DateTimeFormat("en-IN", { timeZone: TZ, day: "numeric", month: "short" });
const timeFmt = new Intl.DateTimeFormat("en-IN", { timeZone: TZ, hour: "numeric", minute: "2-digit", hour12: true });
const weekdayFmt = new Intl.DateTimeFormat("en-IN", { timeZone: TZ, weekday: "long" });

/** 28 Nov 2026 */
export const formatDate = (d: Date | string) => dateFmt.format(new Date(d));
/** 28 Nov */
export const formatShortDate = (d: Date | string) => shortDateFmt.format(new Date(d));
/** 10:30 am */
export const formatTime = (d: Date | string) => timeFmt.format(new Date(d)).replace(/\s?(am|pm)/i, (m) => ` ${m.trim().toLowerCase()}`);
/** Saturday */
export const formatWeekday = (d: Date | string) => weekdayFmt.format(new Date(d));

/** "Today, 10:30 am", "Yesterday, 6:05 pm" or "26 Nov, 9:00 am" (India time). */
export function formatWhen(d: Date | string, now = new Date()): string {
  const day = (x: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(x);
  const at = new Date(d);
  const yesterday = new Date(now.getTime() - 86_400_000);
  const prefix = day(at) === day(now) ? "Today" : day(at) === day(yesterday) ? "Yesterday" : formatShortDate(at);
  return `${prefix}, ${formatTime(at)}`;
}

const UNIT_LABEL: Record<string, [string, string]> = {
  kg: ["kg", "kg"],
  litre: ["litre", "litres"],
  packet: ["packet", "packets"],
  piece: ["piece", "pieces"],
  bottle: ["bottle", "bottles"],
  dozen: ["dozen", "dozen"],
};

/** "1.5 kg", "1 packet", "12 pieces" */
export function formatQty(quantity: number, unit: string): string {
  const q = Math.round(quantity * 1000) / 1000;
  const [one, many] = UNIT_LABEL[unit] ?? [unit, unit];
  return `${q.toLocaleString("en-IN", { maximumFractionDigits: 3 })} ${q === 1 ? one : many}`;
}

export const PAYMENT_LABEL: Record<string, string> = { cash: "Cash", upi: "UPI", credit: "Udhar", mixed: "Part udhar" };

/** "₹10,000", "10000", "10k" → paise; anything else → null. */
export function parseRupees(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const t = raw.trim().toLowerCase().replace(/[₹,\s]/g, "").replace(/rs\.?/, "");
  const m = t.match(/^(\d+(?:\.\d+)?)(k)?$/);
  if (!m) return null;
  const rupees = Number(m[1]) * (m[2] ? 1000 : 1);
  return rupees >= 0 && rupees <= 10_000_000 ? Math.round(rupees) * 100 : null;
}

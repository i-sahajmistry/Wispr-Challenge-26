// Display helpers for engine results (which are in rupees, unlike the app's paise).
import type { Locale } from "@/lib/i18n/core";
import { formatRs, unitName } from "@/lib/format";

/** ₹12,345 from rupees. */
export const inr = (rupees: number) => formatRs(Math.round(rupees * 100));
/** 69% */
export const pct = (p: number) => `${Math.round(p * 100)}%`;
/** ₹12.3k / ₹1.2L: compact, for chart axes. */
export function compact(rupees: number, locale: Locale = "en"): string {
  const a = Math.abs(rupees), s = rupees < 0 ? "-" : "", hi = locale === "hi";
  if (a >= 100000) return `${s}₹${(a / 100000).toFixed(a >= 1000000 ? 0 : 1)}${hi ? " लाख" : "L"}`;
  if (a >= 1000) return `${s}₹${(a / 1000).toFixed(a >= 10000 ? 0 : 1)}${hi ? " हज़ार" : "k"}`;
  return `${s}₹${Math.round(a)}`;
}
/** Quantity in the product's unit, e.g. "25 kg". */
export function qtyText(q: number, unit: string, locale: Locale = "en") {
  const r = Math.round(q * 10) / 10;
  return `${r.toLocaleString("en-IN")} ${unitName(unit, r !== 1, locale)}`;
}

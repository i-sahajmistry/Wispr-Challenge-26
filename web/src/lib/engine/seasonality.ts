// The shop's rhythm: busier on some weekdays, in the salary week at the start of the month, and
// in festival weeks. Learned from the shop's own daily sales, so a forecast can take these out of
// past days ("Diwali was not a normal week") and put the right ones back into coming days.
// Pure functions; tested in scripts/check-engine.ts.

import { addDays } from "@/lib/time";

/** Festival dates the shop knows. How much each one lifts sales is learned, not assumed. */
export const FESTIVALS: { id: string; label: string; from: string; to: string }[] = [
  { id: "dussehra-2026", label: "Dussehra week", from: "2026-10-20", to: "2026-10-27" },
  { id: "diwali-run-up-2026", label: "Diwali shopping", from: "2026-10-28", to: "2026-11-04" },
  { id: "diwali-2026", label: "Dhanteras to Diwali", from: "2026-11-05", to: "2026-11-08" },
  { id: "bhai-dooj-2026", label: "After Diwali", from: "2026-11-09", to: "2026-11-10" },
];

export const festivalOn = (day: string) => FESTIVALS.find((f) => day >= f.from && day <= f.to) ?? null;

export const weekdayOf = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();

/** 0: salary week (1st–7th), 1: mid-month, 2: month end (25th on). */
export const phaseOf = (day: string) => {
  const d = Number(day.slice(8));
  return d <= 7 ? 0 : d >= 25 ? 2 : 1;
};

export type Seasonality = {
  /** Sunday … Saturday, average 1. */
  weekday: number[];
  /** Salary week, mid-month, month end; average 1 over a month. */
  phase: number[];
  /** Learned lift per festival id (1 = no change). */
  festival: Record<string, number>;
};

export const FLAT: Seasonality = { weekday: [1, 1, 1, 1, 1, 1, 1], phase: [1, 1, 1], festival: {} };

/** How busy a day is expected to be relative to a normal day. Unknown future festivals count as 1. */
export function dayFactor(s: Seasonality, day: string): number {
  const f = festivalOn(day);
  return s.weekday[weekdayOf(day)] * s.phase[phaseOf(day)] * (f ? (s.festival[f.id] ?? 1) : 1);
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/**
 * Learns weekday, month-phase and festival effects from daily sales (any measure: rupees or
 * units), by alternating averages: each effect is the average of sales with the others divided out.
 * Needs three weeks of trading days; with less it returns a flat profile.
 */
export function learnSeasonality(days: string[], sales: number[]): Seasonality {
  const n = days.length;
  if (n < 21 || mean(sales) <= 0) return FLAT;
  const s: Seasonality = { weekday: [1, 1, 1, 1, 1, 1, 1], phase: [1, 1, 1], festival: {} };
  const wd = days.map(weekdayOf);
  const ph = days.map(phaseOf);
  const fest = days.map((d) => festivalOn(d)?.id ?? null);
  const festOf = (i: number) => (fest[i] ? (s.festival[fest[i]!] ?? 1) : 1);
  let level = mean(sales);
  for (let round = 0; round < 6; round++) {
    // Festivals first, so they don't leak into the weekday profile.
    for (const f of FESTIVALS) {
      const idx = days.map((_, i) => i).filter((i) => fest[i] === f.id);
      const lift = mean(idx.map((i) => sales[i] / (level * s.weekday[wd[i]] * s.phase[ph[i]])));
      if (idx.length && Number.isFinite(lift) && lift > 0) s.festival[f.id] = lift; // no sales in that week: nothing to learn
    }
    const normal = days.map((_, i) => i).filter((i) => !fest[i]);
    for (let w = 0; w < 7; w++) {
      const idx = normal.filter((i) => wd[i] === w);
      if (idx.length) s.weekday[w] = mean(idx.map((i) => sales[i] / (level * s.phase[ph[i]])));
    }
    const wMean = mean(s.weekday);
    s.weekday = s.weekday.map((x) => x / wMean);
    for (let p = 0; p < 3; p++) {
      const idx = normal.filter((i) => ph[i] === p);
      if (idx.length) s.phase[p] = mean(idx.map((i) => sales[i] / (level * s.weekday[wd[i]])));
    }
    // A month is ~7 salary-week days, ~17 mid-month days, ~6 month-end days.
    const pMean = (7 * s.phase[0] + 17 * s.phase[1] + 6 * s.phase[2]) / 30;
    s.phase = s.phase.map((x) => x / pMean);
    level = mean(days.map((_, i) => sales[i] / (s.weekday[wd[i]] * s.phase[ph[i]] * festOf(i))));
  }
  return s;
}

/** Days from `from` (inclusive), `count` of them. */
export const dayList = (from: string, count: number) => Array.from({ length: count }, (_, i) => addDays(from, i));

// The shop runs on India time. Timestamps are stored in UTC; day and month boundaries
// ("aaj", "is mahine") are computed in Asia/Kolkata (UTC+5:30, no daylight saving).

const IST_OFFSET_MS = 330 * 60_000;

/**
 * The app's "now". Normally the real time. Set DEMO_NOW (an ISO time, e.g. 2026-11-30T11:30:00+05:30)
 * to pin the clock, so a demo database reset with the same `--at` shows the same numbers on every
 * machine and every day: video, deck and live site stay identical.
 */
export function clockNow(): Date {
  const pinned = typeof process === "undefined" ? undefined : process.env.DEMO_NOW;
  const at = pinned ? Date.parse(pinned) : NaN;
  return Number.isNaN(at) ? new Date() : new Date(at);
}

/** "YYYY-MM-DD" of the given instant in India. */
export function istDate(at: Date = clockNow()): string {
  return new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** The UTC instant when the given India calendar day ("YYYY-MM-DD") starts. */
export function istDayStart(day: string): Date {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) - IST_OFFSET_MS);
}

/** An instant on an India calendar day at a given local hour and minute. */
export function istAt(day: string, hour: number, minute = 0): Date {
  return new Date(istDayStart(day).getTime() + (hour * 60 + minute) * 60_000);
}

/** Adds whole days to a "YYYY-MM-DD" string. */
export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** Adds whole months to a "YYYY-MM-DD" string, keeping the day (clamped to the month's end). */
export function addMonths(day: string, months: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return `${first.getUTCFullYear()}-${String(first.getUTCMonth() + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/** Days in the month of a "YYYY-MM-DD" string. */
export function daysInMonth(day: string): number {
  const [y, m] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** [start, end) of India-time ranges, for queries. */
export function istRange(kind: "today" | "yesterday" | "week" | "month" | "last_month", now: Date = clockNow()) {
  const today = istDate(now);
  const [y, m] = today.split("-").map(Number);
  const monthStart = `${y}-${String(m).padStart(2, "0")}-01`;
  switch (kind) {
    case "today":
      return { start: istDayStart(today), end: istDayStart(addDays(today, 1)) };
    case "yesterday":
      return { start: istDayStart(addDays(today, -1)), end: istDayStart(today) };
    case "week": {
      // Week starts on Monday.
      const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
      return { start: istDayStart(addDays(today, -weekday)), end: istDayStart(addDays(today, 1)) };
    }
    case "month":
      return { start: istDayStart(monthStart), end: istDayStart(addDays(today, 1)) };
    case "last_month": {
      const prev = m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, "0")}-01`;
      return { start: istDayStart(prev), end: istDayStart(monthStart) };
    }
  }
}

"use client";

import Link from "next/link";
import { useState } from "react";
import { formatINR, formatShortDate, formatWeekday } from "@/lib/format";
import { useI18n } from "@/lib/i18n/client";

type Day = { day: string; totalPaise: number; bills: number };

// India-date strings ("2026-11-28") read as noon IST so every formatter lands on the same date.
const at = (day: string) => new Date(`${day}T12:00:00+05:30`);
/** Mon / सोम: the language's own short weekday (slicing a Devanagari name would split letters). */
const shortWeekday = (day: string, locale: "en" | "hi") => new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", { weekday: "short", timeZone: "Asia/Kolkata" }).format(at(day));

/** Single-series bar chart of daily sales. Each bar opens that day's report. */
export default function SalesChart({ days, selected }: { days: Day[]; selected: string }) {
  const { t, locale } = useI18n();
  const [asTable, setAsTable] = useState(false);
  const max = Math.max(...days.map((d) => d.totalPaise), 1);
  // A round gridline step in rupees (₹2,000 / ₹5,000 / …) so the scale reads at a glance.
  const step = [1000, 2000, 2500, 5000, 10000, 20000, 50000].map((r) => r * 100).find((s) => max / s <= 4) ?? max / 4;
  const top = Math.ceil(max / step) * step;
  const lines = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const avg = days.reduce((s, d) => s + d.totalPaise, 0) / Math.max(days.length, 1);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">{t("Daily sales, last {n} days", { n: days.length })}</h2>
          <p className="text-base text-muted">
            {t("Average {amount} a day. Tap a bar to see that day.", { amount: formatINR(Math.round(avg)) })}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setAsTable((v) => !v)}
          className="min-h-12 rounded-xl border border-line bg-card px-4 text-base font-semibold hover:border-brand"
        >
          {asTable ? t("Show as chart") : t("Show as table")}
        </button>
      </div>

      {asTable ? (
        <div className="max-h-96 overflow-y-auto rounded-xl border border-line">
          <table className="w-full text-left">
            <thead className="sticky top-0 bg-page">
              <tr className="text-base text-muted">
                <th className="px-4 py-2 font-semibold">{t("Date")}</th>
                <th className="px-4 py-2 text-right font-semibold">{t("Bills")}</th>
                <th className="px-4 py-2 text-right font-semibold">{t("Sales")}</th>
              </tr>
            </thead>
            <tbody>
              {[...days].reverse().map((d) => (
                <tr key={d.day} className={`border-t border-line ${d.day === selected ? "bg-brand-soft/60" : ""}`}>
                  <td className="px-4 py-2">
                    <Link href={`/sales?day=${d.day}`} className="font-medium text-brand-dark hover:underline">
                      {shortWeekday(d.day, locale)}, {formatShortDate(at(d.day), locale)}
                    </Link>
                  </td>
                  <td className="num px-4 py-2 text-right">{d.bills}</td>
                  <td className="num px-4 py-2 text-right font-semibold">{formatINR(d.totalPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex gap-2">
          {/* Y axis labels */}
          <div className="relative h-56 w-14 shrink-0 text-right text-sm text-faint" aria-hidden="true">
            {lines.map((v) => (
              <span key={v} className="num absolute right-0" style={{ bottom: `${(v / top) * 100}%`, transform: "translateY(50%)" }}>
                {v === 0 ? "0" : `₹${Math.round(v / 100 / 1000)}k`}
              </span>
            ))}
          </div>
          <div className="min-w-0 flex-1">
            <div className="relative h-56">
              {lines.map((v) => (
                <div key={v} aria-hidden="true" className="absolute inset-x-0 border-t border-line" style={{ bottom: `${(v / top) * 100}%` }} />
              ))}
              <ol className="absolute inset-0 flex items-end gap-[2px]" aria-label={t("Daily sales")}>
                {days.map((d) => {
                  const isSel = d.day === selected;
                  const label = t("{date}: {amount} from {n} bills", { date: `${formatWeekday(at(d.day), locale)}, ${formatShortDate(at(d.day), locale)}`, amount: formatINR(d.totalPaise), n: d.bills });
                  return (
                    <li key={d.day} className="group relative flex h-full min-w-0 flex-1 items-end">
                      <Link href={`/sales?day=${d.day}`} aria-label={label} aria-current={isSel ? "date" : undefined} className="flex h-full w-full items-end justify-center rounded-t-md hover:bg-page focus-visible:bg-page">
                        <span
                          className={`block w-full max-w-6 rounded-t-[4px] transition-colors ${isSel ? "bg-brand-dark" : "bg-brand group-hover:bg-brand-dark"}`}
                          style={{ height: `${Math.max((d.totalPaise / top) * 100, d.totalPaise > 0 ? 1 : 0)}%` }}
                        />
                      </Link>
                      <span
                        role="tooltip"
                        className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 hidden w-max -translate-x-1/2 rounded-lg border border-line bg-card px-3 py-2 text-sm shadow-lg group-hover:block group-focus-within:block"
                      >
                        <span className="block font-semibold">
                          {shortWeekday(d.day, locale)}, {formatShortDate(at(d.day), locale)}
                        </span>
                        <span className="num block text-base font-bold">{formatINR(d.totalPaise)}</span>
                        <span className="block text-muted">{t("{n} bills", { n: d.bills })}</span>
                      </span>
                    </li>
                  );
                })}
              </ol>
            </div>
            {/* X axis: a date under roughly every week, plus the last day. */}
            <div className="mt-2 flex gap-[2px] text-sm text-faint" aria-hidden="true">
              {days.map((d, i) => (
                <span key={d.day} className="relative min-w-0 flex-1 text-center">
                  {((i % 7 === 0 && days.length - 1 - i >= 4) || i === days.length - 1) && <span className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap">{formatShortDate(at(d.day), locale)}</span>}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

import { compact, inr } from "@/lib/engine/fmt";
import { formatShortDate } from "@/lib/format";
import type { Locale, T } from "@/lib/i18n/core";

/**
 * Cash balance over the coming days: likely path (line) inside the 80% range (band), with the
 * days when running out of cash is a real risk shaded red. Pure SVG, rendered on the server.
 */
export default function CashFan({ p10, p50, p90, p_short, dates, now, t, locale }: { p10: number[]; p50: number[]; p90: number[]; p_short: number[]; dates: string[]; now: number; t: T; locale: Locale }) {
  const W = 720, H = 260, L = 56, R = 12, T = 12, B = 30;
  const n = p50.length;
  const all = [...p10, ...p90, now, 0];
  const lo = Math.min(...all), hi = Math.max(...all), pad = (hi - lo) * 0.08 || 1;
  const x = (i: number) => L + (i / Math.max(n - 1, 1)) * (W - L - R);
  const y = (v: number) => T + (1 - (v - lo + pad) / (hi - lo + 2 * pad)) * (H - T - B);
  const line = (a: number[]) => a.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const band = `${line(p90)} ${p10.map((_, i) => `L${x(n - 1 - i).toFixed(1)},${y(p10[n - 1 - i]).toFixed(1)}`).join(" ")} Z`;
  const ticks = [lo, (lo + hi) / 2, hi];
  const xt = [0, Math.floor(n / 3), Math.floor((2 * n) / 3), n - 1];
  const w = (W - L - R) / Math.max(n - 1, 1);
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={t("Cash forecast: likely {likely} in {n} days, bad case {bad}", { likely: inr(p50[n - 1]), n, bad: inr(p10[n - 1]) })}>
        {p_short.map((p, i) => p > 0.2 && <rect key={i} x={x(i) - w / 2} y={T} width={w} height={H - T - B} style={{ fill: "var(--color-danger-soft)" }} />)}
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={L} x2={W - R} y1={y(tick)} y2={y(tick)} style={{ stroke: "var(--color-line)" }} />
            <text x={L - 6} y={y(tick) + 4} textAnchor="end" fontSize="12" style={{ fill: "var(--color-faint)" }}>{compact(tick, locale)}</text>
          </g>
        ))}
        {lo < 0 && <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} strokeDasharray="5 4" strokeWidth={1.5} style={{ stroke: "var(--color-danger)" }} />}
        <path d={band} style={{ fill: "var(--color-brand-soft)" }} />
        <path d={line(p50)} fill="none" strokeWidth={3} strokeLinejoin="round" style={{ stroke: "var(--color-brand)" }} />
        {xt.map((i) => (
          <text key={i} x={x(i)} y={H - 8} textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"} fontSize="12" style={{ fill: "var(--color-faint)" }}>
            {i === 0 ? t("Today") : formatShortDate(`${dates[i]}T12:00:00+05:30`, locale)}
          </text>
        ))}
      </svg>
      <figcaption className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
        <span className="flex items-center gap-1.5"><i className="inline-block h-1 w-5 rounded bg-brand" /> {t("Likely")}</span>
        <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-5 rounded bg-brand-soft" /> {t("80% range (bad case to good case)")}</span>
        <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-5 rounded bg-danger-soft" /> {t("Cash may run out")}</span>
      </figcaption>
    </figure>
  );
}

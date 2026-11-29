"use client";

import { useEffect, useRef, useState } from "react";
import { formatRs as plainRs } from "@/lib/format";

const formatRs = (paise: number) => (paise < 0 ? `−${plainRs(-paise)}` : plainRs(paise));

export type CashPoint = {
  /** Short axis label ("Now", "Sun 29"). */
  label: string;
  /** Full label for the tooltip ("Sunday, 29 Nov"). */
  title: string;
  expectedPaise: number;
  lowPaise: number;
  /** What leaves that day ("Rent ₹11,000"). */
  events: string[];
};

const M = { l: 52, r: 12, t: 18, b: 30 };

/** ₹32k, ₹1.2L: short amounts for the axis. */
function compact(paise: number) {
  const rs = paise / 100;
  const sign = rs < 0 ? "−" : "";
  const a = Math.abs(rs);
  if (a >= 100_000) return `${sign}₹${(a / 100_000).toFixed(a >= 1_000_000 ? 0 : 1)}L`;
  if (a >= 1000) return `${sign}₹${Math.round(a / 1000)}k`;
  return `${sign}₹${Math.round(a)}`;
}

function niceStep(range: number) {
  const raw = range / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
}

/**
 * Cash in drawer + bank each night: the expected line, a pessimistic dashed line, and the safety
 * cushion. Hover, tap or use the arrow keys to read a day; the table view has every number.
 */
const DEFAULT_LABELS = { main: "Expected", second: "If sales are slow and udhaar comes late", mainShort: "expected", secondShort: "if slow" };

export function CashChart({ points, bufferPaise, labels = DEFAULT_LABELS }: { points: CashPoint[]; bufferPaise: number; labels?: typeof DEFAULT_LABELS }) {
  const [active, setActive] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  // Draw at the real width, so text stays readable on a phone instead of shrinking with the chart.
  const [W, setW] = useState(720);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = W < 520 ? 230 : 280;

  const values = points.flatMap((p) => [p.expectedPaise, p.lowPaise]).concat(bufferPaise, 0);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const step = niceStep(max - min || 1);
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = lo; v <= hi + 1; v += step) ticks.push(v);

  const x = (i: number) => M.l + (i * (W - M.l - M.r)) / Math.max(1, points.length - 1);
  const y = (v: number) => M.t + ((hi - v) * (H - M.t - M.b)) / (hi - lo || 1);
  const path = (key: "expectedPaise" | "lowPaise") => points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[key]).toFixed(1)}`).join("");
  const fit = Math.max(2, Math.floor((W - M.l - M.r) / 58));
  const every = [1, 2, 3, 5, 7, 10].find((k) => Math.ceil(points.length / k) <= fit) ?? 10;
  const crunch = points.findIndex((p, i) => i > 0 && p.expectedPaise < bufferPaise);

  const pick = (clientX: number) => {
    const box = svgRef.current?.getBoundingClientRect();
    if (!box) return;
    const px = ((clientX - box.left) / box.width) * W;
    const i = Math.round(((px - M.l) / (W - M.l - M.r)) * (points.length - 1));
    setActive(Math.max(0, Math.min(points.length - 1, i)));
  };
  const a = active === null ? null : points[active];
  const leftPct = active === null ? 0 : (x(active) / W) * 100;

  return (
    <div>
      <ul className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-base text-muted" aria-label="Legend">
        <li className="flex items-center gap-2">
          <svg width="24" height="8" aria-hidden="true"><line x1="0" y1="4" x2="24" y2="4" stroke="var(--color-brand)" strokeWidth="2.5" /></svg>
          {labels.main}
        </li>
        <li className="flex items-center gap-2">
          <svg width="24" height="8" aria-hidden="true"><line x1="0" y1="4" x2="24" y2="4" stroke="var(--color-warn-mark)" strokeWidth="2.5" strokeDasharray="5 4" /></svg>
          {labels.second}
        </li>
        <li className="flex items-center gap-2">
          <svg width="24" height="8" aria-hidden="true"><line x1="0" y1="4" x2="24" y2="4" stroke="var(--color-faint)" strokeWidth="1.5" strokeDasharray="2 3" /></svg>
          Safety cushion ({formatRs(bufferPaise)})
        </li>
      </ul>
      <div className="relative" ref={boxRef}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          className="h-auto w-full touch-pan-y select-none outline-none focus-visible:ring-2 focus-visible:ring-brand"
          role="img"
          aria-label={`Cash each night for the next ${points.length - 1} days. Lowest: ${formatRs(Math.min(...points.map((p) => p.expectedPaise)))}.`}
          tabIndex={0}
          onPointerMove={(e) => pick(e.clientX)}
          onPointerDown={(e) => pick(e.clientX)}
          onPointerLeave={(e) => e.pointerType === "mouse" && setActive(null)}
          onBlur={() => setActive(null)}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight") setActive((i) => Math.min(points.length - 1, (i ?? -1) + 1));
            else if (e.key === "ArrowLeft") setActive((i) => Math.max(0, (i ?? 1) - 1));
            else if (e.key === "Escape") setActive(null);
            else return;
            e.preventDefault();
          }}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={M.l} x2={W - M.r} y1={y(t)} y2={y(t)} stroke="var(--color-line)" strokeWidth={t === 0 ? 1.5 : 1} />
              <text x={M.l - 8} y={y(t) + 4} textAnchor="end" fontSize="13" fill="var(--color-faint)" className="num">
                {compact(t)}
              </text>
            </g>
          ))}
          {points.map((p, i) =>
            i === points.length - 1 || (i % every === 0 && points.length - 1 - i >= every) ? (
              <text key={p.label + i} x={x(i)} y={H - 10} textAnchor={i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"} fontSize="13" fill="var(--color-faint)">
                {p.label}
              </text>
            ) : null,
          )}
          <line x1={M.l} x2={W - M.r} y1={y(bufferPaise)} y2={y(bufferPaise)} stroke="var(--color-faint)" strokeWidth="1.5" strokeDasharray="2 3" />
          <path d={path("lowPaise")} fill="none" stroke="var(--color-warn-mark)" strokeWidth="2" strokeDasharray="6 5" strokeLinejoin="round" />
          <path d={path("expectedPaise")} fill="none" stroke="var(--color-brand)" strokeWidth="2.5" strokeLinejoin="round" />
          {crunch > 0 && (
            <g>
              <circle cx={x(crunch)} cy={y(points[crunch].expectedPaise)} r="7" fill="var(--color-danger)" stroke="var(--color-card)" strokeWidth="2" />
              <text x={x(crunch)} y={y(points[crunch].expectedPaise) - 12} textAnchor={crunch > points.length - 3 ? "end" : "middle"} fontSize="13" fontWeight="700" fill="var(--color-danger)">
                Below cushion
              </text>
            </g>
          )}
          {active !== null && (
            <g pointerEvents="none">
              <line x1={x(active)} x2={x(active)} y1={M.t} y2={H - M.b} stroke="var(--color-muted)" strokeWidth="1" />
              <circle cx={x(active)} cy={y(points[active].lowPaise)} r="5" fill="var(--color-warn-mark)" stroke="var(--color-card)" strokeWidth="2" />
              <circle cx={x(active)} cy={y(points[active].expectedPaise)} r="5" fill="var(--color-brand)" stroke="var(--color-card)" strokeWidth="2" />
            </g>
          )}
        </svg>
        {a && (
          <div
            role="status"
            className="pointer-events-none absolute top-2 z-10 w-64 rounded-xl border border-line bg-card p-3 text-sm shadow-lg"
            style={{ left: `clamp(0px, calc(${leftPct}% - 8rem), calc(100% - 16rem))` }}
          >
            <p className="font-semibold text-muted">{a.title}</p>
            <p className="mt-1 flex items-center gap-2">
              <svg width="16" height="6" aria-hidden="true"><line x1="0" y1="3" x2="16" y2="3" stroke="var(--color-brand)" strokeWidth="2.5" /></svg>
              <b className="num text-lg text-ink">{formatRs(a.expectedPaise)}</b>
              <span className="text-muted">{labels.mainShort}</span>
            </p>
            <p className="flex items-center gap-2">
              <svg width="16" height="6" aria-hidden="true"><line x1="0" y1="3" x2="16" y2="3" stroke="var(--color-warn-mark)" strokeWidth="2.5" strokeDasharray="4 3" /></svg>
              <b className="num text-ink">{formatRs(a.lowPaise)}</b>
              <span className="text-muted">{labels.secondShort}</span>
            </p>
            {a.events.length > 0 && (
              <ul className="mt-2 border-t border-line pt-2 text-muted">
                {a.events.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
      <details className="mt-3">
        <summary className="flex min-h-12 cursor-pointer items-center text-base font-semibold text-brand-dark">Show as table</summary>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-base">
            <thead className="text-sm text-muted">
              <tr>
                <th className="py-2 pr-3 font-semibold">Day</th>
                <th className="py-2 pr-3 text-right font-semibold capitalize">{labels.mainShort}</th>
                <th className="py-2 pr-3 text-right font-semibold capitalize">{labels.secondShort}</th>
                <th className="py-2 font-semibold">Payments</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {points.map((p, i) => (
                <tr key={p.label + i}>
                  <td className="py-2 pr-3 whitespace-nowrap">{p.title}</td>
                  <td className={`num py-2 pr-3 text-right ${p.expectedPaise < bufferPaise ? "font-bold text-danger" : ""}`}>{formatRs(p.expectedPaise)}</td>
                  <td className="num py-2 pr-3 text-right">{formatRs(p.lowPaise)}</td>
                  <td className="py-2 text-muted">{p.events.join(", ") || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

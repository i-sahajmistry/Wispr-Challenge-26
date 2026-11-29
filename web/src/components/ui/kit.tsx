// Shared building blocks for the daylight theme: big type, big targets, labelled icons.
import Link from "next/link";
import Tx from "@/components/ui/Tx";

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-2xl border border-line bg-card p-4 shadow-sm sm:p-6 ${className}`}>{children}</section>;
}

export function PageTitle({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <h1 className="text-2xl font-bold leading-tight sm:text-[32px]">{title}</h1>
      {subtitle && <p className="text-muted">{subtitle}</p>}
    </div>
  );
}

const TONES = {
  green: "bg-brand-soft text-brand-dark",
  amber: "bg-warn-soft text-warn",
  red: "bg-danger-soft text-danger",
  blue: "bg-info-soft text-sky-800",
  gray: "bg-page text-muted",
} as const;
export type Tone = keyof typeof TONES;

/**
 * A big KPI card: icon + label + large figure + optional note. It sizes itself by its own width
 * (a container query), not the screen's: in a narrow cell (two per row on a phone, four per row
 * beside the desktop menu) the icon sits above a smaller figure; in a wide cell it sits beside the
 * full-size figure. Figures never break across lines.
 */
export function StatCard(props: { icon: React.ReactNode; label: string; value: string; note?: React.ReactNode; tone?: Tone; href?: string }) {
  const body = (
    <div className="@container h-full rounded-2xl border border-line bg-card shadow-sm">
      <div className="flex h-full flex-col items-start gap-2 p-3.5 @min-[17rem]:flex-row @min-[17rem]:gap-4 @min-[17rem]:p-5">
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl [&_svg]:size-6 @min-[17rem]:h-14 @min-[17rem]:w-14 @min-[17rem]:rounded-2xl @min-[17rem]:[&_svg]:size-[30px] ${TONES[props.tone ?? "green"]}`}>{props.icon}</span>
        <div className="min-w-0 max-w-full">
          <p className="text-sm font-medium leading-snug text-muted @min-[12rem]:text-base">{props.label}</p>
          <p className="num whitespace-nowrap text-[22px] font-bold leading-tight @min-[12rem]:text-[26px] @min-[19rem]:text-[30px]">{props.value}</p>
          {props.note && <div className="mt-1 text-sm leading-snug text-muted @min-[12rem]:text-base">{props.note}</div>}
        </div>
      </div>
    </div>
  );
  return props.href ? (
    <Link href={props.href} className="block rounded-2xl hover:-translate-y-0.5 hover:shadow-md transition">
      {body}
    </Link>
  ) : (
    body
  );
}

export function Badge({ tone = "gray", children }: { tone?: Tone; children: React.ReactNode }) {
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-3 py-1 text-sm font-semibold ${TONES[tone]}`}>{children}</span>;
}

/** Section heading inside a card, with an optional "View all" link. */
export function CardHeader({ icon, title, href, linkLabel }: { icon?: React.ReactNode; title: string; href?: string; linkLabel?: string }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 className="flex min-w-0 items-center gap-2 text-xl font-bold [&>svg]:shrink-0">
        {icon}
        {title}
      </h2>
      {href && (
        <Link href={href} className="flex min-h-12 shrink-0 items-center rounded-lg px-2 text-base font-semibold text-brand-dark hover:underline">
          {linkLabel ?? <Tx k="View all" />} →
        </Link>
      )}
    </div>
  );
}

export function Skeleton({ className = "h-24" }: { className?: string }) {
  return <div className={`animate-pulse rounded-2xl bg-line/60 ${className}`} aria-hidden="true" />;
}

export function EmptyState({ title, action }: { title: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-line p-8 text-center">
      <p className="text-lg text-muted">{title}</p>
      {action}
    </div>
  );
}

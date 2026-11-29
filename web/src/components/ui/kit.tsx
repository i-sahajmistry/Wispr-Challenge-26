// Shared building blocks for the daylight theme: big type, big targets, labelled icons.
import Link from "next/link";
import Tx from "@/components/ui/Tx";

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-2xl border border-line bg-card p-5 shadow-sm sm:p-6 ${className}`}>{children}</section>;
}

export function PageTitle({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <h1 className="text-[28px] font-bold leading-tight sm:text-[32px]">{title}</h1>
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

/** A big KPI card: icon + label + large figure + optional note. */
export function StatCard(props: { icon: React.ReactNode; label: string; value: string; note?: React.ReactNode; tone?: Tone; href?: string }) {
  const body = (
    <div className="flex h-full items-start gap-4 rounded-2xl border border-line bg-card p-5 shadow-sm">
      <span className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl ${TONES[props.tone ?? "green"]}`}>{props.icon}</span>
      <div className="min-w-0">
        <p className="text-base font-medium text-muted">{props.label}</p>
        <p className="num text-[30px] font-bold leading-tight">{props.value}</p>
        {props.note && <div className="mt-1 text-base text-muted">{props.note}</div>}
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
  return <span className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-sm font-semibold ${TONES[tone]}`}>{children}</span>;
}

/** Section heading inside a card, with an optional "View all" link. */
export function CardHeader({ icon, title, href, linkLabel }: { icon?: React.ReactNode; title: string; href?: string; linkLabel?: string }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 className="flex items-center gap-2 text-xl font-bold">
        {icon}
        {title}
      </h2>
      {href && (
        <Link href={href} className="flex min-h-12 items-center rounded-lg px-2 text-base font-semibold text-brand-dark hover:underline">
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

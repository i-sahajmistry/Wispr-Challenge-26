import Link from "next/link";
import { connection } from "next/server";
import { attempt, getScore } from "@/lib/engine/advice";
import { pct } from "@/lib/engine/fmt";
import { getI18n } from "@/lib/i18n/server";

const ring = (s: number) => (s >= 70 ? "border-emerald-400 text-emerald-300" : s >= 40 ? "border-amber-400 text-amber-300" : "border-red-400 text-red-300");
const chipTone = (s: number) => (s >= 70 ? "bg-brand-soft text-brand-dark" : s >= 40 ? "bg-warn-soft text-warn" : "bg-danger-soft text-danger");

/**
 * The survival score from the Monte Carlo, on every screen: a card in the desktop menu, a chip in
 * the phone top bar. Nothing shows while the shop is too new to score.
 */
export default async function ScoreBadge({ variant }: { variant: "sidebar" | "chip" }) {
  await connection();
  const { t } = await getI18n();
  const r = await attempt(getScore());
  if (!r.ok) return null;
  const { score, p_cashout } = r.data;
  if (variant === "chip") {
    return (
      <Link href="/forecast" aria-label={t("Survival score {score} of 100", { score })} className={`num flex h-9 shrink-0 items-center gap-1 rounded-full px-2.5 text-sm font-bold sm:h-10 sm:px-3 sm:text-base ${chipTone(score)}`}>
        {score}
        <span className="hidden text-xs font-semibold opacity-80 min-[420px]:inline">/100</span>
      </Link>
    );
  }
  return (
    <Link href="/forecast" className="mb-4 flex items-center gap-3 rounded-xl bg-white/5 p-3 ring-1 ring-white/10 transition hover:bg-white/10">
      <span className={`num flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-full border-4 ${ring(score)}`}>
        <span className="text-xl font-extrabold leading-none">{score}</span>
        <span className="text-[10px] text-slate-400">/100</span>
      </span>
      <span className="min-w-0">
        <span className="block text-base font-bold text-white">{t("Survival score")}</span>
        <span className="block text-sm leading-snug text-slate-400">{t("{cashout} chance cash runs out this month", { cashout: pct(p_cashout) })}</span>
      </span>
    </Link>
  );
}

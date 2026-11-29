import Link from "next/link";
import { connection } from "next/server";
import EngineOffline from "@/components/engine/EngineOffline";
import { AlertIcon, CartIcon, ChartIcon, CheckIcon, TruckIcon, UsersIcon, WalletIcon } from "@/components/ui/icons";
import { Badge, Card, CardHeader, type Tone } from "@/components/ui/kit";
import { inr, pct } from "@/lib/engine/fmt";
import { attempt, getBriefing, type Action } from "@/lib/engine/advice";
import { getI18n } from "@/lib/i18n/server";

// i18n keys: Urgent, Important, Opportunity and the LINK texts below are in lib/i18n/hi/shell.ts
const TONE: Record<Action["priority"], Tone> = { high: "red", medium: "amber", opportunity: "green" };
const LABEL: Record<Action["priority"], string> = { high: "Urgent", medium: "Important", opportunity: "Opportunity" };
const LINK: Record<string, { href: string; text: string }> = {
  cash: { href: "/forecast", text: "See the cash forecast" },
  collect: { href: "/customers", text: "Open customer credit" },
  buy: { href: "/plan", text: "See the full basket" },
  overstock: { href: "/inventory", text: "Open stock" },
  stockout: { href: "/plan", text: "Plan the purchase" },
  withdraw: { href: "/simulate?s=withdraw", text: "Check a withdrawal" },
};
const ICON: Record<string, typeof ChartIcon> = { cash: AlertIcon, collect: UsersIcon, buy: CartIcon, overstock: TruckIcon, stockout: CartIcon, withdraw: WalletIcon };

/** The morning briefing from the decision engine: survival score and the few things to do today, with the rupees at stake. */
export default async function Briefing() {
  await connection();
  const { t } = await getI18n();
  const r = await attempt(getBriefing());
  if (!r.ok) return <EngineOffline message={r.error} />;
  const { score, actions } = r.data;
  const tone = score.score >= 70 ? "text-brand-dark" : score.score >= 40 ? "text-warn" : "text-danger";
  return (
    <section aria-label={t("Today's briefing")} className="flex flex-col gap-4">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_2fr]">
        <Card className="flex items-center gap-5">
          <div className={`num flex h-28 w-28 shrink-0 flex-col items-center justify-center rounded-full border-8 ${score.score >= 70 ? "border-brand" : score.score >= 40 ? "border-warn-mark" : "border-danger"}`}>
            <span className={`text-4xl font-extrabold leading-none ${tone}`}>{score.score}</span>
            <span className="text-xs text-muted">{t("of 100")}</span>
          </div>
          <div>
            <h2 className="text-xl font-bold">{t("Survival score")}</h2>
            <p className="text-base text-muted">
              {t("{cashout} chance cash dips below zero this month; {stockout} chance a top seller runs out this week. You can safely take out {amount}.", { cashout: pct(score.p_cashout), stockout: pct(score.p_stockout_top5), amount: inr(score.safe_withdrawal) })}
            </p>
            <Link href="/forecast" className="mt-1 inline-flex min-h-12 items-center text-base font-semibold text-brand-dark hover:underline">{t("30-day forecast")} →</Link>
          </div>
        </Card>
        <Card>
          <CardHeader icon={<CheckIcon size={26} />} title={t("What to do today")} />
          <ul className="divide-y divide-line">
            {actions.map((a, i) => {
              const Ico = ICON[a.kind] ?? ChartIcon, link = LINK[a.kind];
              return (
                <li key={i} className="flex items-start gap-3 py-3">
                  <span className="mt-1 text-muted"><Ico size={24} /></span>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-lg font-bold">{a.title} <Badge tone={TONE[a.priority]}>{t(LABEL[a.priority])}</Badge></p>
                    <p className="text-base text-muted">{a.detail}</p>
                    {link && <Link href={link.href} className="inline-flex min-h-10 items-center text-base font-semibold text-brand-dark hover:underline">{t(link.text)} →</Link>}
                  </div>
                  <span className="num shrink-0 text-lg font-bold">{inr(a.impact)}</span>
                </li>
              );
            })}
          </ul>
        </Card>
      </div>
    </section>
  );
}

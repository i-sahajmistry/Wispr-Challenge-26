import { connection } from "next/server";
import ActionList from "@/components/engine/ActionList";
import EngineOffline from "@/components/engine/EngineOffline";
import { CheckIcon } from "@/components/ui/icons";
import { Card, CardHeader, type Tone } from "@/components/ui/kit";
import { inr } from "@/lib/engine/fmt";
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

/** The morning briefing from the decision engine: the things to do today, with the rupees at stake. The survival score lives in the menu. */
export default async function Briefing() {
  await connection();
  const { t } = await getI18n();
  const r = await attempt(getBriefing());
  if (!r.ok) return <EngineOffline message={r.error} />;
  const rows = r.data.actions.map((a) => {
    const link = LINK[a.kind];
    return {
      kind: a.kind,
      title: a.title,
      detail: a.detail,
      impact: inr(a.impact),
      tone: TONE[a.priority],
      label: t(LABEL[a.priority]),
      link: link && { href: link.href, text: t(link.text) },
    };
  });
  return (
    <Card>
      <CardHeader icon={<CheckIcon size={26} />} title={t("What to do today")} />
      <ActionList actions={rows} />
    </Card>
  );
}

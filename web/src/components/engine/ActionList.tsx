"use client";

import Link from "next/link";
import { useState } from "react";
import { AlertIcon, CartIcon, ChartIcon, TruckIcon, UsersIcon, WalletIcon } from "@/components/ui/icons";
import { Badge, type Tone } from "@/components/ui/kit";
import { useI18n } from "@/lib/i18n/client";

export type ActionRow = { kind: string; title: string; detail: string; impact: string; tone: Tone; label: string; link?: { href: string; text: string } };

const ICON: Record<string, typeof ChartIcon> = { cash: AlertIcon, collect: UsersIcon, buy: CartIcon, overstock: TruckIcon, stockout: CartIcon, withdraw: WalletIcon };
/** How many actions show before "Show all". */
const FIRST = 3;

/** Today's actions, most valuable first: the top few, and the rest on the same page behind one tap. */
export default function ActionList({ actions }: { actions: ActionRow[] }) {
  const { t } = useI18n();
  const [all, setAll] = useState(false);
  const shown = all ? actions : actions.slice(0, FIRST);
  const more = actions.length - FIRST;
  return (
    <>
      <ul className="divide-y divide-line">
        {shown.map((a, i) => {
          const Ico = ICON[a.kind] ?? ChartIcon;
          return (
            <li key={i} className="flex items-start gap-3 py-3">
              <span className="mt-1 hidden text-muted sm:block"><Ico size={24} /></span>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-base font-bold leading-snug sm:text-lg">{a.title} <Badge tone={a.tone}>{a.label}</Badge></p>
                <p className="mt-0.5 text-sm text-muted sm:text-base">{a.detail}</p>
                {a.link && <Link href={a.link.href} className="inline-flex min-h-10 items-center text-base font-semibold text-brand-dark hover:underline">{a.link.text} →</Link>}
              </div>
              <span className="num shrink-0 text-base font-bold sm:text-lg">{a.impact}</span>
            </li>
          );
        })}
      </ul>
      {more > 0 && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll((v) => !v)}
          className="mt-2 min-h-12 w-full rounded-xl border border-line bg-card px-4 text-base font-semibold text-brand-dark hover:border-brand"
        >
          {all ? t("Show fewer") : more === 1 ? t("Show 1 more") : t("Show {n} more", { n: more })}
        </button>
      )}
    </>
  );
}

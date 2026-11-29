"use client";

import Link from "next/link";
import { AlertIcon, CartIcon, ChartIcon, TruckIcon, UsersIcon, WalletIcon } from "@/components/ui/icons";
import { Badge, type Tone } from "@/components/ui/kit";
import ShowMoreList from "@/components/ui/ShowMoreList";

export type ActionRow = { kind: string; title: string; detail: string; impact: string; tone: Tone; label: string; link?: { href: string; text: string } };

const ICON: Record<string, typeof ChartIcon> = { cash: AlertIcon, collect: UsersIcon, buy: CartIcon, overstock: TruckIcon, stockout: CartIcon, withdraw: WalletIcon };
/** How many actions show before "Show more". */
const FIRST = 3;

/** Today's actions, most valuable first: the top few, and the rest on the same page behind one tap. */
export default function ActionList({ actions }: { actions: ActionRow[] }) {
  return (
    <ShowMoreList
      first={FIRST}
      itemClassName="flex items-start gap-3 py-3"
      rows={actions.map((a, i) => {
        const Ico = ICON[a.kind] ?? ChartIcon;
        return {
          key: String(i),
          node: (
            <>
              <span className="mt-1 hidden text-muted sm:block"><Ico size={24} /></span>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-base font-bold leading-snug sm:text-lg">{a.title} <Badge tone={a.tone}>{a.label}</Badge></p>
                <p className="mt-0.5 text-sm text-muted sm:text-base">{a.detail}</p>
                {a.link && <Link href={a.link.href} className="inline-flex min-h-10 items-center text-base font-semibold text-brand-dark hover:underline">{a.link.text} →</Link>}
              </div>
              <span className="num shrink-0 text-base font-bold sm:text-lg">{a.impact}</span>
            </>
          ),
        };
      })}
    />
  );
}

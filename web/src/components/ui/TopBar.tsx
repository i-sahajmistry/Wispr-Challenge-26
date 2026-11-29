"use client";

import Link from "next/link";
import { HelpIcon, MicIcon, StoreIcon } from "@/components/ui/icons";
import LanguageSwitch from "@/components/ui/LanguageSwitch";
import { useI18n } from "@/lib/i18n/client";

/** Phones only: the shop's name, survival score, language switch and two shortcuts. On desktop the sidebar does this job. */
export default function TopBar({ storeName, score }: { storeName: React.ReactNode; score?: React.ReactNode }) {
  const { t } = useI18n();
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-card/95 backdrop-blur lg:hidden">
      <div className="mx-auto flex min-h-14 w-full max-w-6xl items-center gap-2 px-3 py-2">
        <Link href="/" className="flex min-w-0 flex-1 items-center gap-2 font-bold text-ink">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-emerald-600 text-white">
            <StoreIcon size={22} />
          </span>
          <span className="min-w-0 truncate text-lg">{storeName}</span>
        </Link>
        {score}
        <LanguageSwitch />
        <Link href="/assistant?listen=1" aria-label={t("Speak")} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand text-white">
          <MicIcon size={22} />
        </Link>
        <Link href="/help" aria-label={t("Help")} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line text-ink">
          <HelpIcon size={22} />
        </Link>
      </div>
    </header>
  );
}

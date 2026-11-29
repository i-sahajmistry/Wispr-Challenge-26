"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { HelpIcon, StoreIcon } from "@/components/ui/icons";
import LanguageSwitch from "@/components/ui/LanguageSwitch";
import { useI18n } from "@/lib/i18n/client";

/**
 * Phones only: the shop's name, survival score, language switch and help. On desktop the sidebar
 * does this job. The mic lives in the Home mic box and the floating Speak button, not here, so the
 * shop name has room. Home shows the survival score as its own bar, so the chip is left out there.
 */
export default function TopBar({ storeName, score }: { storeName: React.ReactNode; score?: React.ReactNode }) {
  const { t } = useI18n();
  const home = usePathname() === "/";
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-card/95 backdrop-blur lg:hidden">
      <div className="mx-auto flex min-h-14 w-full max-w-6xl items-center gap-2 px-3 py-2">
        <Link href="/" className="flex min-w-0 flex-1 items-center gap-2 font-bold text-ink">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-emerald-600 text-white">
            <StoreIcon size={20} />
          </span>
          <span className="min-w-0 truncate text-base leading-tight sm:text-lg">{storeName}</span>
        </Link>
        {!home && score}
        <LanguageSwitch compact />
        <Link href="/help" aria-label={t("Help")} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-line text-ink">
          <HelpIcon size={20} />
        </Link>
      </div>
    </header>
  );
}

"use client";

import Link from "next/link";
import LanguageSwitch from "@/components/ui/LanguageSwitch";
import { MORE_ITEMS } from "@/components/ui/nav";
import { useI18n } from "@/lib/i18n/client";

export default function MoreList() {
  const { t } = useI18n();
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-[28px] font-bold leading-tight sm:text-[32px]">{t("More")}</h1>
        
      </div>
      <section aria-label={t("Language")} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-card p-4 shadow-sm">
        <span className="font-semibold">{t("Language")}</span>
        <LanguageSwitch />
      </section>
      <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card shadow-sm">
        {MORE_ITEMS.map((i) => (
          <li key={i.href}>
            <Link href={i.href} className="flex min-h-16 items-center gap-4 px-4 hover:bg-page">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-soft text-brand-dark">
                <i.icon size={24} />
              </span>
              <span>
                <span className="block font-semibold">{t(i.label)}</span>
                <span className="block text-base text-muted">{t(i.hint)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

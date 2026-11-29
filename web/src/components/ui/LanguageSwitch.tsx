"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { setLocaleAction } from "@/app/actions";
import { useI18n } from "@/lib/i18n/client";
import { LOCALES } from "@/lib/i18n/core";

/** Short labels for the phone top bar, where "English | हिन्दी" leaves no room for the shop name. */
const SHORT: Record<string, string> = { en: "EN", hi: "हिं" };

/** English | हिन्दी. Saves the choice in a cookie and re-renders every screen in that language. */
export default function LanguageSwitch({ dark = false, compact = false }: { dark?: boolean; compact?: boolean }) {
  const { locale, t } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div role="group" aria-label={t("Language")} className={`inline-flex shrink-0 rounded-xl p-1 ${dark ? "bg-white/10" : "bg-page border border-line"} ${pending ? "opacity-60" : ""}`}>
      {LOCALES.map((l) => {
        const on = l.code === locale;
        return (
          <button
            key={l.code}
            type="button"
            lang={l.code}
            aria-pressed={on}
            disabled={pending}
            onClick={() => start(async () => { await setLocaleAction(l.code); router.refresh(); })}
            aria-label={compact ? l.label : undefined}
            className={`rounded-lg text-base font-semibold transition ${compact ? "min-h-8 min-w-9 px-2" : "min-h-10 px-3"} ${on ? "bg-brand text-white shadow" : dark ? "text-slate-300 hover:text-white" : "text-muted hover:text-ink"}`}
          >
            {compact ? (SHORT[l.code] ?? l.label) : l.label}
          </button>
        );
      })}
    </div>
  );
}

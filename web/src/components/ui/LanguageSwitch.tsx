"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { setLocaleAction } from "@/app/actions";
import { useI18n } from "@/lib/i18n/client";
import { LOCALES } from "@/lib/i18n/core";

/** English | हिन्दी. Saves the choice in a cookie and re-renders every screen in that language. */
export default function LanguageSwitch({ dark = false }: { dark?: boolean }) {
  const { locale, t } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div role="group" aria-label={t("Language")} className={`inline-flex rounded-xl p-1 ${dark ? "bg-white/10" : "bg-page border border-line"} ${pending ? "opacity-60" : ""}`}>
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
            className={`min-h-10 rounded-lg px-3 text-base font-semibold transition ${on ? "bg-brand text-white shadow" : dark ? "text-slate-300 hover:text-white" : "text-muted hover:text-ink"}`}
          >
            {l.label}
          </button>
        );
      })}
    </div>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { capabilitiesFor } from "@/lib/examples";
import { getI18n } from "@/lib/i18n/server";
import { getExampleNames } from "@/lib/queries";
import { AlertIcon, BoxIcon, CartIcon, ChartIcon, CheckIcon, HelpIcon, MicIcon, MuteIcon, StopIcon, SunIcon, TrendIcon, UsersIcon, WalletIcon } from "@/components/ui/icons";
import { Card, PageTitle } from "@/components/ui/kit";

export const metadata: Metadata = { title: "Help · Dukaan CFO" };

const ICONS = [SunIcon, ChartIcon, WalletIcon, BoxIcon, CartIcon, AlertIcon, UsersIcon, TrendIcon];

export default function HelpPage() {
  return (
    <Suspense fallback={null}>
      <Help />
    </Suspense>
  );
}

async function Help() {
  await connection();
  const { t, locale } = await getI18n();
  const groups = capabilitiesFor(await getExampleNames(), locale).map((g, i) => ({ ...g, icon: ICONS[i] ?? MicIcon }));
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <PageTitle title={t("Help")} subtitle={t("Dukaan CFO keeps your shop's books and cash in order. Just speak.")} />

      <Card className="flex flex-col gap-4 md:flex-row md:items-center">
        <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-brand-soft text-brand-dark">
          <MicIcon size={36} />
        </span>
        <div className="flex-1">
          <h2 className="text-xl font-bold">{t("How to speak")}</h2>
          <ol className="mt-2 flex list-decimal flex-col gap-1 pl-6 text-lg">
            <li>{t("Tap the green mic button.")}</li>
            <li>{t("Speak in Hindi or English (Hinglish is fine), the way you normally talk.")}</li>
            <li>{t("Check what Dukaan CFO heard, then tap Confirm to save.")}</li>
          </ol>
          <ul className="mt-3 flex flex-col gap-2 text-base text-muted">
            <li className="flex items-start gap-2"><MicIcon size={20} className="mt-0.5 shrink-0" />{t("While it is recording, tap the mic to stop. While a reply is being read out, tap it to cut the reply off and speak your next command.")}</li>
            <li className="flex items-start gap-2"><StopIcon size={20} className="mt-0.5 shrink-0" />{t("Stop ends the conversation: the reply goes quiet and the mic stops listening. Saying “stop” or “bas” does the same.")}</li>
            <li className="flex items-start gap-2"><MuteIcon size={20} className="mt-0.5 shrink-0" />{t("Mute keeps the replies on screen but stops reading them out.")}</li>
          </ul>
        </div>
        <Link href="/assistant?listen=1" className="flex min-h-14 items-center justify-center gap-2 rounded-xl bg-brand px-6 text-lg font-bold text-white hover:bg-brand-dark">
          <MicIcon size={24} /> {t("Try it now")}
        </Link>
      </Card>

      <section id="voice" aria-label={t("Everything you can ask or say")} className="flex scroll-mt-24 flex-col gap-4">
        <h2 className="flex items-center gap-2 text-2xl font-bold"><HelpIcon size={28} className="text-brand-dark" />{t("Everything you can ask or say")}</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {groups.map((g) => (
            <Card key={g.title}>
              <h3 className="flex items-center gap-3 text-xl font-bold">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-page text-muted">
                  <g.icon size={28} />
                </span>
                {g.title}
              </h3>
              <p className="mt-2 text-base text-muted">{g.hint}</p>
              <p className="mt-3 text-base font-semibold text-muted">{t("Try saying:")}</p>
              <ul className="mt-2 flex flex-col gap-2">
                {g.say.map((s) => (
                  <li key={s}>
                    <Link href={`/assistant?q=${encodeURIComponent(s)}`} className="flex min-h-12 items-center rounded-xl border border-line px-4 text-lg hover:border-brand">
                      “{s}”
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      </section>

      <Card>
        <h2 className="text-xl font-bold">{t("Your data is safe")}</h2>
        <ul className="mt-3 flex flex-col gap-2 text-lg">
          {[
            t("Nothing is saved until you confirm it."),
            t("Voice recordings are not stored. Only the text of what you said is used."),
            t("Dukaan CFO will never ask for your OTP, bank details, passwords or Aadhaar number."),
          ].map((line) => (
            <li key={line} className="flex items-start gap-3">
              <CheckIcon size={24} className="mt-0.5 shrink-0 text-brand" />
              {line}
            </li>
          ))}
        </ul>
      </Card>
    </main>
  );
}

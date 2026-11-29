import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { examplesFor } from "@/lib/examples";
import { getI18n } from "@/lib/i18n/server";
import { getExampleNames } from "@/lib/queries";
import { BoxIcon, CartIcon, ChartIcon, CheckIcon, MicIcon, UsersIcon } from "@/components/ui/icons";
import { Card, PageTitle } from "@/components/ui/kit";

export const metadata: Metadata = { title: "Help · Dukaan CFO" };

const ICONS = [CartIcon, BoxIcon, UsersIcon, ChartIcon];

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
  const guides = examplesFor(await getExampleNames(), locale).guides.map((g, i) => ({ ...g, icon: ICONS[i] }));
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
            <li>{t("Speak in your own language, the way you normally talk.")}</li>
            <li>{t("Check what Dukaan CFO heard, then tap Confirm to save.")}</li>
          </ol>
        </div>
        <Link href="/assistant?listen=1" className="flex min-h-14 items-center justify-center gap-2 rounded-xl bg-brand px-6 text-lg font-bold text-white hover:bg-brand-dark">
          <MicIcon size={24} /> {t("Try it now")}
        </Link>
      </Card>

      <section aria-label={t("Things you can say")} className="grid gap-4 sm:grid-cols-2">
        {guides.map((g) => (
          <Card key={g.title}>
            <h2 className="flex items-center gap-3 text-xl font-bold">
              <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-page text-muted">
                <g.icon size={28} />
              </span>
              {t(g.title)}
            </h2>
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

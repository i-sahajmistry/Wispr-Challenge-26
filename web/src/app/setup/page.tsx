import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { PageTitle, Skeleton } from "@/components/ui/kit";
import { getI18n } from "@/lib/i18n/server";
import { getInventory, getStore } from "@/lib/queries";
import { voiceProviders } from "@/lib/voiceProviders";
import { agentConfigured } from "@/lib/setupAgent/llm";
import SetupChooser from "./SetupChooser";
import { getStarters } from "./starters";

export const metadata: Metadata = { title: "Shop Setup · Dukaan CFO" };

export default function SetupPage() {
  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <Suspense fallback={<Skeleton className="h-[30rem]" />}>
        <Setup />
      </Suspense>
    </main>
  );
}

async function Setup() {
  await connection();
  const { t } = await getI18n();
  const [store, items] = await Promise.all([getStore(), getInventory()]);
  return (
    <>
      {store ? (
        <PageTitle title={t("Open your shop")} subtitle={t("5 small steps: shop, products, suppliers, money, go.")} />
      ) : (
        <PageTitle title={t("Welcome! Let's open your shop")} subtitle={t("Your shop starts empty. Answer a few questions and you can record your first sale in minutes.")} />
      )}
      <SetupChooser
        starters={getStarters()}
        currentShop={store?.name ?? null}
        hasData={items.length > 0}
        speechInput={voiceProviders().speechInput}
        naturalVoice={voiceProviders().tts === "sarvam"}
        voiceAvailable={agentConfigured()}
      />
    </>
  );
}

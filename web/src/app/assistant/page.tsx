import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import VoiceChat from "@/components/VoiceChat";
import { examplesFor } from "@/lib/examples";
import { getLocale } from "@/lib/i18n/server";
import { getExampleNames } from "@/lib/queries";
import { voiceProviders } from "@/lib/voiceProviders";

export const metadata: Metadata = { title: "Voice assistant · Dukaan CFO" };

export default function AssistantPage({ searchParams }: PageProps<"/assistant">) {
  const providers = voiceProviders();
  return (
    <Suspense fallback={<VoiceChat providers={providers} />}>
      <Assistant searchParams={searchParams} providers={providers} />
    </Suspense>
  );
}

async function Assistant({ searchParams, providers }: { searchParams: PageProps<"/assistant">["searchParams"]; providers: ReturnType<typeof voiceProviders> }) {
  await connection();
  const [{ q, listen, task }, names, locale] = await Promise.all([searchParams, getExampleNames(), getLocale()]);
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
  const query = one(q)?.trim().slice(0, 300);
  return (
    <VoiceChat
      key={`${query ?? ""}-${one(listen) ?? ""}`}
      providers={providers}
      initialQuery={query || undefined}
      autoListen={one(listen) === "1"}
      task={one(task)}
      examples={examplesFor(names, locale)}
    />
  );
}

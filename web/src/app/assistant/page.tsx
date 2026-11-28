import type { Metadata } from "next";
import { Suspense } from "react";
import VoiceChat from "@/components/VoiceChat";

export const metadata: Metadata = { title: "Bolo · Dukaan CFO" };

export default function AssistantPage({ searchParams }: PageProps<"/assistant">) {
  return (
    <Suspense fallback={<VoiceChat />}>
      <Assistant searchParams={searchParams} />
    </Suspense>
  );
}

async function Assistant({ searchParams }: { searchParams: PageProps<"/assistant">["searchParams"] }) {
  const { q, listen, task } = await searchParams;
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
  const query = one(q)?.trim().slice(0, 300);
  return <VoiceChat key={`${query ?? ""}-${one(listen) ?? ""}`} initialQuery={query || undefined} autoListen={one(listen) === "1"} task={one(task)} />;
}

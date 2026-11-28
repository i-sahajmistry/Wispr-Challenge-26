import type { Metadata } from "next";
import { PageTitle } from "@/components/ui/kit";
import { voiceProviders } from "@/lib/voiceProviders";
import VoiceSettingsForm from "./VoiceSettingsForm";

export const metadata: Metadata = { title: "Voice settings · Dukaan CFO" };

export default function SettingsPage() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <PageTitle title="Voice settings" subtitle="Kaise suniye aur kaise boliye: is phone ke liye." />
      <VoiceSettingsForm providers={voiceProviders()} />
    </main>
  );
}

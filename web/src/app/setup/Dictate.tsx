"use client";

import { MicIcon } from "@/components/ui/icons";
import { useSarvamKey } from "@/components/useSarvamKey";
import { useVoiceInput, type SpeechProvider } from "@/components/useVoiceInput";
import { useI18n } from "@/lib/i18n/client";

export type DictateKind = "text" | "number" | "phone";

/** Spoken/transcribed text → the field's value, or null if it can't be used ("15 hazaar" → "15000"). */
export function fromSpeech(kind: DictateKind, said: string): string | null {
  const s = said.trim().replace(/[।.]+$/, "");
  if (kind === "text") return s || null;
  if (kind === "phone") {
    const d = s.replace(/\D/g, "");
    return d.length >= 10 ? d.slice(-10) : null;
  }
  const m = s.replace(/(\d),(?=\d)/g, "$1").match(/\d+(?:\.\d+)?/);
  if (!m) return null;
  const times = /lakh|lac|लाख/i.test(s) ? 100000 : /thousand|hazaar|hazar|हज़ार|हजार|k\b/i.test(s) ? 1000 : 1;
  return String(Math.round(Number(m[0]) * times * 100) / 100);
}

/** A small mic on a form field: tap, say the value, it is filled in. Follows the app language. */
export default function Dictate({ provider, kind, label, onText, onError }: { provider: SpeechProvider; kind: DictateKind; label: string; onText: (v: string) => void; onError: (m: string) => void }) {
  const { t, locale } = useI18n();
  const sarvam = useSarvamKey();
  const voice = useVoiceInput({
    provider: sarvam.key ? "server" : provider,
    lang: sarvam.key || provider === "server" ? "auto" : locale === "hi" ? "hi-IN" : "en-IN",
    headers: sarvam.headers,
    onTranscript: (said) => {
      const v = fromSpeech(kind, said);
      if (v === null) return onError(kind === "text" ? t("We couldn't hear anything. Please try again, a little closer to the mic.") : kind === "phone" ? t("Say the 10-digit mobile number.") : t("Say the amount as a number, like 15000."));
      onError("");
      onText(v);
    },
    onError,
  });
  const on = voice.state === "recording";
  return (
    <button
      type="button"
      onClick={voice.toggle}
      disabled={voice.state === "processing"}
      aria-pressed={on}
      aria-label={t("Say {field}", { field: label })}
      className={`absolute bottom-1 right-1 flex h-10 w-10 items-center justify-center rounded-lg text-white disabled:opacity-50 ${on ? "bg-danger" : "bg-brand hover:bg-brand-dark"}`}
    >
      {voice.state === "processing" ? "…" : on ? <span className="h-3.5 w-3.5 rounded bg-white" aria-hidden="true" /> : <MicIcon size={20} />}
    </button>
  );
}

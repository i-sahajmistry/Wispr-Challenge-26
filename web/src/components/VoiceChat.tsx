"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import SarvamKeyPanel from "@/components/SarvamKeyPanel";
import { canSpeak, speak, stopSpeaking, warmUpVoices } from "@/components/speak";
import { useSarvamKey } from "@/components/useSarvamKey";
import { useVoiceInput, type SpeechProvider } from "@/components/useVoiceInput";
import { MAX_HISTORY_MESSAGES, MAX_MESSAGE_CHARS } from "@/lib/limits";

type Health = { speechInput: SpeechProvider; speechToText: string; llm: string; sarvamModel?: string };
type Message = { role: "user" | "assistant"; content: string };

const STT_LABELS: Record<string, string> = { sarvam: "Sarvam AI", whisper: "local Whisper", browser: "browser" };
const LANGS = [
  { code: "hi-IN", label: "हिंदी / Hinglish" },
  { code: "en-IN", label: "English" },
];

/**
 * Minimal voice-first shell: speak → speech-to-text → LLM → reply read aloud.
 * A starting point for the next product; swap /api/chat's prompt for the real task.
 */
export default function VoiceChat() {
  const [health, setHealth] = useState<Health | null>(null);
  const [lang, setLang] = useState("hi-IN");
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [readAloud, setReadAloud] = useState(true);
  const [speaking, setSpeaking] = useState(false);
  const sarvam = useSarvamKey();
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    warmUpVoices();
    fetch("/api/health")
      .then((r) => r.json())
      .then((d: Health) => setHealth(d))
      .catch(() => setHealth({ speechInput: "browser", speechToText: "browser", llm: "demo" }));
  }, []);

  useEffect(() => {
    // Braces matter: newer browsers return a Promise from scrollIntoView, which an effect must not return.
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  const send = useCallback(
    async (text: string) => {
      const said = text.trim().slice(0, MAX_MESSAGE_CHARS);
      if (!said) return;
      setError("");
      setDraft("");
      const history = [...messages, { role: "user" as const, content: said }].slice(-MAX_HISTORY_MESSAGES);
      setMessages(history);
      setBusy(true);
      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...sarvam.headers },
          body: JSON.stringify({ messages: history }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Could not get a reply.");
        setMessages((m) => [...m, { role: "assistant", content: data.reply }]);
        if (readAloud && canSpeak()) {
          setSpeaking(true);
          speak(data.reply, lang, () => setSpeaking(false));
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not get a reply.");
      } finally {
        setBusy(false);
      }
    },
    [messages, sarvam.headers, readAloud, lang],
  );

  const voice = useVoiceInput({
    // With the visitor's own Sarvam key, audio always goes to the server for Sarvam to transcribe.
    provider: sarvam.key ? "server" : (health?.speechInput ?? "browser"),
    lang,
    headers: sarvam.headers,
    onTranscript: (text) => void send(text),
    onError: setError,
  });

  const recording = voice.state === "recording";
  const processing = voice.state === "processing" || busy;
  const providerLine = !health
    ? ""
    : sarvam.key
      ? `Speech: Sarvam AI · LLM: ${health.sarvamModel ?? "sarvam-105b"} (your key)`
      : `Speech: ${STT_LABELS[health.speechToText] ?? health.speechToText} · LLM: ${
          health.llm === "demo" ? "demo mode" : health.llm === "claude" ? "Claude" : health.llm
        }`;

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-5 px-4 py-6 sm:py-10">
      <header className="flex flex-col gap-1 text-center">
        <h1 className="text-3xl font-bold">Voice assistant</h1>
        <p className="text-base text-neutral-600 dark:text-neutral-300">Speak in Hindi, Hinglish or English.</p>
        {providerLine && <p className="mt-1 text-xs text-neutral-500">{providerLine}</p>}
      </header>

      <SarvamKeyPanel activeKey={sarvam.key} remembered={sarvam.remembered} onSave={sarvam.save} onClear={sarvam.clear} />

      <section className="flex flex-col items-center gap-3 rounded-2xl bg-blue-50 p-5 dark:bg-blue-950/40">
        <div className="flex gap-2" role="radiogroup" aria-label="Language">
          {LANGS.map((l) => (
            <button
              key={l.code}
              type="button"
              role="radio"
              aria-checked={lang === l.code}
              disabled={recording}
              onClick={() => setLang(l.code)}
              className={`rounded-full px-4 py-2 text-sm font-medium ${
                lang === l.code
                  ? "bg-blue-700 text-white"
                  : "bg-white text-blue-800 ring-1 ring-blue-200 dark:bg-neutral-900 dark:text-blue-200 dark:ring-blue-800"
              }`}
            >
              {l.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => {
            stopSpeaking();
            setSpeaking(false);
            voice.toggle();
          }}
          disabled={!health || processing}
          aria-pressed={recording}
          aria-label={recording ? "Stop speaking" : "Start speaking"}
          className={`relative flex h-28 w-28 items-center justify-center rounded-full text-white shadow-lg transition focus:outline-none focus-visible:ring-4 focus-visible:ring-blue-300 disabled:opacity-50 ${
            recording ? "bg-red-600" : "bg-blue-700 hover:bg-blue-800"
          }`}
        >
          {recording && <span className="absolute inset-0 animate-ping rounded-full bg-red-500 opacity-30" />}
          {recording ? (
            <span className="h-9 w-9 rounded-md bg-white" aria-hidden="true" />
          ) : (
            <svg viewBox="0 0 24 24" className="h-12 w-12" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <rect x="9" y="3" width="6" height="11" rx="3" />
              <path d="M5 11a7 7 0 0 0 14 0M12 18v3" strokeLinecap="round" />
            </svg>
          )}
        </button>
        <p className="min-h-6 text-center text-base font-medium" aria-live="polite">
          {recording
            ? `Listening… pause or tap to finish (${voice.secondsLeft}s)`
            : voice.state === "processing"
              ? "Understanding your voice…"
              : busy
                ? "Thinking…"
                : speaking
                  ? "Speaking…"
                  : "Tap and speak"}
        </p>
        {recording && voice.liveText && (
          <p className="w-full rounded-lg bg-white p-3 text-left text-base dark:bg-neutral-900">{voice.liveText}</p>
        )}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={readAloud} onChange={(e) => setReadAloud(e.target.checked)} className="h-5 w-5" />
          Read replies aloud
        </label>
        <p className="text-center text-xs text-neutral-500">🔒 Audio is not stored. Never share Aadhaar numbers, OTPs or passwords.</p>
      </section>

      {error && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800 dark:bg-red-950/50 dark:text-red-200">
          {error}
        </p>
      )}

      {messages.length > 0 && (
        <section className="flex flex-col gap-3" aria-label="Conversation">
          {messages.map((m, i) => (
            <p
              key={i}
              className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-2 text-base ${
                m.role === "user"
                  ? "self-end bg-blue-700 text-white"
                  : "self-start bg-neutral-100 text-neutral-900 dark:bg-neutral-800 dark:text-neutral-100"
              }`}
            >
              {m.content}
            </p>
          ))}
          <div ref={endRef} />
        </section>
      )}

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send(draft);
        }}
      >
        <label htmlFor="message" className="sr-only">
          Type a message
        </label>
        <input
          id="message"
          value={draft}
          maxLength={MAX_MESSAGE_CHARS}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Or type here…"
          className="min-w-0 flex-1 rounded-lg border border-neutral-300 bg-white px-3 py-2 dark:border-neutral-700 dark:bg-neutral-900"
        />
        <button type="submit" disabled={busy || !draft.trim()} className="rounded-lg bg-blue-700 px-4 py-2 font-medium text-white disabled:opacity-50">
          Send
        </button>
        {messages.length > 0 && (
          <button
            type="button"
            onClick={() => {
              stopSpeaking();
              setMessages([]);
              setError("");
            }}
            className="rounded-lg px-3 py-2 font-medium ring-1 ring-neutral-300 dark:ring-neutral-700"
          >
            Clear
          </button>
        )}
      </form>
    </main>
  );
}

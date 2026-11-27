"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  EMPTY_FIELDS,
  FIELD_META,
  ISSUE_LABELS,
  ISSUE_TYPES,
  MAX_TRANSCRIPT_CHARS,
  SAMPLE_UTTERANCE,
  detectCommand,
  missingRequired,
  type FieldKey,
  type GrievanceFields,
} from "@/lib/grievance";
import { useVoiceInput, type SpeechProvider } from "@/components/useVoiceInput";
import { canSpeak, speak, stopSpeaking, warmUpVoices } from "@/components/speak";
import SarvamKeyPanel from "@/components/SarvamKeyPanel";
import { useSarvamKey } from "@/components/useSarvamKey";

type Health = { speechInput: SpeechProvider; speechToText: string; formFilling: string; sarvamModel?: string };
type Question = { en: string | null; hi: string | null };

const STT_LABELS: Record<string, string> = { sarvam: "Sarvam AI", whisper: "local Whisper", browser: "browser" };

const LANGS = [
  { code: "hi-IN", label: "हिंदी / Hinglish" },
  { code: "en-IN", label: "English" },
];

const FORM_READY: Question = {
  hi: "आपका फ़ॉर्म तैयार है। लेटर बनाने के लिए 'लेटर लिखो' बोलिए, या बटन दबाइए।",
  en: "Your form is ready. Say 'write the letter', or tap the button.",
};
const LETTER_READY: Question = {
  hi: "आपका शिकायत पत्र तैयार है। कोष्ठक वाली जगहें भरकर भेज दीजिए।",
  en: "Your complaint letter is ready. Fill in anything in brackets and send it.",
};

export default function VoiceAssistant() {
  const [health, setHealth] = useState<Health | null>(null);
  const [lang, setLang] = useState("hi-IN");
  const [transcript, setTranscript] = useState("");
  const [fields, setFields] = useState<GrievanceFields>(EMPTY_FIELDS);
  const [question, setQuestion] = useState<Question | null>(null);
  const [askedField, setAskedField] = useState<FieldKey | null>(null);
  const [letter, setLetter] = useState("");
  const [busy, setBusy] = useState<null | "filling" | "letter">(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [readAloud, setReadAloud] = useState(true);
  const [handsFree, setHandsFree] = useState(true);
  const [speaking, setSpeaking] = useState(false);
  const sarvam = useSarvamKey();

  // Lets callbacks defined before the voice hook start listening again.
  const startListeningRef = useRef<() => void>(() => {});

  useEffect(() => {
    warmUpVoices();
    fetch("/api/health")
      .then((r) => r.json())
      .then((d: Health) => setHealth(d))
      .catch(() => setHealth({ speechInput: "browser", speechToText: "browser", formFilling: "demo" }));
  }, []);

  /** Says a prompt in the chosen language; optionally listens for the reply afterwards. */
  const say = useCallback(
    (q: Question, listenAfter: boolean) => {
      const text = lang === "hi-IN" ? (q.hi ?? q.en) : (q.en ?? q.hi);
      const listen = () => {
        setSpeaking(false);
        if (listenAfter && handsFree) startListeningRef.current();
      };
      if (!readAloud || !text || !canSpeak()) return listen();
      setSpeaking(true);
      speak(text, lang, listen);
    },
    [lang, readAloud, handsFree],
  );

  const generateLetter = useCallback(async () => {
    setError("");
    setBusy("letter");
    try {
      const res = await fetch("/api/letter", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...sarvam.headers },
        body: JSON.stringify({ fields }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not write the letter.");
      setLetter(data.letter);
      setQuestion(null);
      setAskedField(null);
      say(LETTER_READY, false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not write the letter.");
    } finally {
      setBusy(null);
    }
  }, [fields, say, sarvam.headers]);

  const fillForm = useCallback(
    async (text: string) => {
      const said = text.trim();
      if (!said) return;
      setError("");
      setBusy("filling");
      try {
        const res = await fetch("/api/extract", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...sarvam.headers },
          body: JSON.stringify({ transcript: said.slice(0, MAX_TRANSCRIPT_CHARS), fields, askedField }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Could not fill the form.");
        setFields(data.fields);
        setLetter("");
        setAskedField(data.nextField);
        if (data.nextField) {
          const q = { en: data.nextQuestionEnglish, hi: data.nextQuestionHindi };
          setQuestion(q);
          say(q, true);
        } else {
          setQuestion(FORM_READY);
          say(FORM_READY, true);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not fill the form.");
      } finally {
        setBusy(null);
      }
    },
    [fields, askedField, say, sarvam.headers],
  );

  /** Every utterance is either a short command ("repeat", "ho gaya") or an answer for the form. */
  const handleUtterance = useCallback(
    (text: string) => {
      setTranscript(text);
      const command = detectCommand(text);
      if (command === "repeat" && question) return say(question, true);
      if (command === "done" && Object.values(fields).some((v) => v !== null)) return void generateLetter();
      void fillForm(text);
    },
    [question, fields, say, generateLetter, fillForm],
  );

  const voice = useVoiceInput({
    // With the visitor's own Sarvam key, audio always goes to the server for Sarvam to transcribe.
    provider: sarvam.key ? "server" : (health?.speechInput ?? "browser"),
    lang,
    headers: sarvam.headers,
    onTranscript: handleUtterance,
    onError: setError,
  });
  useEffect(() => {
    startListeningRef.current = voice.start;
  }, [voice.start]);

  const copyLetter = async () => {
    try {
      await navigator.clipboard.writeText(letter);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Couldn't copy automatically. Select the letter text and copy it.");
    }
  };

  const updateField = (key: FieldKey, raw: string) => {
    const value = key === "daysPending" ? (raw === "" ? null : Number.parseInt(raw, 10) || null) : raw === "" ? null : raw;
    setFields((f) => ({ ...f, [key]: value }));
  };

  const reset = () => {
    stopSpeaking();
    voice.stop();
    setSpeaking(false);
    setFields(EMPTY_FIELDS);
    setTranscript("");
    setQuestion(null);
    setAskedField(null);
    setLetter("");
    setError("");
  };

  const missing = missingRequired(fields);
  const requiredCount = FIELD_META.filter((f) => f.required).length;
  const filledCount = requiredCount - missing.length;
  const anyFilled = Object.values(fields).some((v) => v !== null && v !== "");
  const recording = voice.state === "recording";
  const processing = voice.state === "processing" || busy === "filling";

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-5 px-4 py-6 sm:py-10">
      <header className="flex flex-col gap-1 text-center">
        <p className="text-sm font-semibold uppercase tracking-widest text-blue-700 dark:text-blue-400">Sarkar Saathi</p>
        <h1 className="text-3xl font-bold">Bolo, form bharo</h1>
        <p className="text-base text-neutral-600 dark:text-neutral-300">
          Passport stuck? Tell us what happened, in Hindi, Hinglish or English. We fill the grievance form and write the
          complaint for you.
        </p>
        {health && (
          <p className="mt-1 text-xs text-neutral-500">
            {sarvam.key
              ? `Speech: Sarvam AI · Form: ${health.sarvamModel ?? "sarvam-105b"} (your key)`
              : `Speech: ${STT_LABELS[health.speechToText] ?? health.speechToText} · Form: ${
                  health.formFilling === "demo" ? "demo mode" : health.formFilling === "claude" ? "Claude" : health.formFilling
                }`}
          </p>
        )}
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
          onClick={voice.toggle}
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
            : speaking
              ? "Speaking…"
              : voice.state === "processing"
                ? "Understanding your voice…"
                : busy === "filling"
                  ? "Filling your form…"
                  : busy === "letter"
                    ? "Writing your letter…"
                    : anyFilled
                      ? "Tap to answer, add or correct something"
                      : "Tap and speak"}
        </p>
        {recording && voice.liveText && (
          <p className="w-full rounded-lg bg-white p-3 text-left text-base dark:bg-neutral-900">{voice.liveText}</p>
        )}
        <div className="flex flex-wrap justify-center gap-x-5 gap-y-2 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={readAloud} onChange={(e) => setReadAloud(e.target.checked)} className="h-5 w-5" />
            Read questions aloud
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={handsFree} onChange={(e) => setHandsFree(e.target.checked)} className="h-5 w-5" />
            Listen after questions
          </label>
        </div>
        <p className="text-center text-xs text-neutral-500">
          Say “<span lang="hi">दोबारा</span> / repeat” to hear a question again, or “<span lang="hi">हो गया</span> / letter
          likho” when you&apos;re done.
        </p>
        <p className="text-center text-xs text-neutral-500">
          🔒 We don&apos;t store your voice. Never share Aadhaar numbers, OTPs or passwords.
        </p>
      </section>

      {question && !recording && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-700 dark:bg-amber-950/40" aria-live="polite">
          <div className="flex-1">
            <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">
              {askedField ? "One more thing" : "All set"}
            </p>
            {question.hi && (
              <p className="text-lg" lang="hi">
                {question.hi}
              </p>
            )}
            {question.en && <p className="text-base text-neutral-700 dark:text-neutral-300">{question.en}</p>}
          </div>
          {canSpeak() && (
            <button
              type="button"
              onClick={() => say(question, Boolean(askedField))}
              aria-label="Hear this again"
              className="rounded-full p-2 text-amber-900 ring-1 ring-amber-300 dark:text-amber-200 dark:ring-amber-700"
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M11 5 6 9H3v6h3l5 4V5Z" strokeLinejoin="round" />
                <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" strokeLinecap="round" />
              </svg>
            </button>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-xl bg-red-50 p-4 text-base text-red-800 dark:bg-red-950/50 dark:text-red-200">
          {error}
        </p>
      )}

      <section className="flex flex-col gap-2">
        <label htmlFor="transcript" className="text-sm font-semibold">
          What you said <span className="font-normal text-neutral-500">(you can also type or edit)</span>
        </label>
        <textarea
          id="transcript"
          value={transcript}
          onChange={(e) => setTranscript(e.target.value)}
          maxLength={MAX_TRANSCRIPT_CHARS}
          rows={3}
          placeholder="e.g. Maine 15 October ko apply kiya tha, 40 din se police verification pending hai…"
          className="w-full rounded-xl border border-neutral-300 bg-white p-3 text-base dark:border-neutral-700 dark:bg-neutral-900"
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => handleUtterance(transcript)}
            disabled={!transcript.trim() || processing}
            className="rounded-lg bg-neutral-900 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-40 dark:bg-white dark:text-neutral-900"
          >
            Send text
          </button>
          <button
            type="button"
            onClick={() => {
              setTranscript(SAMPLE_UTTERANCE);
              void fillForm(SAMPLE_UTTERANCE);
            }}
            disabled={processing}
            className="rounded-lg px-4 py-2.5 text-sm font-semibold text-blue-700 ring-1 ring-blue-200 disabled:opacity-40 dark:text-blue-300 dark:ring-blue-800"
          >
            Try a sample
          </button>
          {anyFilled && (
            <button type="button" onClick={reset} className="ml-auto rounded-lg px-4 py-2.5 text-sm text-neutral-600 underline dark:text-neutral-400">
              Start over
            </button>
          )}
        </div>
      </section>

      <section className="rounded-2xl border border-neutral-200 p-4 dark:border-neutral-800">
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-lg font-bold">Passport grievance form</h2>
          <span className="text-sm text-neutral-600 dark:text-neutral-400">
            {filledCount}/{requiredCount} filled
          </span>
        </div>
        <div className="mb-4 h-2 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
          <div className="h-full bg-green-600 transition-all" style={{ width: `${(filledCount / requiredCount) * 100}%` }} />
        </div>
        <div className="flex flex-col gap-3">
          {FIELD_META.map((meta) => {
            const value = fields[meta.key];
            const isMissing = meta.required && missing.includes(meta.key);
            const isAsked = askedField === meta.key;
            const ring =
              value !== null && value !== ""
                ? "border-green-500"
                : isAsked
                  ? "border-amber-500 ring-2 ring-amber-300"
                  : isMissing && anyFilled
                    ? "border-amber-400"
                    : "border-neutral-300 dark:border-neutral-700";
            const id = `field-${meta.key}`;
            return (
              <div key={meta.key} className="flex flex-col gap-1">
                <label htmlFor={id} className="text-sm font-medium">
                  {meta.label}
                  {meta.required && <span className="text-neutral-400"> *</span>}
                  {isAsked && <span className="ml-2 text-xs font-semibold text-amber-700 dark:text-amber-300">← asking now</span>}
                </label>
                {meta.key === "issueType" ? (
                  <select
                    id={id}
                    value={fields.issueType ?? ""}
                    onChange={(e) => updateField("issueType", e.target.value)}
                    className={`rounded-lg border-2 bg-white p-2.5 text-base dark:bg-neutral-900 ${ring}`}
                  >
                    <option value="">Select…</option>
                    {ISSUE_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {ISSUE_LABELS[t]}
                      </option>
                    ))}
                  </select>
                ) : meta.key === "description" || meta.key === "requestedOutcome" ? (
                  <textarea
                    id={id}
                    rows={2}
                    value={(value as string | null) ?? ""}
                    placeholder={meta.hint}
                    onChange={(e) => updateField(meta.key, e.target.value)}
                    className={`rounded-lg border-2 bg-white p-2.5 text-base dark:bg-neutral-900 ${ring}`}
                  />
                ) : (
                  <input
                    id={id}
                    type={meta.key === "dateApplied" ? "date" : meta.key === "daysPending" ? "number" : "text"}
                    inputMode={meta.key === "daysPending" ? "numeric" : undefined}
                    value={value === null ? "" : String(value)}
                    placeholder={meta.hint}
                    onChange={(e) => updateField(meta.key, e.target.value)}
                    className={`rounded-lg border-2 bg-white p-2.5 text-base dark:bg-neutral-900 ${ring}`}
                  />
                )}
              </div>
            );
          })}
        </div>
        <button
          type="button"
          onClick={() => {
            stopSpeaking();
            void generateLetter();
          }}
          disabled={!anyFilled || busy !== null || recording}
          className="mt-5 w-full rounded-xl bg-green-700 px-4 py-3.5 text-base font-semibold text-white hover:bg-green-800 disabled:opacity-40"
        >
          {busy === "letter" ? "Writing your letter…" : missing.length ? "Write complaint letter (with blanks)" : "Write complaint letter"}
        </button>
      </section>

      {letter && (
        <section className="flex flex-col gap-3 rounded-2xl border border-green-300 bg-green-50 p-4 dark:border-green-800 dark:bg-green-950/30">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold">Your complaint letter</h2>
            <button type="button" onClick={copyLetter} className="rounded-lg bg-green-700 px-3 py-2 text-sm font-semibold text-white">
              {copied ? "Copied ✓" : "Copy"}
            </button>
          </div>
          <pre className="whitespace-pre-wrap font-sans text-base leading-relaxed">{letter}</pre>
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            Fill anything in [square brackets] before sending. Sarkar Saathi is an independent guide, not a government
            service.
          </p>
        </section>
      )}
    </main>
  );
}

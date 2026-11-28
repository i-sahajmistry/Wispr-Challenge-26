"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { canSpeak, speak, stopSpeaking, unlockAudio, warmUpVoices } from "@/components/speak";
import { MicIcon } from "@/components/ui/icons";
import { useSarvamKey } from "@/components/useSarvamKey";
import { useVoiceInput } from "@/components/useVoiceInput";
import { useVoiceSettings } from "@/components/voiceSettings";
import { MAX_HISTORY_MESSAGES, MAX_MESSAGE_CHARS } from "@/lib/limits";
import type { VoiceProviders } from "@/lib/voiceProviders";
type Card = { title: string; rows: { label: string; value: string; tone?: "green" | "amber" | "red" }[]; link?: { label: string; href: string } };
type Option = { label: string; say: string; fill?: boolean; customerId?: string };
type PendingStatus = "waiting" | "confirmed" | "cancelled";
type Message = {
  role: "user" | "assistant";
  content: string;
  card?: Card;
  options?: Option[];
  pending?: { id: string; status: PendingStatus };
  /** A saved entry's way back: the reverse entry waiting behind the "Undo" button. */
  undo?: { id: string; status: PendingStatus };
};
type Reply = {
  reply: string;
  card?: Card;
  options?: Option[];
  pending?: { id: string };
  decided?: { id: string; status: PendingStatus | "unchanged" };
  replaced?: string;
  undo?: { id: string };
  /** The older messages the server folded into a summary: `folded` of those sent, from the first. */
  memory?: { summary: string; folded: number };
};

const TONE_TEXT = { green: "text-brand-dark", amber: "text-warn", red: "text-danger" } as const;

function AnswerCard({ card }: { card: Card }) {
  return (
    <div className="w-full max-w-md self-start rounded-2xl border border-line bg-card p-4 shadow-sm">
      <p className="mb-2 text-base font-bold">{card.title}</p>
      <dl className="flex flex-col divide-y divide-line">
        {card.rows.map((r) => (
          <div key={r.label} className="flex items-center justify-between gap-3 py-2">
            <dt className="min-w-0 text-base text-muted">{r.label}</dt>
            <dd className={`num shrink-0 text-lg font-bold ${r.tone ? TONE_TEXT[r.tone] : ""}`}>{r.value}</dd>
          </div>
        ))}
      </dl>
      {card.link && (
        <Link href={card.link.href} className="mt-2 flex min-h-12 items-center text-base font-semibold text-brand-dark hover:underline">
          {card.link.label} →
        </Link>
      )}
    </div>
  );
}

const LANGS = [
  { code: "hi-IN", label: "हिंदी / Hinglish" },
  { code: "en-IN", label: "English" },
];
const SUGGESTIONS: Record<string, string[]> = {
  default: ["Aaj kitni sale hui?", "Maggi ka stock kitna hai?", "Sunita ka kitna udhaar hai?"],
  sale: ["2 kilo chawal aur ek Maggi, cash mein", "Sunita ko 500 ka saamaan udhaar diya", "Ek Amul doodh, UPI se"],
};

/**
 * The assistant screen: speak → speech-to-text → LLM → reply read aloud.
 * `initialQuery` sends a "Try saying" example straight away; `autoListen` opens the mic on arrival.
 * The server's providers come in as a prop, so the mic can open the moment the page shows,
 * while the browser still counts the owner's tap on Home as fresh.
 */
export default function VoiceChat({
  providers,
  initialQuery,
  autoListen,
  task,
}: {
  providers: VoiceProviders;
  initialQuery?: string;
  autoListen?: boolean;
  task?: string;
}) {
  const [settings, setSettings] = useVoiceSettings();
  const lang = settings.lang;
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  // What the conversation was about before the recent messages: a summary from the server, and the
  // index of the first message it doesn't cover yet (only those are sent again).
  const memory = useRef({ summary: "", from: 0 });
  const sentFrom = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  // The owner's last message was spoken: when the reply asks something, the mic turns on again
  // (after the reply is read out), so they can just answer.
  const spokeLast = useRef(false);
  const startListening = useRef<() => void>(() => undefined);
  const cancelListening = useRef<() => void>(() => undefined);
  // Bumped by anything the owner does next, so a late "start listening" from an old reply is dropped.
  const turn = useRef(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [speaking, setSpeaking] = useState(false);
  const sarvam = useSarvamKey();
  const endRef = useRef<HTMLDivElement>(null);
  const started = useRef(false);

  useEffect(() => warmUpVoices(), []);

  useEffect(() => {
    // Braces matter: newer browsers return a Promise from scrollIntoView, which an effect must not return.
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, busy]);

  // The entry preview still waiting for "haan" / "nahi", if any.
  const waiting = messages.findLast((m) => m.pending?.status === "waiting")?.pending?.id ?? null;

  /** Post a message (or a Confirm/Cancel tap) and show the reply. */
  const exchange = useCallback(
    async (said: string, request: (history: Message[]) => Promise<Response>) => {
      setError("");
      setDraft("");
      const myTurn = ++turn.current;
      // A tap or typed message while the mic is listening for an answer: drop that recording, so
      // it can't send a second message (or the app's own read-out) after this one.
      cancelListening.current();
      let listenAfter = false;
      const history: Message[] = [...messages, { role: "user" as const, content: said }];
      setMessages(history);
      setBusy(true);
      try {
        const res = await request(history);
        const data = (await res.json()) as Reply & { error?: string };
        if (!res.ok) throw new Error(data.error || "Could not get a reply.");
        if (data.memory) memory.current = { summary: data.memory.summary, from: sentFrom.current + data.memory.folded };
        const settled = (id: string | undefined, status: PendingStatus) => (m: Message) => (id && m.pending?.id === id ? { ...m, pending: { id, status } } : m);
        const undone = (m: Message) => (data.decided && m.undo?.id === data.decided.id && data.decided.status !== "unchanged" ? { ...m, undo: { id: m.undo.id, status: data.decided.status } } : m);
        setMessages((m) => [
          ...m
            .map(settled(data.decided?.id, data.decided?.status === "unchanged" ? "waiting" : (data.decided?.status ?? "waiting")))
            .map(settled(data.replaced, "cancelled"))
            .map(undone),
          {
            role: "assistant",
            content: data.reply,
            card: data.card,
            options: data.options,
            pending: data.pending ? { id: data.pending.id, status: "waiting" } : undefined,
            undo: data.undo ? { id: data.undo.id, status: "waiting" } : undefined,
          },
        ]);
        const asks = spokeLast.current && data.reply.includes("?");
        const listen = () => {
          if (asks && turn.current === myTurn) startListening.current();
        };
        if (settings.readAloud && canSpeak()) {
          setSpeaking(true);
          speak(data.reply, settings, {
            natural: providers.tts === "sarvam" || Boolean(sarvam.key),
            headers: sarvam.headers,
            onEnd: () => {
              setSpeaking(false);
              listen();
            },
          });
        } else listenAfter = asks;
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not get a reply.");
      } finally {
        setBusy(false);
      }
      if (listenAfter && turn.current === myTurn) startListening.current();
    },
    [messages, settings, providers.tts, sarvam.key, sarvam.headers],
  );

  const send = useCallback(
    async (text: string, customerId?: string) => {
      const said = text.trim().slice(0, MAX_MESSAGE_CHARS);
      if (!said) return;
      await exchange(said, (history) => {
        // Messages the summary doesn't cover yet, at most the server's limit.
        sentFrom.current = Math.max(memory.current.from, history.length - MAX_HISTORY_MESSAGES);
        const recent = history.slice(sentFrom.current);
        return fetch("/api/assistant", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...sarvam.headers },
          // Only the words go back as context; cards and buttons stay in the browser.
          body: JSON.stringify({
            messages: recent.map(({ role, content }) => ({ role, content })),
            pendingId: waiting,
            summary: memory.current.summary || undefined,
            customerId,
          }),
        });
      });
    },
    [exchange, sarvam.headers, waiting],
  );

  const decide = (id: string, decision: "confirm" | "cancel", said?: string) => {
    unlockAudio();
    stopSpeaking();
    spokeLast.current = false;
    void exchange(said ?? (decision === "confirm" ? "Haan, save karo" : "Cancel"), () =>
      fetch("/api/assistant/decide", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, decision, language: lang === "en-IN" ? "english" : "hinglish" }),
      }),
    );
  };

  const voice = useVoiceInput({
    // With the visitor's own Sarvam key, audio always goes to the server for Sarvam to transcribe.
    provider: sarvam.key ? "server" : providers.speechInput,
    lang,
    headers: sarvam.headers,
    onTranscript: (text) => {
      spokeLast.current = true;
      void send(text);
    },
    onError: setError,
  });

  // When a reply asks something, the mic turns on for the answer once it has been read out.
  useEffect(() => {
    // Nothing said within 6 s: stop quietly rather than record the shop for 30 s.
    startListening.current = () => {
      if (voice.state === "idle") voice.start({ quietLimitMs: 6000 });
    };
    cancelListening.current = () => voice.cancel();
  }, [voice]);

  // Arriving from a "Try saying" chip or a mic button: act once, straight away.
  useEffect(() => {
    if (started.current || (!initialQuery && !autoListen)) return;
    // Deferred so the first render with the known providers has committed (and React strict mode's
    // double effect run is cancelled cleanly).
    const t = setTimeout(() => {
      started.current = true;
      if (initialQuery) void send(initialQuery);
      else voice.start();
    }, 0);
    return () => clearTimeout(t);
  }, [initialQuery, autoListen, send, voice]);

  const recording = voice.state === "recording";
  const processing = voice.state === "processing" || busy;
  const status = recording
    ? `Sun raha hoon… ruk jaiye ya tap karke khatam kariye (${voice.secondsLeft}s)`
    : voice.state === "processing"
      ? "Samajh raha hoon…"
      : busy
        ? "Soch raha hoon…"
        : speaking
          ? "Bol raha hoon…"
          : "Tap and speak";
  const tapMic = () => {
    turn.current++;
    unlockAudio();
    stopSpeaking();
    setSpeaking(false);
    voice.toggle();
  };
  const suggestions = SUGGESTIONS[task === "sale" ? "sale" : "default"];

  // The big mic stays at the top; once there's a conversation, a "Bolo" button also sits right after
  // the latest reply, so answering doesn't mean scrolling back up.
  const micPanel = (
    <section className="flex flex-col items-center gap-4 rounded-3xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-emerald-50 p-6 shadow-sm sm:p-8">
      <div className="flex flex-wrap justify-center gap-2" role="radiogroup" aria-label="Language">
        {LANGS.map((l) => (
          <button
            key={l.code}
            type="button"
            role="radio"
            aria-checked={lang === l.code}
            disabled={recording}
            onClick={() => setSettings({ lang: l.code as "hi-IN" | "en-IN" })}
            className={`min-h-12 rounded-full border px-5 text-base font-semibold transition ${
              lang === l.code ? "border-brand bg-brand text-white" : "border-line bg-card text-ink hover:border-brand"
            }`}
          >
            {l.label}
          </button>
        ))}
      </div>

      <button
        type="button"
        onClick={tapMic}
        disabled={processing}
        aria-pressed={recording}
        aria-label={recording ? "Stop listening" : "Tap and speak"}
        className={`relative flex h-36 w-36 items-center justify-center rounded-full text-white shadow-xl transition disabled:opacity-60 ${
          recording ? "bg-danger shadow-red-900/25" : "bg-brand shadow-emerald-900/25 hover:scale-[1.03] hover:bg-brand-dark"
        }`}
      >
        {recording && <span className="absolute inset-0 animate-ping rounded-full bg-danger opacity-25" />}
        {recording ? <span className="relative h-11 w-11 rounded-lg bg-white" aria-hidden="true" /> : <MicIcon size={64} className="relative" />}
      </button>
      <p className="min-h-7 text-center text-xl font-bold" aria-live="polite">
        {status}
      </p>
      {recording && voice.liveText && <p className="w-full rounded-xl border border-line bg-card p-4 text-lg">{voice.liveText}</p>}
      <p className="text-center text-base text-muted">🔒 Audio save nahi hota. OTP, bank details ya Aadhaar kabhi share na karein.</p>
    </section>
  );

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <div className="flex flex-col gap-1">
        <h1 className="text-[28px] font-bold leading-tight sm:text-[32px]">{task === "sale" ? "Record a Sale" : "Bolo, main sun raha hoon"}</h1>
        <p className="text-lg text-muted">
          {task === "sale" ? "Items, quantity aur payment boliye. Save karne se pehle hum aapse poochhenge." : "Hindi, Hinglish ya English mein boliye."}
        </p>
      </div>

      {micPanel}


      {messages.length === 0 ? (
        <section aria-label="Try saying" className="flex flex-col gap-2">
          <p className="text-base font-semibold text-muted">Try saying:</p>
          <div className="flex flex-wrap gap-2">
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                disabled={processing}
                onClick={() => {
                  unlockAudio();
                  void send(s);
                }}
                className="min-h-12 rounded-full border border-line bg-card px-4 text-base font-medium shadow-sm hover:border-brand disabled:opacity-60"
              >
                “{s}”
              </button>
            ))}
          </div>
        </section>
      ) : (
        <section className="flex flex-col gap-3" aria-label="Conversation">
          {messages.map((m, i) => (
            <div key={i} className="flex flex-col gap-2">
              <p
                className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-5 py-3 text-lg ${
                  m.role === "user" ? "self-end rounded-br-md bg-brand text-white" : "self-start rounded-bl-md border border-line bg-card text-ink shadow-sm"
                }`}
              >
                {m.content}
              </p>
              {m.card && <AnswerCard card={m.card} />}
              {m.pending?.status === "waiting" && m.pending.id === waiting && (
                <div className="flex w-full max-w-md flex-col gap-2 self-start">
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={processing}
                      onClick={() => decide(m.pending!.id, "confirm")}
                      className="min-h-14 flex-1 rounded-xl bg-brand px-5 text-lg font-bold text-white hover:bg-brand-dark disabled:opacity-60"
                    >
                      ✓ Save karo
                    </button>
                    <button
                      type="button"
                      disabled={processing}
                      onClick={() => decide(m.pending!.id, "cancel")}
                      className="min-h-14 rounded-xl border border-line bg-card px-5 text-lg font-semibold hover:border-danger hover:text-danger disabled:opacity-60"
                    >
                      Cancel
                    </button>
                  </div>
                  <p className="text-base text-muted">Kuch galat hai? Sahi baat boliye, jaise “nahi, 3 kilo”.</p>
                </div>
              )}
              {m.undo && (
                <div className="flex w-full max-w-md flex-wrap items-center gap-3 self-start rounded-xl border border-line bg-card p-3">
                  {m.undo.status === "waiting" ? (
                    <>
                      <p className="flex-1 text-base text-muted">Galti ho gayi? 15 minute tak wapas le sakte hain.</p>
                      <button
                        type="button"
                        disabled={processing}
                        onClick={() => decide(m.undo!.id, "confirm", "Undo karo")}
                        className="min-h-12 rounded-xl border border-danger px-5 text-base font-bold text-danger hover:bg-danger-soft disabled:opacity-60"
                      >
                        ↶ Undo
                      </button>
                    </>
                  ) : (
                    <p className="text-base font-semibold text-faint">{m.undo.status === "confirmed" ? "↶ Wapas le liya" : "Undo nahi hua"}</p>
                  )}
                </div>
              )}
              {m.pending && m.pending.status !== "waiting" && (
                <p className={`self-start text-base font-semibold ${m.pending.status === "confirmed" ? "text-brand-dark" : "text-faint"}`}>
                  {m.pending.status === "confirmed" ? "✓ Saved" : "Not saved"}
                </p>
              )}
              {m.options && i === messages.length - 1 && (
                <div className="flex flex-wrap gap-2">
                  {m.options.map((o, j) => (
                    <button
                      key={`${j}-${o.label}`}
                      type="button"
                      disabled={processing}
                      onClick={() => {
                        unlockAudio();
                        spokeLast.current = false;
                        if (o.fill) {
                          // Finish it in the box: "Rahul Sharma ne " + the amount.
                          setDraft(o.say);
                          inputRef.current?.focus();
                        } else void send(o.say, o.customerId);
                      }}
                      className="min-h-12 rounded-full border border-brand bg-card px-4 text-base font-semibold text-brand-dark hover:bg-brand-soft disabled:opacity-60"
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
          {busy && (
            <p className="self-start rounded-2xl rounded-bl-md border border-line bg-card px-5 py-3 text-lg text-muted" aria-hidden="true">
              …
            </p>
          )}
        </section>
      )}

      {error && (
        <p role="alert" className="rounded-xl border border-red-200 bg-danger-soft p-4 text-lg font-medium text-danger">
          {error}
        </p>
      )}
      {messages.length > 0 && (
        <button
          type="button"
          onClick={tapMic}
          disabled={processing}
          aria-pressed={recording}
          aria-label={recording ? "Stop listening" : "Tap and speak"}
          className={`flex min-h-16 items-center justify-center gap-2 self-center rounded-full px-8 text-lg font-bold text-white shadow-lg transition disabled:opacity-60 ${
            recording ? "bg-danger shadow-red-900/25" : "bg-brand shadow-emerald-900/20 hover:bg-brand-dark"
          }`}
        >
          {recording ? <span className="h-5 w-5 rounded bg-white" aria-hidden="true" /> : <MicIcon size={26} />}
          {recording ? `Bas (${voice.secondsLeft}s)` : processing ? "…" : "Bolo"}
        </button>
      )}
      <div ref={endRef} />

      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          unlockAudio();
          spokeLast.current = false;
          void send(draft);
        }}
      >
        <label htmlFor="message" className="text-base font-semibold">
          Or type here
        </label>
        <div className="flex gap-2">
          <input
            ref={inputRef}
            id="message"
            value={draft}
            maxLength={MAX_MESSAGE_CHARS}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="e.g. Aaj kitni sale hui?"
            className="min-h-14 min-w-0 flex-1 rounded-xl border border-line bg-card px-4 text-lg outline-none focus:border-brand focus:ring-2 focus:ring-brand-soft"
          />
          <button type="submit" disabled={busy || !draft.trim()} className="min-h-14 rounded-xl bg-brand px-6 text-lg font-bold text-white hover:bg-brand-dark disabled:opacity-50">
            Send
          </button>
        </div>
        {messages.length > 0 && (
          <button
            type="button"
            onClick={() => {
              stopSpeaking();
              setMessages([]);
              memory.current = { summary: "", from: 0 };
              setError("");
            }}
            className="min-h-12 self-start rounded-xl border border-line bg-card px-4 text-base font-semibold hover:border-brand"
          >
            Start over
          </button>
        )}
      </form>


    </main>
  );
}

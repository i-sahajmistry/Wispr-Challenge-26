"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { canSpeak, speak, stopSpeaking, unlockAudio, warmUpVoices } from "@/components/speak";
import { HelpIcon, MicIcon, MuteIcon, StopIcon, VolumeIcon } from "@/components/ui/icons";
import { useSarvamKey } from "@/components/useSarvamKey";
import { useVoiceInput } from "@/components/useVoiceInput";
import { useVoiceSettings } from "@/components/voiceSettings";
import { useI18n } from "@/lib/i18n/client";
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

/** Said alone, these pause the conversation instead of being sent. */
const PAUSE_WORDS = /^(stop|pause|bas|ruko|ruk jao|रुको|बस|रुक जाओ)[.!। ]*$/i;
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

/**
 * The assistant screen: speak → speech-to-text → LLM → reply read aloud.
 * `initialQuery` sends a "Try saying" example straight away; `autoListen` opens the mic on arrival.
 * The server's providers come in as a prop, so the mic can open the moment the page shows,
 * while the browser still counts the owner's tap on Home as fresh.
 */
/** Hindi if the words are in Devanagari or the transcriber says Hindi; English if it says so; otherwise the app language. */
const detect = (text: string, code: string | null | undefined, fallback: "en" | "hi"): "en" | "hi" => (/[\u0900-\u097F]/.test(text) || code?.startsWith("hi") ? "hi" : code ? "en" : fallback);

export default function VoiceChat({
  providers,
  initialQuery,
  autoListen,
  task,
  examples,
  embedded,
}: {
  providers: VoiceProviders;
  initialQuery?: string;
  autoListen?: boolean;
  task?: string;
  examples?: { ask: string[]; sale: string[] };
  /** On the home screen: no page chrome, the conversation happens right where the mic is. */
  embedded?: boolean;
}) {
  const { t, locale } = useI18n();
  const [saved, setVoice] = useVoiceSettings();
  // Speech in and out follows the app-wide language (the switch in the sidebar / top bar).
  const lang = locale === "hi" ? "hi-IN" : "en-IN";
  const settings = useMemo(() => ({ ...saved, lang }) as typeof saved, [saved, lang]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  // What the conversation was about before the recent messages: a summary from the server, and the
  // index of the first message it doesn't cover yet (only those are sent again).
  const memory = useRef({ summary: "", from: 0 });
  const sentFrom = useRef(0);
  // The language the owner last spoke (detected from the transcript): replies are written and read out in it.
  const heard = useRef<"en" | "hi">(locale);
  const inputRef = useRef<HTMLInputElement>(null);
  // The owner's last message was spoken: when the reply asks something, the mic turns on again
  // (after the reply is read out), so they can just answer.
  const spokeLast = useRef(false);
  const startListening = useRef<() => void>(() => undefined);
  // One tap starts a conversation that keeps listening after every reply, until paused.
  const [session, setSession] = useState(false);
  const sessionRef = useRef(false);
  const quiet = useRef(0);
  const recorded = useRef(false);
  const setSessionOn = (on: boolean) => {
    sessionRef.current = on;
    setSession(on);
  };
  // Bumped by anything the owner does next, so a late "start listening" from an old reply is dropped.
  const turn = useRef(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [speaking, setSpeaking] = useState(false);
  const sarvam = useSarvamKey();
  const chatRef = useRef<HTMLElement>(null);
  const started = useRef(false);
  // On Home, once the mic box scrolls out of view a slim copy of its controls sticks to the top.
  const panelRef = useRef<HTMLElement>(null);
  const [docked, setDocked] = useState(false);
  useEffect(() => {
    const el = panelRef.current;
    if (!embedded || !el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setDocked(!e.isIntersecting && e.boundingClientRect.top < 0), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, [embedded]);

  useEffect(() => warmUpVoices(), []);

  // Only the conversation box scrolls, never the whole page (that moved the mic out from under the owner).
  useEffect(() => {
    chatRef.current?.scrollTo({ top: chatRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, busy]);

  // The entry preview still waiting for "haan" / "nahi", if any.
  const waiting = messages.findLast((m) => m.pending?.status === "waiting")?.pending?.id ?? null;

  /** Post a message (or a Confirm/Cancel tap) and show the reply. */
  const exchange = useCallback(
    async (said: string, request: (history: Message[]) => Promise<Response>) => {
      setError("");
      setDraft("");
      const myTurn = ++turn.current;
      let listenAfter = false;
      const history: Message[] = [...messages, { role: "user" as const, content: said }];
      setMessages(history);
      setBusy(true);
      try {
        const res = await request(history);
        const data = (await res.json()) as Reply & { error?: string };
        if (!res.ok) throw new Error(data.error ? t(data.error) : t("Could not get a reply."));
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
        const asks = sessionRef.current;
        const listen = () => {
          if (asks && turn.current === myTurn) startListening.current();
        };
        if (settings.readAloud && canSpeak()) {
          setSpeaking(true);
          speak(data.reply, { ...settings, lang: heard.current === "hi" ? "hi-IN" : "en-IN" }, {
            natural: providers.tts === "sarvam" || Boolean(sarvam.key),
            headers: sarvam.headers,
            onEnd: () => {
              setSpeaking(false);
              listen();
            },
          });
        } else listenAfter = asks;
      } catch (e) {
        setError(e instanceof Error ? e.message : t("Could not get a reply."));
      } finally {
        setBusy(false);
      }
      if (listenAfter && turn.current === myTurn) startListening.current();
    },
    [messages, settings, providers.tts, sarvam.key, sarvam.headers, t],
  );

  const send = useCallback(
    async (text: string, customerId?: string, code?: string | null) => {
      const msg = text.trim().slice(0, MAX_MESSAGE_CHARS);
      if (!msg) return;
      heard.current = detect(msg, code, locale);
      const replyLocale = heard.current;
      await exchange(msg, (history) => {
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
            locale: replyLocale,
            summary: memory.current.summary || undefined,
            customerId,
          }),
        });
      });
    },
    [exchange, sarvam.headers, waiting, locale],
  );

  const decide = (id: string, decision: "confirm" | "cancel", said?: string) => {
    unlockAudio();
    stopSpeaking();
    spokeLast.current = false;
    void exchange(said ?? (decision === "confirm" ? t("Yes, save it") : t("Cancel")), () =>
      fetch("/api/assistant/decide", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, decision, locale: heard.current }),
      }),
    );
  };

  const voice = useVoiceInput({
    // With the visitor's own Sarvam key, audio always goes to the server for Sarvam to transcribe.
    provider: sarvam.key ? "server" : providers.speechInput,
    // Server transcription (Sarvam) detects Hindi / English / Hinglish by itself.
    lang: sarvam.key || providers.speechInput === "server" ? "auto" : lang,
    headers: sarvam.headers,
    onTranscript: (text, code) => {
      quiet.current = 0;
      recorded.current = false;
      spokeLast.current = true;
      if (PAUSE_WORDS.test(text.trim())) return pause();
      void send(text, undefined, code);
    },
    onError: (m) => {
      // Silence or an empty recording is normal in a long conversation: listen again, pause after a few.
      if (/no-speech|aborted|couldn't hear|hear anything|transcribe/i.test(m)) return;
      setError(m);
      setSessionOn(false);
    },
  });

  // After a reply is read out, the mic turns on again by itself while the conversation is on.
  useEffect(() => {
    startListening.current = () => {
      if (sessionRef.current && voice.state === "idle") voice.start();
    };
  }, [voice]);
  useEffect(() => {
    if (voice.state === "recording") recorded.current = true;
  }, [voice.state]);
  // Listening ended with nothing said: listen again; after a few silent rounds, pause.
  useEffect(() => {
    if (!session || voice.state !== "idle" || busy || speaking) return;
    const id = setTimeout(() => {
      if (!sessionRef.current) return;
      const silentRound = recorded.current;
      recorded.current = false;
      if (silentRound && ++quiet.current > 4) {
        setError(t("I'm paused. Tap the mic to continue."));
        setSessionOn(false);
        return;
      }
      startListening.current();
    }, 600);
    return () => clearTimeout(id);
  }, [session, voice.state, busy, speaking, t]);
  useEffect(
    () => () => {
      sessionRef.current = false;
      stopSpeaking();
    },
    [],
  );

  function pause() {
    turn.current++;
    stopSpeaking();
    voice.stop();
    setSpeaking(false);
    setSessionOn(false);
  }

  // Arriving from a "Try saying" chip or a mic button: act once, straight away.
  useEffect(() => {
    if (started.current || (!initialQuery && !autoListen)) return;
    // Deferred so the first render with the known providers has committed (and React strict mode's
    // double effect run is cancelled cleanly).
    const t = setTimeout(() => {
      started.current = true;
      if (initialQuery) void send(initialQuery);
      else {
        setSessionOn(true);
        voice.start();
      }
    }, 0);
    return () => clearTimeout(t);
  }, [initialQuery, autoListen, send, voice]);

  const recording = voice.state === "recording";
  const processing = voice.state === "processing" || busy;
  const status = recording
    ? t("Listening… just talk")
    : voice.state === "processing"
      ? t("Understanding…")
      : busy
        ? t("Thinking…")
        : speaking
          ? t("Speaking…")
          : session
            ? t("Getting ready…")
            : messages.length
              ? t("Paused. Tap the mic to continue.")
              : t("Tap and speak");
  /**
   * The mic:
   * - recording: a tap stops recording. What was said is still answered, but the mic does not turn
   *   itself back on afterwards (the hands-free conversation ends here);
   * - a reply being read out: a tap cuts it off and starts recording the next command;
   * - idle: a tap starts recording;
   * - working out the answer: nothing (the reply is on its way).
   * Stop (below) ends everything, including a reply being read out.
   */
  const tapMic = () => {
    unlockAudio();
    if (recording) {
      turn.current++;
      setSessionOn(false);
      voice.stop();
      return;
    }
    if (processing) return;
    turn.current++;
    quiet.current = 0;
    recorded.current = false;
    setError("");
    stopSpeaking();
    setSpeaking(false);
    setSessionOn(true);
    voice.start();
  };
  /** Stop: silence the reply and stop listening. */
  const stopAll = () => {
    unlockAudio();
    pause();
  };
  /** Mute: replies are shown but not read out (until unmuted). Muting also cuts off the current reply. */
  const toggleMute = () => {
    unlockAudio();
    if (settings.readAloud) {
      stopSpeaking();
      setSpeaking(false);
    }
    setVoice({ readAloud: !settings.readAloud });
  };
  const canStop = session || speaking || recording;
  const suggestions = (task === "sale" ? examples?.sale : examples?.ask) ?? [];

  const micLabel = recording ? t("Done speaking") : speaking ? t("Interrupt and speak") : t("Tap and speak");
  const micTone = recording ? "bg-danger shadow-red-900/25" : "bg-brand shadow-emerald-900/25 hover:bg-brand-dark";
  const controls = (compact: boolean) => {
    const size = compact ? "h-11 w-11" : "min-h-12 flex-1 whitespace-nowrap px-2 sm:flex-none sm:px-4";
    return (
      <div className={`flex shrink-0 items-center gap-2 ${compact ? "" : "w-full sm:w-auto"}`}>
        <button
          type="button"
          onClick={stopAll}
          disabled={!canStop}
          aria-label={t("Stop")}
          title={t("Stop")}
          className={`flex ${size} items-center justify-center gap-2 rounded-full border border-line bg-card text-base font-semibold text-ink hover:border-danger hover:text-danger disabled:opacity-40 disabled:hover:border-line disabled:hover:text-ink`}
        >
          <StopIcon size={20} />
          {!compact && t("Stop")}
        </button>
        <button
          type="button"
          onClick={toggleMute}
          aria-pressed={!settings.readAloud}
          aria-label={settings.readAloud ? t("Mute replies") : t("Unmute replies")}
          title={settings.readAloud ? t("Mute replies") : t("Unmute replies")}
          className={`flex ${size} items-center justify-center gap-2 rounded-full border text-base font-semibold ${settings.readAloud ? "border-line bg-card text-ink hover:border-brand" : "border-warn-mark bg-warn-soft text-warn"}`}
        >
          {settings.readAloud ? <VolumeIcon size={20} /> : <MuteIcon size={20} />}
          {!compact && (settings.readAloud ? t("Mute") : t("Muted"))}
        </button>
        <Link
          href="/help#voice"
          aria-label={t("What can I say?")}
          title={t("What can I say?")}
          className={`flex ${size} items-center justify-center gap-2 rounded-full border border-line bg-card text-base font-semibold text-ink hover:border-brand`}
        >
          <HelpIcon size={20} />
          {!compact && t("Help")}
        </Link>
      </div>
    );
  };

  const micPanel = (
    <section ref={panelRef} className="flex flex-col gap-3 rounded-3xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-emerald-50 p-4 shadow-sm sm:p-6">
      <div className="flex flex-wrap items-center gap-4">
        <button
          type="button"
          onClick={tapMic}
          disabled={processing}
          aria-pressed={recording}
          aria-label={micLabel}
          className={`relative flex h-20 w-20 shrink-0 items-center justify-center rounded-full text-white shadow-xl transition enabled:hover:scale-[1.03] disabled:opacity-60 sm:h-28 sm:w-28 ${micTone}`}
        >
          {(recording || !session) && <span className={`absolute inset-0 animate-ping rounded-full opacity-20 ${recording ? "bg-danger" : "bg-brand"}`} />}
          {recording ? <StopIcon size={44} className="relative size-9 sm:size-11" /> : <MicIcon size={52} className="relative size-10 sm:size-[52px]" />}
        </button>
        <div className="min-w-0 flex-1">
          <p className="min-h-7 text-xl font-bold sm:text-[24px]" aria-live="polite" data-testid="voice-status">{status}</p>
          <p className="mt-0.5 text-sm text-muted sm:text-base">
            {session ? t("I keep listening. Say “stop” to pause.") : embedded ? t("Ask or record sales, cash, stock and credit, in Hindi or English. Nothing is saved until you confirm.") : t("🔒 Audio is not saved. Never share OTPs, bank details or Aadhaar.")}
          </p>
        </div>
        {controls(false)}
      </div>
      {recording && voice.liveText && <p className="w-full rounded-xl border border-line bg-card p-3 text-lg">{voice.liveText}</p>}
      {!providers.sarvamKeySet && !sarvam.key && (
        <div role="status" data-testid="key-not-set" className="flex flex-col gap-1 rounded-xl border border-amber-200 bg-warn-soft p-3 text-sm text-warn sm:text-base">
          <p className="font-bold">⚠ {t("Key not set: Sarvam API key")}</p>
          <p>{t("Voice runs in basic mode: your browser's speech recognition and keyword matching. Everything else works.")}</p>
          <p>
            {t("To turn on Sarvam voice, add {name} to {file} and restart the server, or", { name: "SARVAM_API_KEY", file: "web/.env.local" })}{" "}
            <Link href="/settings" className="font-semibold underline">
              {t("paste your key in Voice settings")}
            </Link>
            .
          </p>
        </div>
      )}
      {messages.length === 0 && suggestions.length > 0 && (
        <div aria-label={t("Try saying")} className="flex flex-wrap items-center gap-2 border-t border-emerald-100 pt-3">
          <p className="text-sm font-semibold text-muted">{t("Try saying:")}</p>
          <div className="contents">
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                disabled={processing}
                onClick={() => {
                  unlockAudio();
                  void send(s);
                }}
                className="min-h-11 rounded-full border border-line bg-card px-3.5 text-sm font-medium shadow-sm hover:border-brand disabled:opacity-60 sm:text-base"
              >
                “{s}”
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );

  // The slim bar that takes over when the mic box has scrolled away (Home only).
  const dockBar = embedded && docked && (
    // Phones and tablets: just above the bottom tab bar, where the thumb is. Desktop: at the top.
    <div className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-1/2 z-40 w-[min(36rem,calc(100%-2rem))] -translate-x-1/2 lg:bottom-auto lg:left-[calc(50%+8rem)] lg:top-3">
      <div className="flex items-center gap-3 rounded-full border border-emerald-200 bg-card/95 p-1.5 pr-2 shadow-lg backdrop-blur">
        <button
          type="button"
          onClick={tapMic}
          disabled={processing}
          aria-pressed={recording}
          aria-label={micLabel}
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white shadow disabled:opacity-60 ${micTone}`}
        >
          {recording ? <StopIcon size={20} /> : <MicIcon size={22} />}
        </button>
        <p className="min-w-0 flex-1 truncate text-base font-semibold" aria-hidden="true">{status}</p>
        {controls(true)}
      </div>
    </div>
  );

  const Root = embedded ? "div" : "main";
  return (
    <Root className={embedded ? "flex w-full flex-col gap-4" : "mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8"}>
      {!embedded && (
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold leading-tight sm:text-[32px]">{task === "sale" ? t("Record a Sale") : t("Voice assistant")}</h1>
          <p className="text-lg text-muted">
            {task === "sale" ? t("Say the items, quantity and payment. We will ask you before saving anything.") : t("Speak or type in Hindi or English. We will ask you before saving anything.")}
          </p>
        </div>
      )}

      {micPanel}

      {messages.length > 0 && (
        <section ref={chatRef} className="flex max-h-[32rem] flex-col gap-3 overflow-y-auto" aria-label={t("Conversation")}>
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
                      {t("✓ Save")}
                    </button>
                    <button
                      type="button"
                      disabled={processing}
                      onClick={() => decide(m.pending!.id, "cancel")}
                      className="min-h-14 rounded-xl border border-line bg-card px-5 text-lg font-semibold hover:border-danger hover:text-danger disabled:opacity-60"
                    >
                      {t("Cancel")}
                    </button>
                  </div>
                  <p className="text-base text-muted">{t("Something wrong? Say the correction, like “no, 3 kg”.")}</p>
                </div>
              )}
              {m.undo && (
                <div className="flex w-full max-w-md flex-wrap items-center gap-3 self-start rounded-xl border border-line bg-card p-3">
                  {m.undo.status === "waiting" ? (
                    <>
                      <p className="flex-1 text-base text-muted">{t("Made a mistake? You can take it back for 15 minutes.")}</p>
                      <button
                        type="button"
                        disabled={processing}
                        onClick={() => decide(m.undo!.id, "confirm", t("Undo"))}
                        className="min-h-12 rounded-xl border border-danger px-5 text-base font-bold text-danger hover:bg-danger-soft disabled:opacity-60"
                      >
                        ↶ {t("Undo")}
                      </button>
                    </>
                  ) : (
                    <p className="text-base font-semibold text-faint">{m.undo.status === "confirmed" ? t("↶ Taken back") : t("Could not undo")}</p>
                  )}
                </div>
              )}
              {m.pending && m.pending.status !== "waiting" && (
                <p className={`self-start text-base font-semibold ${m.pending.status === "confirmed" ? "text-brand-dark" : "text-faint"}`}>
                  {m.pending.status === "confirmed" ? t("✓ Saved") : t("Not saved")}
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
      {dockBar}

      {error && (
        <p role="alert" className="rounded-xl border border-red-200 bg-danger-soft p-4 text-lg font-medium text-danger">
          {error}
        </p>
      )}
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
          {t("Or type here")}
        </label>
        <div className="flex gap-2">
          <input
            ref={inputRef}
            id="message"
            value={draft}
            maxLength={MAX_MESSAGE_CHARS}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={t("e.g. How much did we sell today?")}
            className="min-h-14 min-w-0 flex-1 rounded-xl border border-line bg-card px-4 text-lg outline-none focus:border-brand focus:ring-2 focus:ring-brand-soft"
          />
          <button type="submit" disabled={busy || !draft.trim()} className="min-h-14 rounded-xl bg-brand px-6 text-lg font-bold text-white hover:bg-brand-dark disabled:opacity-50">
            {t("Send")}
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
            {t("Start over")}
          </button>
        )}
      </form>


    </Root>
  );
}

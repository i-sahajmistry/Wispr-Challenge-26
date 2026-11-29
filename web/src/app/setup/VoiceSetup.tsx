"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { onboardAction } from "@/app/actions";
import { canSpeak, speak, stopSpeaking, unlockAudio, warmUpVoices } from "@/components/speak";
import { MicIcon } from "@/components/ui/icons";
import { Card } from "@/components/ui/kit";
import { useSarvamKey } from "@/components/useSarvamKey";
import { useVoiceInput } from "@/components/useVoiceInput";
import { useVoiceSettings } from "@/components/voiceSettings";
import { useI18n } from "@/lib/i18n/client";
import { blockers, emptyDraft, type Block, type Draft } from "@/lib/setupAgent/draft";
import { toOnboardInput } from "@/lib/setupAgent/save";
import type { Starter } from "./Wizard";

type Msg = { role: "user" | "assistant"; content: string };
type AgentReply = { reply: string; reask?: boolean; replyLang?: "en" | "hi"; blocked?: boolean; draft: Draft; ready: boolean; missing: string[]; awaitingConfirm: boolean; confirm: boolean; error?: string; unavailable?: boolean };

/** Said alone, these pause the conversation instead of being sent. */
const PAUSE_WORDS = /^(stop|pause|bas|ruko|ruk jao|रुको|बस|रुक जाओ)[.!। ]*$/i;

/**
 * Voice-first setup: tap the mic once and talk. The conversation keeps listening after every reply
 * (no more tapping), the assistant fills in a visible draft, and nothing reaches the database until
 * the owner approves the summary, by saying yes or tapping "Open my shop".
 */
export default function VoiceSetup(props: {
  starters: Starter[];
  currentShop: string | null;
  hasData: boolean;
  speechInput: "server" | "browser";
  naturalVoice: boolean;
  draft: Draft;
  onDraft: (d: Draft) => void;
  onSwitchToForm: () => void;
}) {
  const { starters, hasData, currentShop, draft, onDraft } = props;
  const router = useRouter();
  const { t, locale } = useI18n();
  const [saved] = useVoiceSettings();
  const lang = locale === "hi" ? "hi-IN" : "en-IN";
  const settings = useMemo(() => ({ ...saved, lang }) as typeof saved, [saved, lang]);
  const sarvam = useSarvamKey();

  const [messages, setMessages] = useState<Msg[]>([]);
  const [session, setSession] = useState(false);
  const [busy, setBusy] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState("");
  const [typed, setTyped] = useState("");
  const [awaitingConfirm, setAwaitingConfirm] = useState(false);
  const [confirmingWipe, setConfirmingWipe] = useState(false);
  const [saving, startSaving] = useTransition();
  const [history, setHistory] = useState<Draft[]>([]);

  // Refs hold what asynchronous callbacks (speech end, fetch) must read fresh.
  const sessionRef = useRef(false);
  const draftRef = useRef(draft);
  const messagesRef = useRef<Msg[]>([]);
  const awaitRef = useRef(false);
  const turn = useRef(0);
  const quiet = useRef(0);
  const listen = useRef<() => void>(() => undefined);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  useEffect(() => warmUpVoices(), []);
  // Scroll only the conversation box, never the page (the page jumping moved the mic out from under the owner).
  const chatRef = useRef<HTMLElement>(null);
  useEffect(() => {
    chatRef.current?.scrollTo({ top: chatRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, busy]);

  const setSessionOn = (on: boolean) => {
    sessionRef.current = on;
    setSession(on);
  };
  const addMessage = (m: Msg) => {
    messagesRef.current = [...messagesRef.current, m];
    setMessages(messagesRef.current);
  };

  const blockLabel = useCallback(
    (b: Block) =>
      ({ shop: t("shop name"), city: t("city"), products: t("at least one product"), buy: t("buying price of {name}", { name: b.name ?? "" }), stock: t("stock in hand of {name}", { name: b.name ?? "" }), date: t("due date of {name}", { name: b.name ?? "" }) })[b.kind],
    [t],
  );

  /** Say it aloud, then (if the conversation is still on) listen again, with no tap. */
  const say = useCallback(
    (text: string, then: "listen" | "stay" = "listen", spoken?: "en" | "hi") => {
      const myTurn = turn.current;
      const done = () => {
        setSpeaking(false);
        if (then === "listen" && sessionRef.current && turn.current === myTurn) setTimeout(() => listen.current(), 150);
      };
      if (settings.readAloud && canSpeak()) {
        setSpeaking(true);
        speak(text, spoken ? { ...settings, lang: spoken === "hi" ? "hi-IN" : "en-IN" } : settings, { natural: props.naturalVoice || Boolean(sarvam.key), headers: sarvam.headers, onEnd: done });
      } else done();
    },
    [settings, props.naturalVoice, sarvam.key, sarvam.headers],
  );

  const save = useCallback(
    (d: Draft, wipeOk: boolean) => {
      if (blockers(d).length) return;
      if (hasData && !wipeOk) {
        setConfirmingWipe(true);
        setSessionOn(false);
        stopSpeaking();
        return;
      }
      setSessionOn(false);
      stopSpeaking();
      startSaving(async () => {
        const r = await onboardAction(toOnboardInput(d, starters));
        if (!r.ok) {
          setError(r.error);
          setConfirmingWipe(false);
          return;
        }
        const done = t("Your shop is open! You can record your first sale now.");
        addMessage({ role: "assistant", content: done });
        say(done, "stay");
        router.push("/");
        router.refresh();
      });
    },
    [hasData, starters, say, t, router],
  );

  /** One turn: send what was said with the draft so far, show the reply, keep the conversation going. */
  const send = useCallback(
    async (said: string) => {
      const text = said.trim().slice(0, 1500);
      if (!text) return;
      const myTurn = ++turn.current;
      stopSpeaking();
      setError("");
      addMessage({ role: "user", content: text });
      setBusy(true);
      try {
        const sendable = messagesRef.current.slice(messagesRef.current.findIndex((m) => m.role === "user"));
        const res = await fetch("/api/setup-agent", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messages: sendable.slice(-12), draft: draftRef.current, locale, awaitingConfirm: awaitRef.current }),
        });
        const data = (await res.json()) as AgentReply;
        if (turn.current !== myTurn) return; // the owner moved on
        if (!res.ok) throw new Error(data.error ?? t("Something went wrong. Nothing was saved, please try again."));
        quiet.current = 0;
        setHistory((h) => [...h.slice(-19), draftRef.current]);
        draftRef.current = data.draft;
        onDraft(data.draft);
        awaitRef.current = data.awaitingConfirm;
        setAwaitingConfirm(data.awaitingConfirm);
        // On approval the model's goodbye is not shown or spoken: the app says "open" only after the save works.
        if (data.confirm) save(data.draft, false);
        else {
          const text = data.blocked ? t("Before I can open the shop I still need: {list}.", { list: blockers(data.draft).map(blockLabel).join(", ") }) : data.reask ? t("Everything is noted. Shall I open the shop now?") : data.reply;
          addMessage({ role: "assistant", content: text });
          say(text, "listen", data.blocked || data.reask ? undefined : data.replyLang);
        }
      } catch (e) {
        if (turn.current !== myTurn) return;
        const m = e instanceof Error ? e.message : String(e);
        setError(m);
        say(m); // spoken too, then it listens again so the owner can just repeat
      } finally {
        if (turn.current === myTurn) setBusy(false);
      }
    },
    [locale, onDraft, save, say, t, blockLabel],
  );

  const voice = useVoiceInput({
    provider: sarvam.key ? "server" : props.speechInput,
    // Sarvam transcribes on the server: let it detect Hindi / English / Hinglish itself.
    lang: sarvam.key || props.speechInput === "server" ? "auto" : lang,
    headers: sarvam.headers,
    onTranscript: (said) => {
      quiet.current = 0;
      recorded.current = false;
      if (PAUSE_WORDS.test(said.trim())) return pause();
      void send(said);
    },
    onError: (m) => {
      // Silence is normal in a long conversation: the effect below listens again, and pauses after a few rounds.
      // A failed or empty transcription is treated like silence: listen again, pause after a few.
      if (/no-speech|aborted|couldn't hear|hear anything|transcribe/i.test(m)) return;
      setError(m);
      setSessionOn(false);
    },
  });
  useEffect(() => {
    listen.current = () => {
      if (sessionRef.current && voice.state === "idle") voice.start();
    };
  }, [voice]);
  // Listening ended with nothing said (or after an error that left the mic idle): listen again
  // by itself, so the owner never has to tap again. After three silent rounds it pauses.
  const recorded = useRef(false);
  useEffect(() => {
    if (voice.state === "recording") recorded.current = true;
  }, [voice.state]);
  useEffect(() => {
    if (!session || voice.state !== "idle" || busy || speaking || saving || confirmingWipe) return;
    const id = setTimeout(() => {
      if (!sessionRef.current) return;
      // Only a recording that ended with nothing said counts as a silent round; a mic that has not
      // opened yet (or a failed start) is not the owner's silence.
      const silentRound = recorded.current;
      recorded.current = false;
      if (silentRound && ++quiet.current > 4) {
        setError(t("I'm paused. Tap the mic to continue."));
        setSessionOn(false);
        return;
      }
      listen.current();
    }, 600);
    return () => clearTimeout(id);
  }, [session, voice.state, busy, speaking, saving, confirmingWipe, t]);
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

  /** The one tap: starts the conversation (and ends it if tapped again). */
  const toggle = async () => {
    unlockAudio();
    if (session) return pause();
    setError("");
    // Check the microphone right here, inside the tap, so a missing / busy / blocked mic is named
    // instead of failing silently a few seconds later. (Skipped when the server transcribes audio.)
    if (navigator.mediaDevices?.getUserMedia) {
      try {
        (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((tr) => tr.stop());
      } catch (e) {
        const name = e instanceof DOMException ? e.name : "";
        setError(
          name === "NotAllowedError" || name === "SecurityError"
            ? t("Microphone access is blocked. Allow the microphone for this site (lock icon in the address bar), then tap again.")
            : name === "NotReadableError"
              ? t("The microphone is being used by another app or tab. Close it, then tap again.")
              : t("No microphone was found. Connect or enable one, then tap again. You can also type below."),
        );
        return;
      }
    }
    quiet.current = 0;
    setSessionOn(true);
    if (messagesRef.current.length === 0) {
      const hello = draft.shop.name ? t("Okay, tell me more.") : t("Namaste! Let's set up your shop. What is your shop's name?");
      addMessage({ role: "assistant", content: hello });
      say(hello);
    } else listen.current();
  };

  const undo = () => {
    const prev = history[history.length - 1];
    if (!prev) return;
    setHistory(history.slice(0, -1));
    draftRef.current = prev;
    onDraft(prev);
    awaitRef.current = false;
    setAwaitingConfirm(false);
  };

  const need = blockers(draft);
  const ready = need.length === 0;

  const recording = voice.state === "recording";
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
              : t("Tap the mic once, then just talk.");
  const empty = draft.products.length + draft.suppliers.length + draft.costs.length === 0 && !draft.shop.name && !draft.shop.city;

  return (
    <div className="flex flex-col gap-5">
      <Card className="sticky top-16 z-20 flex flex-col gap-2 border-brand/30 bg-gradient-to-br from-emerald-50 via-white to-emerald-50 p-3 shadow-lg sm:p-4 lg:top-3">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={toggle}
            disabled={saving}
            aria-pressed={session}
            aria-label={session ? t("Pause conversation") : t("Start talking")}
            className={`relative flex h-20 w-20 shrink-0 items-center justify-center rounded-full text-white shadow-xl transition disabled:opacity-60 ${session ? (recording ? "bg-danger" : "bg-brand-dark") : "bg-brand hover:scale-[1.03] hover:bg-brand-dark"}`}
          >
            {recording && <span className="absolute inset-0 animate-ping rounded-full bg-danger opacity-25" />}
            {session && !recording ? <span className="relative text-3xl" aria-hidden="true">{speaking ? "🔊" : "…"}</span> : <MicIcon size={38} className="relative" />}
          </button>
          <div className="min-w-0">
            <h2 className="text-lg font-bold leading-tight">{t("Talk to set up your shop")}</h2>
            <p className="min-h-6 text-lg font-semibold" aria-live="polite" data-testid="voice-status">{status}</p>
            <p className="hidden text-sm text-muted sm:block">{t("After this tap I keep listening. Say “stop” to pause. Nothing is saved until you approve.")}</p>
          </div>
        </div>
        {recording && voice.liveText && <p className="w-full rounded-xl border border-line bg-card p-2 text-base">{voice.liveText}</p>}
      </Card>

      {error && <p role="alert" className="rounded-xl border border-red-200 bg-danger-soft p-4 text-lg font-medium text-danger">{error}</p>}

      {messages.length > 0 && (
        <section ref={chatRef} className="flex max-h-72 flex-col gap-2 overflow-y-auto" aria-label={t("Conversation")}>
          {messages.slice(-8).map((m, i) => (
            <p key={i} className={`max-w-[88%] whitespace-pre-wrap rounded-2xl px-4 py-2 text-lg ${m.role === "user" ? "self-end rounded-br-md bg-brand text-white" : "self-start rounded-bl-md border border-line bg-card"}`}>{m.content}</p>
          ))}
          {busy && <p className="self-start rounded-2xl border border-line bg-card px-4 py-2 text-lg text-muted" aria-hidden="true">…</p>}
        </section>
      )}

      {confirmingWipe && (
        <Card className="flex flex-col gap-3 border-danger">
          <p className="text-lg font-semibold text-danger">{t("Opening this shop removes all current data ({shop}).", { shop: currentShop ?? "" })}</p>
          <div className="flex gap-3">
            <button type="button" disabled={saving} onClick={() => save(draftRef.current, true)} className="min-h-12 rounded-xl bg-danger px-5 text-base font-bold text-white disabled:opacity-50">{t("Yes, replace and open")}</button>
            <button type="button" onClick={() => setConfirmingWipe(false)} className="min-h-12 rounded-xl border border-line px-5 text-base font-semibold">{t("Cancel")}</button>
          </div>
        </Card>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={!ready || saving}
          onClick={() => save(draftRef.current, false)}
          className={`min-h-14 rounded-xl px-8 text-lg font-bold text-white disabled:opacity-40 ${awaitingConfirm ? "animate-pulse bg-brand-dark" : "bg-brand hover:bg-brand-dark"}`}
        >
          {saving ? t("Opening…") : awaitingConfirm ? t("Yes, open my shop") : t("Open my shop")}
        </button>
        <button type="button" onClick={undo} disabled={!history.length} className="min-h-12 rounded-xl border border-line px-4 text-base font-semibold disabled:opacity-40">↶ {t("Undo last change")}</button>
        <button type="button" onClick={props.onSwitchToForm} className="min-h-12 rounded-xl border border-line px-5 text-base font-semibold hover:border-brand">{t("Continue with the form")}</button>
        <button
          type="button"
          onClick={() => {
            pause();
            onDraft(emptyDraft());
            draftRef.current = emptyDraft();
            messagesRef.current = [];
            setMessages([]);
            setHistory([]);
            awaitRef.current = false;
            setAwaitingConfirm(false);
          }}
          className="min-h-12 rounded-xl px-4 text-base font-semibold text-muted hover:text-danger"
        >
          {t("Start over")}
        </button>
      </div>

      {!ready && !empty && <p className="text-sm text-muted">{t("Still needed to open the shop: {list}", { list: need.slice(0, 3).map(blockLabel).join(", ") + (need.length > 3 ? t(" and {n} more", { n: need.length - 3 }) : "") })}</p>}

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          unlockAudio();
          const v = typed;
          setTyped("");
          void send(v);
        }}
      >
        <input value={typed} onChange={(e) => setTyped(e.target.value)} maxLength={1500} aria-label={t("Or type here")} placeholder={t("Or type here")} className="min-h-12 min-w-0 flex-1 rounded-xl border border-line bg-card px-4 text-lg outline-none focus:border-brand focus:ring-2 focus:ring-brand-soft" />
        <button type="submit" disabled={busy || !typed.trim()} className="min-h-12 rounded-xl bg-slate-900 px-6 text-lg font-bold text-white disabled:opacity-50">{t("Send")}</button>
      </form>
    </div>
  );
}

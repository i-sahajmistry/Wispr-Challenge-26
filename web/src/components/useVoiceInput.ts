"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n/client";
import type { T } from "@/lib/i18n/core";
import { MAX_RECORDING_SECONDS } from "@/lib/limits";

export type SpeechProvider = "server" | "browser";
export type VoiceState = "idle" | "recording" | "processing";

/** Stop listening after this much quiet once the user has started speaking. */
const SILENCE_MS = 1800;
/** Microphone level (0–1 RMS) above which we count the user as speaking. */
const SPEECH_LEVEL = 0.02;

// Minimal typings for the browser Web Speech API (not in TypeScript's DOM lib).
interface RecognitionResultEvent {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
}
interface BrowserRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: RecognitionResultEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}
type RecognitionCtor = new () => BrowserRecognition;

function getRecognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/**
 * Tap to start listening. Listening stops on a second tap, after a short pause
 * once the user has spoken, or after MAX_RECORDING_SECONDS.
 * With "server", audio is recorded and sent to /api/transcribe (Sarvam or local Whisper); with "browser",
 * the browser's built-in recognition is used and shows live text.
 */
export function useVoiceInput(options: {
  provider: SpeechProvider;
  lang: string;
  /** Extra headers for /api/transcribe, e.g. the visitor's own Sarvam key. */
  headers?: Record<string, string>;
  onTranscript: (text: string, languageCode?: string | null) => void;
  onError: (message: string) => void;
}) {
  const { provider, lang } = options;
  const [state, setState] = useState<VoiceState>("idle");
  const [liveText, setLiveText] = useState("");
  const [secondsLeft, setSecondsLeft] = useState(MAX_RECORDING_SECONDS);

  const { t: translate } = useI18n();
  const tRef = useRef(translate);
  useEffect(() => {
    tRef.current = translate;
  });
  // Stable, so callbacks that call it do not re-create on every render.
  const t = useCallback<T>((en, vars) => tRef.current(en, vars), []);

  const callbacks = useRef(options);
  useEffect(() => {
    callbacks.current = options;
  });

  const stateRef = useRef<VoiceState>("idle");
  const setVoiceState = (s: VoiceState) => {
    stateRef.current = s;
    setState(s);
  };

  const recorderRef = useRef<MediaRecorder | null>(null);
  const recognitionRef = useRef<BrowserRecognition | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const silenceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const finalTextRef = useRef("");

  const clearTimers = () => {
    if (timerRef.current) clearInterval(timerRef.current);
    if (silenceRef.current) clearTimeout(silenceRef.current);
    timerRef.current = null;
    silenceRef.current = null;
  };

  const stop = useCallback(() => {
    clearTimers();
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
    recognitionRef.current?.stop();
  }, []);

  /** (Re)start the countdown that ends listening after a pause. */
  const armSilenceStop = useCallback(() => {
    if (silenceRef.current) clearTimeout(silenceRef.current);
    silenceRef.current = setTimeout(stop, SILENCE_MS);
  }, [stop]);

  const startTimer = useCallback(() => {
    setSecondsLeft(MAX_RECORDING_SECONDS);
    const started = Date.now();
    timerRef.current = setInterval(() => {
      const left = MAX_RECORDING_SECONDS - Math.floor((Date.now() - started) / 1000);
      setSecondsLeft(Math.max(0, left));
      if (left <= 0) stop();
    }, 250);
  }, [stop]);

  /** Watches the microphone level and stops after a pause that follows speech. */
  const watchLevel = useCallback(
    (stream: MediaStream) => {
      try {
        const ctx = new AudioContext();
        audioCtxRef.current = ctx;
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        ctx.createMediaStreamSource(stream).connect(analyser);
        const data = new Float32Array(analyser.fftSize);
        let heardSpeech = false;
        const tick = () => {
          if (stateRef.current !== "recording") return;
          analyser.getFloatTimeDomainData(data);
          let sum = 0;
          for (const v of data) sum += v * v;
          const rms = Math.sqrt(sum / data.length);
          if (rms > SPEECH_LEVEL) {
            heardSpeech = true;
            if (silenceRef.current) clearTimeout(silenceRef.current);
            silenceRef.current = null;
          } else if (heardSpeech && !silenceRef.current) {
            armSilenceStop();
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      } catch {
        // Level detection is a convenience; tapping to stop still works.
      }
    },
    [armSilenceStop],
  );

  const startServer = useCallback(async () => {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      callbacks.current.onError(t("Microphone access was blocked. Allow the microphone in your browser settings and try again."));
      return;
    }
    const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((t) =>
      MediaRecorder.isTypeSupported(t),
    );
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    recorder.onstop = async () => {
      clearTimers();
      stream.getTracks().forEach((t) => t.stop());
      void audioCtxRef.current?.close();
      audioCtxRef.current = null;
      const total = chunks.reduce((n, c) => n + c.size, 0);
      if (total < 1500) {
        // Stopped almost instantly: nothing was said, and the server cannot read a header-only clip.
        setVoiceState("idle");
        callbacks.current.onError(t("We couldn't hear anything. Please try again, a little closer to the mic."));
        return;
      }
      setVoiceState("processing");
      const type = recorder.mimeType || "audio/webm";
      const ext = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
      const form = new FormData();
      form.append("audio", new Blob(chunks, { type }), `speech.${ext}`);
      form.append("lang", lang);
      try {
        const res = await fetch("/api/transcribe", { method: "POST", body: form, headers: callbacks.current.headers });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ? t(data.error) : t("Could not transcribe the audio."));
        if (!data.transcript) throw new Error(t("We couldn't hear anything. Please try again, a little closer to the mic."));
        setVoiceState("idle");
        callbacks.current.onTranscript(data.transcript, data.languageCode);
      } catch (e) {
        setVoiceState("idle");
        callbacks.current.onError(e instanceof Error ? e.message : t("Could not transcribe the audio."));
      }
    };
    recorderRef.current = recorder;
    recorder.start(250);
    setVoiceState("recording");
    startTimer();
    watchLevel(stream);
  }, [lang, startTimer, watchLevel, t]);

  const startBrowser = useCallback(() => {
    const Ctor = getRecognitionCtor();
    if (!Ctor) {
      callbacks.current.onError(t("This browser can't recognise speech. Please use Chrome, or type your question below."));
      return;
    }
    const rec = new Ctor();
    rec.lang = lang;
    rec.continuous = true;
    rec.interimResults = true;
    finalTextRef.current = "";
    setLiveText("");
    rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalTextRef.current += r[0].transcript + " ";
        else interim += r[0].transcript;
      }
      setLiveText((finalTextRef.current + interim).trim());
      armSilenceStop(); // stop after a pause in speech
    };
    rec.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        callbacks.current.onError(t("Microphone access was blocked. Allow the microphone in your browser settings and try again."));
      } else if (e.error === "audio-capture") {
        callbacks.current.onError(t("No working microphone was found. Check that one is connected, not used by another app or tab, and allowed for this site."));
      } else if (e.error !== "no-speech" && e.error !== "aborted") {
        callbacks.current.onError(t("Speech recognition stopped ({error}). Please try again.", { error: e.error }));
      }
    };
    rec.onend = () => {
      clearTimers();
      const text = finalTextRef.current.trim();
      setVoiceState("idle");
      if (text) callbacks.current.onTranscript(text);
    };
    recognitionRef.current = rec;
    rec.start();
    setVoiceState("recording");
    startTimer();
  }, [lang, startTimer, armSilenceStop, t]);

  // Opening the microphone takes a moment (permission, device); a second start() in that gap
  // would open a second recorder, so it is ignored.
  const startingRef = useRef(false);
  const start = useCallback(() => {
    if (stateRef.current !== "idle" || startingRef.current) return;
    startingRef.current = true;
    if (typeof window !== "undefined") window.speechSynthesis?.cancel();
    setLiveText("");
    if (provider === "server") void startServer().finally(() => (startingRef.current = false));
    else {
      startBrowser();
      startingRef.current = false;
    }
  }, [provider, startServer, startBrowser]);

  const toggle = useCallback(() => {
    if (stateRef.current === "recording") stop();
    else start();
  }, [start, stop]);

  useEffect(() => () => stop(), [stop]);

  return { state, liveText, secondsLeft, toggle, start, stop };
}

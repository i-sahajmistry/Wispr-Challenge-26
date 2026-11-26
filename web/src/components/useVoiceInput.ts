"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MAX_RECORDING_SECONDS } from "@/lib/grievance";

export type SpeechProvider = "sarvam" | "browser";
export type VoiceState = "idle" | "recording" | "processing";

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
 * One tap starts listening, a second tap stops. Recording stops on its own after
 * MAX_RECORDING_SECONDS. With "sarvam", audio is recorded and sent to /api/transcribe;
 * with "browser", the browser's built-in recognition is used and shows live text.
 */
export function useVoiceInput(options: {
  provider: SpeechProvider;
  lang: string;
  onTranscript: (text: string) => void;
  onError: (message: string) => void;
}) {
  const { provider, lang } = options;
  const [state, setState] = useState<VoiceState>("idle");
  const [liveText, setLiveText] = useState("");
  const [secondsLeft, setSecondsLeft] = useState(MAX_RECORDING_SECONDS);

  const callbacks = useRef(options);
  useEffect(() => {
    callbacks.current = options;
  });

  const recorderRef = useRef<MediaRecorder | null>(null);
  const recognitionRef = useRef<BrowserRecognition | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const finalTextRef = useRef("");

  const clearTimer = () => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
  };

  const stop = useCallback(() => {
    clearTimer();
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
    recognitionRef.current?.stop();
  }, []);

  const startTimer = useCallback(() => {
    setSecondsLeft(MAX_RECORDING_SECONDS);
    const started = Date.now();
    timerRef.current = setInterval(() => {
      const left = MAX_RECORDING_SECONDS - Math.floor((Date.now() - started) / 1000);
      setSecondsLeft(Math.max(0, left));
      if (left <= 0) stop();
    }, 250);
  }, [stop]);

  const startSarvam = useCallback(async () => {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      callbacks.current.onError("Microphone access was blocked. Allow the microphone in your browser settings and try again.");
      return;
    }
    const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((t) =>
      MediaRecorder.isTypeSupported(t),
    );
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
    recorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      setState("processing");
      const type = recorder.mimeType || "audio/webm";
      const ext = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
      const form = new FormData();
      form.append("audio", new Blob(chunks, { type }), `speech.${ext}`);
      try {
        const res = await fetch("/api/transcribe", { method: "POST", body: form });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Could not transcribe the audio.");
        if (!data.transcript) throw new Error("We couldn't hear anything. Please try again, a little closer to the mic.");
        callbacks.current.onTranscript(data.transcript);
      } catch (e) {
        callbacks.current.onError(e instanceof Error ? e.message : "Could not transcribe the audio.");
      } finally {
        setState("idle");
      }
    };
    recorderRef.current = recorder;
    recorder.start();
    setState("recording");
    startTimer();
  }, [startTimer]);

  const startBrowser = useCallback(() => {
    const Ctor = getRecognitionCtor();
    if (!Ctor) {
      callbacks.current.onError("This browser can't recognise speech. Please use Chrome, or type your problem below.");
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
    };
    rec.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        callbacks.current.onError("Microphone access was blocked. Allow the microphone in your browser settings and try again.");
      } else if (e.error !== "no-speech" && e.error !== "aborted") {
        callbacks.current.onError(`Speech recognition stopped (${e.error}). Please try again.`);
      }
    };
    rec.onend = () => {
      clearTimer();
      const text = finalTextRef.current.trim();
      setState("idle");
      if (text) callbacks.current.onTranscript(text);
    };
    recognitionRef.current = rec;
    rec.start();
    setState("recording");
    startTimer();
  }, [lang, startTimer]);

  const toggle = useCallback(() => {
    if (state === "recording") return stop();
    if (state === "processing") return;
    setLiveText("");
    if (provider === "sarvam") void startSarvam();
    else startBrowser();
  }, [state, provider, stop, startSarvam, startBrowser]);

  useEffect(() => () => stop(), [stop]);

  return { state, liveText, secondsLeft, toggle };
}

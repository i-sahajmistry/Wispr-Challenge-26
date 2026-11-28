"use client";

import type { VoiceSettings } from "@/components/voiceSettings";
import { saySizes } from "@/lib/speech/hinglish";

/** Finds an installed voice for the language (e.g. "hi-IN"), falling back to any voice in that language family. */
function pickVoice(lang: string): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices();
  const base = lang.split("-")[0];
  return voices.find((v) => v.lang === lang) ?? voices.find((v) => v.lang.replace("_", "-").startsWith(base)) ?? null;
}

export function canSpeak(): boolean {
  return typeof window !== "undefined" && ("speechSynthesis" in window || "Audio" in window);
}

export function hasVoiceFor(lang: string): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window && pickVoice(lang) !== null;
}

// One audio element for natural-voice replies. Phones only let a page play sound it started
// from a tap, so the first tap anywhere "unlocks" it with a moment of silence.
let player: HTMLAudioElement | null = null;
let unlocked = false;
let playing: { url: string; finish: () => void } | null = null;
let request: AbortController | null = null;
/** A tenth of a second of silence (8-bit WAV), built here rather than shipped as a file. */
function silence(): string {
  const samples = 800;
  const buf = new ArrayBuffer(44 + samples);
  const v = new DataView(buf);
  const text = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  v.setUint32(4, 36 + samples, true);
  text(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, 8000, true);
  v.setUint32(28, 8000, true);
  v.setUint16(32, 1, true);
  v.setUint16(34, 8, true);
  text(36, "data");
  v.setUint32(40, samples, true);
  for (let i = 0; i < samples; i++) v.setUint8(44 + i, 128);
  return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
}

export function unlockAudio(): void {
  if (unlocked || typeof window === "undefined") return;
  unlocked = true;
  player ??= new Audio();
  player.src = silence();
  void player.play().catch(() => {
    unlocked = false; // try again on the next tap
  });
}

function speakWithBrowser(text: string, lang: string, pace: number, onEnd?: () => void): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window) || !text.trim()) {
    onEnd?.();
    return;
  }
  const synth = window.speechSynthesis;
  synth.cancel();
  const utterance = new SpeechSynthesisUtterance(saySizes(text, lang.startsWith("hi")).replace(/₹\s?/g, "Rs "));
  utterance.lang = lang;
  const voice = pickVoice(lang);
  if (voice) utterance.voice = voice;
  utterance.rate = 0.95 * pace;
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    onEnd?.();
  };
  utterance.onend = finish;
  utterance.onerror = finish;
  synth.speak(utterance);
  // Some browsers never fire onend; fall back to an estimate of the speaking time.
  setTimeout(finish, Math.min(15000, 1500 + text.length * 90));
}

/**
 * Reads a reply aloud. With a natural voice chosen and a Sarvam key available (the server's or
 * the visitor's), Sarvam speaks it, Hindi words in Devanagari so Hinglish sounds right; otherwise
 * (or if that fails) the browser's own voice does. onEnd runs once, when speaking stops for any reason.
 */
export function speak(
  text: string,
  settings: Pick<VoiceSettings, "lang" | "voice" | "pace">,
  options: { natural: boolean; headers?: Record<string, string>; onEnd?: () => void } = { natural: false },
): void {
  stopSpeaking();
  let ended = false;
  const onEnd = () => {
    if (ended) return;
    ended = true;
    options.onEnd?.();
  };
  if (!options.natural || settings.voice === "browser" || typeof window === "undefined") {
    speakWithBrowser(text, settings.lang, settings.pace, onEnd);
    return;
  }
  const controller = new AbortController();
  request = controller;
  fetch("/api/speak", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...options.headers },
    body: JSON.stringify({ text: text.slice(0, 1500), lang: settings.lang, voice: settings.voice, pace: settings.pace }),
    signal: controller.signal,
  })
    .then(async (res) => {
      if (!res.ok) throw new Error(`speak ${res.status}`);
      const url = URL.createObjectURL(await res.blob());
      if (controller.signal.aborted) return URL.revokeObjectURL(url);
      player ??= new Audio();
      const finish = () => {
        if (playing?.url !== url) return;
        playing = null;
        URL.revokeObjectURL(url);
        onEnd();
      };
      playing = { url, finish };
      player.onended = finish;
      player.onerror = finish;
      player.src = url;
      await player.play();
    })
    .catch((error: unknown) => {
      if (controller.signal.aborted) return onEnd();
      // Blocked autoplay, no key, or a network hiccup: the browser voice still answers.
      console.warn("natural voice unavailable, using the browser voice:", error instanceof Error ? error.message : error);
      playing = null;
      speakWithBrowser(text, settings.lang, settings.pace, onEnd);
    })
    .finally(() => {
      if (request === controller) request = null;
    });
}

export function stopSpeaking(): void {
  if (typeof window === "undefined") return;
  request?.abort();
  request = null;
  if (playing) {
    player?.pause();
    playing.finish();
  }
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
}

/** Voices load asynchronously in Chrome; call once early so they are ready when needed. */
export function warmUpVoices(): void {
  if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.getVoices();
}

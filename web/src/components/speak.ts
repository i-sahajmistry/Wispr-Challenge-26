"use client";

/** Finds an installed voice for the language (e.g. "hi-IN"), falling back to any voice in that language family. */
function pickVoice(lang: string): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices();
  const base = lang.split("-")[0];
  return (
    voices.find((v) => v.lang === lang) ??
    voices.find((v) => v.lang.replace("_", "-").startsWith(base)) ??
    null
  );
}

export function canSpeak(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

export function hasVoiceFor(lang: string): boolean {
  return canSpeak() && pickVoice(lang) !== null;
}

/**
 * Speaks text with the browser's built-in voices. Calls onEnd when finished
 * (also when speech fails or is unavailable), so callers can continue the flow.
 */
export function speak(text: string, lang: string, onEnd?: () => void): void {
  if (!canSpeak() || !text.trim()) {
    onEnd?.();
    return;
  }
  const synth = window.speechSynthesis;
  synth.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = lang;
  const voice = pickVoice(lang);
  if (voice) utterance.voice = voice;
  utterance.rate = 0.95;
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

export function stopSpeaking(): void {
  if (canSpeak()) window.speechSynthesis.cancel();
}

/** Voices load asynchronously in Chrome; call once early so they are ready when needed. */
export function warmUpVoices(): void {
  if (canSpeak()) window.speechSynthesis.getVoices();
}

"use client";

import { useCallback, useSyncExternalStore } from "react";

// How the assistant listens and talks, for this device. Kept in localStorage: a per-viewer
// convenience that falls back to the defaults when storage is blocked.

export type VoiceSettings = {
  /** Language the mic listens for and replies are read in. Hindi mode also covers Hinglish. */
  lang: "hi-IN" | "en-IN";
  readAloud: boolean;
  /** "female" / "male": Sarvam's natural voices (needs a Sarvam key); "browser": the phone's own voice. */
  voice: "female" | "male" | "browser";
  pace: number;
};

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = { lang: "hi-IN", readAloud: true, voice: "female", pace: 1 };

const STORAGE_KEY = "dukaan-cfo.voice-settings";
let current: VoiceSettings = DEFAULT_VOICE_SETTINGS;
let loaded = false;
const listeners = new Set<() => void>();

function load() {
  if (loaded) return;
  loaded = true;
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as Partial<VoiceSettings> | null;
    if (saved && typeof saved === "object") current = { ...DEFAULT_VOICE_SETTINGS, ...saved };
  } catch {
    // Blocked or corrupt storage: keep the defaults.
  }
}

export function getVoiceSettings(): VoiceSettings {
  load();
  return current;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function update(change: Partial<VoiceSettings>) {
  current = { ...getVoiceSettings(), ...change };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    // Storage blocked: the change still applies until the tab closes.
  }
  listeners.forEach((l) => l());
}

export function useVoiceSettings() {
  const settings = useSyncExternalStore(subscribe, getVoiceSettings, () => DEFAULT_VOICE_SETTINGS);
  const set = useCallback((change: Partial<VoiceSettings>) => update(change), []);
  return [settings, set] as const;
}

"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { SARVAM_KEY_HEADER } from "@/lib/apiKey";

const STORAGE_KEY = "dukaan-cfo.sarvam-key";
const OLD_STORAGE_KEY = "sarkar-saathi.sarvam-key"; // the name used by early builds

// A visitor's own Sarvam API key. Kept in memory for this tab, and in localStorage only when
// they tick "Remember on this device". Sent to this app's server with each request.
let current = { key: "", remembered: false };
let loaded = false;
const listeners = new Set<() => void>();

function load() {
  if (loaded) return;
  loaded = true;
  try {
    const stored = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(OLD_STORAGE_KEY);
    if (stored) current = { key: stored, remembered: true };
    if (localStorage.getItem(OLD_STORAGE_KEY) !== null) {
      if (stored) localStorage.setItem(STORAGE_KEY, stored);
      localStorage.removeItem(OLD_STORAGE_KEY);
    }
  } catch {
    // Storage blocked (private window or previews): start without a key.
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getKey = () => (load(), current.key);
const getRemembered = () => (load(), current.remembered);

function set(key: string, remembered: boolean) {
  current = { key, remembered };
  try {
    if (remembered && key) localStorage.setItem(STORAGE_KEY, key);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage blocked: the key still works for this tab.
  }
  listeners.forEach((l) => l());
}

export function useSarvamKey() {
  // The server render has no key; the browser picks up a remembered one after hydration.
  const key = useSyncExternalStore(subscribe, getKey, () => "");
  const remembered = useSyncExternalStore(subscribe, getRemembered, () => false);
  const save = useCallback((value: string, remember: boolean) => set(value, remember), []);
  const clear = useCallback(() => set("", false), []);
  const headers = useMemo(() => {
    const h: Record<string, string> = {};
    if (key) h[SARVAM_KEY_HEADER] = key;
    return h;
  }, [key]);
  return { key, remembered, save, clear, headers };
}

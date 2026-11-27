"use client";

import { useState } from "react";
import { looksLikeSarvamKey } from "@/lib/apiKey";

/** Lets a visitor paste their own Sarvam key so speech-to-text and the LLM both run on Sarvam. */
export default function SarvamKeyPanel(props: {
  activeKey: string;
  remembered: boolean;
  onSave: (key: string, remember: boolean) => void;
  onClear: () => void;
}) {
  const { activeKey, remembered, onSave, onClear } = props;
  const [draft, setDraft] = useState("");
  const [remember, setRemember] = useState(false);
  const [problem, setProblem] = useState("");

  const save = () => {
    const value = draft.trim();
    if (!looksLikeSarvamKey(value)) {
      setProblem("That doesn't look like a Sarvam API key. Copy it again from the Sarvam dashboard.");
      return;
    }
    setProblem("");
    onSave(value, remember);
    setDraft("");
  };

  return (
    <details className="rounded-2xl border border-neutral-200 p-4 text-sm dark:border-neutral-800">
      <summary className="cursor-pointer font-medium">
        Sarvam API key{" "}
        <span className={activeKey ? "text-green-700 dark:text-green-400" : "text-neutral-500"}>
          {activeKey ? `· using your key (…${activeKey.slice(-4)})` : "· optional"}
        </span>
      </summary>
      <div className="mt-3 flex flex-col gap-3">
        <p className="text-neutral-600 dark:text-neutral-300">
          Paste your own key to use Sarvam for both speech-to-text (Saaras) and form filling (Sarvam-105B). Get one free at{" "}
          <a className="underline" href="https://dashboard.sarvam.ai" target="_blank" rel="noreferrer">
            dashboard.sarvam.ai
          </a>
          . The key goes only to this app&apos;s server with your requests and is never stored there.
        </p>
        {activeKey ? (
          <div className="flex flex-wrap items-center gap-3">
            <span>
              Key ending in <code>…{activeKey.slice(-4)}</code>
              {remembered ? ", remembered on this device." : ", for this tab only."}
            </span>
            <button type="button" onClick={onClear} className="rounded-lg px-3 py-2 font-medium text-red-700 ring-1 ring-red-200 dark:text-red-300 dark:ring-red-900">
              Remove key
            </button>
          </div>
        ) : (
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            <label htmlFor="sarvam-key" className="sr-only">
              Sarvam API key
            </label>
            <div className="flex gap-2">
              <input
                id="sarvam-key"
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="sk_…"
                className="min-w-0 flex-1 rounded-lg border border-neutral-300 bg-white px-3 py-2 dark:border-neutral-700 dark:bg-neutral-900"
              />
              <button type="submit" disabled={!draft.trim()} className="rounded-lg bg-blue-700 px-4 py-2 font-medium text-white disabled:opacity-50">
                Use key
              </button>
            </div>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="h-4 w-4" />
              Remember on this device (don&apos;t tick on a shared computer)
            </label>
            {problem && <p className="text-red-700 dark:text-red-300">{problem}</p>}
          </form>
        )}
      </div>
    </details>
  );
}

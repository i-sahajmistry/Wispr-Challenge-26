"use client";

import { useState } from "react";
import { looksLikeSarvamKey } from "@/lib/apiKey";
import { useI18n } from "@/lib/i18n/client";

/** Lets a visitor paste their own Sarvam key so speech-to-text and the LLM both run on Sarvam. */
export default function SarvamKeyPanel(props: {
  activeKey: string;
  remembered: boolean;
  onSave: (key: string, remember: boolean) => void;
  onClear: () => void;
}) {
  const { t } = useI18n();
  const { activeKey, remembered, onSave, onClear } = props;
  const [draft, setDraft] = useState("");
  const [remember, setRemember] = useState(false);
  const [problem, setProblem] = useState("");

  const save = () => {
    const value = draft.trim();
    if (!looksLikeSarvamKey(value)) {
      setProblem(t("That doesn't look like a Sarvam API key. Copy it again from the Sarvam dashboard."));
      return;
    }
    setProblem("");
    onSave(value, remember);
    setDraft("");
  };

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-line bg-page p-4">
      <p className="text-lg font-semibold">
        {t("Sarvam API key")}{" "}
        <span className={activeKey ? "text-brand-dark" : "font-normal text-faint"}>{activeKey ? t("· using your key (…{last4})", { last4: activeKey.slice(-4) }) : t("· optional")}</span>
      </p>
      <p className="text-base text-muted">
        {t("Paste your own key to use Sarvam for both speech-to-text and answers. Get one free at")}{" "}
        <a className="font-semibold text-brand-dark underline" href="https://dashboard.sarvam.ai" target="_blank" rel="noreferrer">
          dashboard.sarvam.ai
        </a>
        . {t("The key goes only to this app's server with your requests and is never stored there.")}
      </p>
      {activeKey ? (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-base">
            {t("Key ending in")} <code>…{activeKey.slice(-4)}</code>
            {remembered ? t(", remembered on this device.") : t(", for this tab only.")}
          </span>
          <button type="button" onClick={onClear} className="min-h-12 rounded-xl border border-red-200 bg-card px-4 text-base font-semibold text-danger hover:bg-danger-soft">
            {t("Remove key")}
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
          <label htmlFor="sarvam-key" className="text-base font-semibold">
            {t("Your key")}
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
              className="min-h-12 min-w-0 flex-1 rounded-xl border border-line bg-card px-4 text-lg outline-none focus:border-brand focus:ring-2 focus:ring-brand-soft"
            />
            <button type="submit" disabled={!draft.trim()} className="min-h-12 rounded-xl bg-brand px-5 text-base font-bold text-white hover:bg-brand-dark disabled:opacity-50">
              {t("Use key")}
            </button>
          </div>
          <label className="flex min-h-12 items-center gap-3 text-base">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="h-5 w-5 accent-[var(--color-brand)]" />
            {t("Remember on this device (don't tick on a shared computer)")}
          </label>
          {problem && <p className="text-base font-medium text-danger">{problem}</p>}
        </form>
      )}
    </div>
  );
}

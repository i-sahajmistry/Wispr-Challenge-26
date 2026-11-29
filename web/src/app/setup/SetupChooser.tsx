"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { loadDemoAction } from "@/app/actions";
import { MicIcon } from "@/components/ui/icons";
import { Card } from "@/components/ui/kit";
import { useI18n } from "@/lib/i18n/client";
import { emptyDraft, type Draft } from "@/lib/setupAgent/draft";
import VoiceSetup from "./VoiceSetup";
import Wizard, { type Starter } from "./Wizard";

type Props = { starters: Starter[]; currentShop: string | null; hasData: boolean; speechInput: "server" | "browser"; naturalVoice: boolean; voiceAvailable: boolean };

/** Two ways in: fill the form step by step, or just talk. Switching keeps what was already said. */
export default function SetupChooser(props: Props) {
  const { t } = useI18n();
  const router = useRouter();
  const [mode, setMode] = useState<"choose" | "form" | "voice">("choose");
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [prefill, setPrefill] = useState<Draft | undefined>();
  const [pending, start] = useTransition();
  const [error, setError] = useState("");

  if (mode === "form") return <Wizard key={prefill ? "prefilled" : "blank"} starters={props.starters} currentShop={props.currentShop} hasData={props.hasData} speechInput={props.speechInput} prefill={prefill} onExit={() => setMode("choose")} />;
  if (mode === "voice")
    return (
      <div className="flex flex-col gap-4">
      <button type="button" onClick={() => setMode("choose")} className="min-h-11 self-start rounded-xl border border-line px-4 text-base font-bold hover:border-brand">← {t("Back")}</button>
      <VoiceSetup
        starters={props.starters}
        currentShop={props.currentShop}
        hasData={props.hasData}
        speechInput={props.speechInput}
        naturalVoice={props.naturalVoice}
        draft={draft}
        onDraft={setDraft}
        onSwitchToForm={() => {
          setPrefill(draft);
          setMode("form");
        }}
      />
      </div>
    );

  const card = "flex flex-col items-start gap-3 rounded-2xl border-2 p-6 text-left transition";
  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <button
          type="button"
          disabled={!props.voiceAvailable}
          onClick={() => setMode("voice")}
          className={`${card} border-brand bg-brand-soft/40 hover:bg-brand-soft/70 disabled:cursor-not-allowed disabled:opacity-60`}
        >
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-brand text-white"><MicIcon size={30} /></span>
          <span className="text-2xl font-bold">{t("Talk to set up")}</span>
          <span className="rounded-full bg-brand px-3 py-0.5 text-sm font-semibold text-white">{t("Fastest")}</span>
          {props.voiceAvailable ? (
            <span className="text-base text-muted">{t("Tap the mic once, then just talk: shop name, city, products, cash, costs. I write it down and you approve before anything is saved.")}</span>
          ) : (
            <span role="status" className="rounded-lg bg-warn-soft px-3 py-2 text-base font-semibold text-warn">
              ⚠ {t("Key not set: {name}. Voice setup is off, so use the form. To turn it on, add the key to {file} and restart the server.", { name: "ANTHROPIC_API_KEY", file: "web/.env.local" })}
            </span>
          )}
        </button>
        <button type="button" onClick={() => setMode("form")} className={`${card} border-line bg-card hover:border-brand`}>
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-page text-2xl" aria-hidden="true">📝</span>
          <span className="text-2xl font-bold">{t("Fill a form")}</span>
          <span className="text-base text-muted">{t("Five small steps with buttons and cards. You can still tap a mic on any field.")}</span>
        </button>
      </div>
      {!props.currentShop && <Card className="flex flex-wrap items-center justify-between gap-4">
        <p className="text-base text-muted">{props.currentShop ? t("Shop currently showing: {name}", { name: props.currentShop }) : t("Just looking around?")}</p>
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            if (props.hasData && !confirm(t("Bring back the demo shop (Gupta Store)? All current data will be replaced."))) return;
            start(async () => {
              const r = await loadDemoAction();
              if (!r.ok) return setError(r.error);
              router.push("/");
              router.refresh();
            });
          }}
          className="min-h-12 rounded-xl border border-line bg-card px-5 text-base font-bold hover:border-brand disabled:opacity-40"
        >
          {pending ? t("Loading…") : t("Try the demo shop")}
        </button>
      </Card>}
      {error && <p role="alert" className="rounded-xl bg-danger-soft p-3 text-danger">{error}</p>}
    </div>
  );
}

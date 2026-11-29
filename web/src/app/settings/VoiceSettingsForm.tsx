"use client";

import SarvamKeyPanel from "@/components/SarvamKeyPanel";
import { speak, stopSpeaking, unlockAudio } from "@/components/speak";
import { Card } from "@/components/ui/kit";
import { useSarvamKey } from "@/components/useSarvamKey";
import { useVoiceSettings, type VoiceSettings } from "@/components/voiceSettings";
import type { VoiceProviders } from "@/lib/voiceProviders";

const STT_LABELS: Record<string, string> = { sarvam: "Sarvam AI", whisper: "local Whisper", browser: "this browser" };
const SAMPLE = {
  "hi-IN": "Namaste! Kal ki sale ₹9,020 hui, aur asli kamai ₹273 rahi.",
  "en-IN": "Hello! Yesterday's sales were ₹9,020 and the real profit was ₹273.",
};

function Choice<T extends string | number>(props: {
  legend: string;
  value: T;
  options: { value: T; label: string; note?: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-lg font-bold">{props.legend}</legend>
      <div className="flex flex-wrap gap-2">
        {props.options.map((o) => (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={props.value === o.value}
            onClick={() => props.onChange(o.value)}
            className={`flex min-h-12 flex-col justify-center rounded-xl border px-4 py-2 text-left text-base font-semibold transition ${
              props.value === o.value ? "border-brand bg-brand text-white" : "border-line bg-card text-ink hover:border-brand"
            }`}
          >
            {o.label}
            {o.note && <span className={`text-sm font-normal ${props.value === o.value ? "text-white/85" : "text-muted"}`}>{o.note}</span>}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export default function VoiceSettingsForm({ providers }: { providers: VoiceProviders }) {
  const [settings, set] = useVoiceSettings();
  const sarvam = useSarvamKey();
  const natural = providers.tts === "sarvam" || Boolean(sarvam.key);

  const tryVoice = (next: Partial<VoiceSettings> = {}) => {
    unlockAudio();
    stopSpeaking();
    const s = { ...settings, ...next };
    speak(SAMPLE[s.lang], s, { natural, headers: sarvam.headers });
  };
  const choose = (change: Partial<VoiceSettings>) => {
    set(change);
    if (settings.readAloud) tryVoice(change);
  };

  return (
    <>
      <Card className="flex flex-col gap-6">
        <Choice
          legend="Language"
          value={settings.lang}
          options={[
            { value: "hi-IN", label: "हिंदी / Hinglish" },
            { value: "en-IN", label: "English" },
          ]}
          onChange={(lang) => choose({ lang })}
        />

        <label className="flex min-h-12 items-center gap-3 text-lg font-semibold">
          <input
            type="checkbox"
            checked={settings.readAloud}
            onChange={(e) => set({ readAloud: e.target.checked })}
            className="h-6 w-6 accent-[var(--color-brand)]"
          />
          Jawab bolkar sunao (read replies aloud)
        </label>

        <Choice
          legend="Voice"
          value={settings.voice}
          options={[
            { value: "female", label: "Ishita", note: natural ? "Natural voice, female" : "Needs a Sarvam key" },
            { value: "male", label: "Shubh", note: natural ? "Natural voice, male" : "Needs a Sarvam key" },
            { value: "browser", label: "Phone's voice", note: "Works offline, robotic for Hinglish" },
          ]}
          onChange={(voice) => choose({ voice })}
        />

        <Choice
          legend="Speed"
          value={settings.pace}
          options={[
            { value: 0.85, label: "Dheere" },
            { value: 1, label: "Normal" },
            { value: 1.2, label: "Tez" },
          ]}
          onChange={(pace) => choose({ pace })}
        />

        <button
          type="button"
          onClick={() => tryVoice()}
          className="min-h-14 self-start rounded-xl bg-brand px-6 text-lg font-bold text-white hover:bg-brand-dark"
        >
          ▶ Awaaz suniye
        </button>
        {!natural && settings.voice !== "browser" && (
          <p className="rounded-xl bg-warn-soft p-3 text-base text-warn">
            Natural voices need a Sarvam key. Until one is added below, replies use the phone&apos;s own voice.
          </p>
        )}
      </Card>

      <Card className="flex flex-col gap-4">
        <h2 className="text-lg font-bold">Sarvam AI key</h2>
        {!providers.sarvamKeySet && !sarvam.key && (
          <p role="status" className="rounded-xl bg-warn-soft p-3 text-base text-warn">
            <strong>⚠ Key not set:</strong> this server has no <code>SARVAM_API_KEY</code>, so speech uses the browser and answers use keyword matching.
            Paste your key below, or add it to <code>web/.env.local</code> (<code>web/.env</code> for Docker) and restart the server.
          </p>
        )}
        <SarvamKeyPanel activeKey={sarvam.key} remembered={sarvam.remembered} onSave={sarvam.save} onClear={sarvam.clear} />
        <p className="text-base text-faint">
          {sarvam.key
            ? `Using your key: speech, replies (${providers.sarvamModel}) and voice by Sarvam AI.`
            : `Speech: ${STT_LABELS[providers.speechToText] ?? providers.speechToText} · Replies: ${
                providers.llm === "demo" ? "keyword mode" : providers.llm
              } · Voice: ${providers.tts === "sarvam" ? "Sarvam AI" : "this phone"}`}
        </p>
      </Card>
    </>
  );
}

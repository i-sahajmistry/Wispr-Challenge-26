import "server-only";
import { config } from "@/lib/config";

/** What the voice screen needs to know about the server's setup. Never includes secret values. */
export type VoiceProviders = {
  /** "server": the browser records and the server transcribes; "browser": the browser's own recognition. */
  speechInput: "server" | "browser";
  speechToText: string;
  llm: string;
  sarvamModel: string;
  /** "sarvam": natural voices are available with the server's key. */
  tts: "sarvam" | "browser";
  /** Whether SARVAM_API_KEY is set on the server (never the key itself). */
  sarvamKeySet: boolean;
};

export function voiceProviders(): VoiceProviders {
  return {
    speechInput: config.stt === "browser" ? "browser" : "server",
    speechToText: config.stt,
    llm: config.llm === "openai-compatible" ? config.llmModel : config.llm === "sarvam" ? config.sarvamLlmModel : config.llm,
    sarvamModel: config.sarvamLlmModel,
    tts: config.sarvamKey && config.stt !== "browser" ? "sarvam" : "browser",
    sarvamKeySet: Boolean(config.sarvamKey),
  };
}

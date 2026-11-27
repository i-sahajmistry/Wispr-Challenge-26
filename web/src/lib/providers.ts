import "server-only";
import { SARVAM_KEY_HEADER, looksLikeSarvamKey } from "@/lib/apiKey";
import { config } from "@/lib/config";

export type Providers = {
  stt: "sarvam" | "whisper" | "browser";
  llm: "sarvam" | "openai-compatible" | "claude" | "demo";
  sarvamKey: string;
};

/**
 * The providers for one request. A Sarvam key sent from the browser switches both
 * speech-to-text and the LLM to Sarvam; otherwise the server's own configuration applies.
 */
export function providersFor(request: Request): Providers {
  const userKey = request.headers.get(SARVAM_KEY_HEADER)?.trim() ?? "";
  if (looksLikeSarvamKey(userKey)) return { stt: "sarvam", llm: "sarvam", sarvamKey: userKey };
  return { stt: config.stt, llm: config.llm, sarvamKey: config.sarvamKey };
}

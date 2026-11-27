// Server-only configuration. Never import this from a client component:
// it reads secret environment variables.
import "server-only";

const env = (name: string) => process.env[name]?.trim() || "";
const forceDemo = env("DEMO_MODE") === "true";

const sarvamKey = env("SARVAM_API_KEY");
const whisperUrl = env("WHISPER_URL").replace(/\/+$/, "");
const llmBaseUrl = env("LLM_BASE_URL").replace(/\/+$/, "");
const anthropicKey = env("ANTHROPIC_API_KEY");

/**
 * Every paid or local service switches to a free fallback when it isn't configured,
 * so the app always starts without any secret keys.
 * - speech-to-text: Sarvam → local Whisper server → the browser's own recognition
 * - form filling and letters: OpenAI-compatible server (LLM_BASE_URL: Ollama, vLLM) → Sarvam → Claude → demo mode
 * A Sarvam key pasted in the browser overrides both for that visitor (see providers.ts).
 * DEMO_MODE=true forces every fallback even when keys are set.
 */
export const config = {
  stt: forceDemo ? "browser" : sarvamKey ? "sarvam" : whisperUrl ? "whisper" : "browser",
  llm: forceDemo ? "demo" : llmBaseUrl ? "openai-compatible" : sarvamKey ? "sarvam" : anthropicKey ? "claude" : "demo",
  sarvamKey,
  whisperUrl,
  llmBaseUrl,
  llmApiKey: env("LLM_API_KEY"),
  llmModel: env("LLM_MODEL") || "qwen3:4b-instruct",
  llmReasoningEffort: env("LLM_REASONING_EFFORT") || "none",
  llmTimeoutMs: Number(env("LLM_TIMEOUT_MS")) || 120_000,
  sarvamLlmModel: env("SARVAM_LLM_MODEL") || "sarvam-105b",
  anthropicModel: env("ANTHROPIC_MODEL") || "claude-opus-5-5",
} as const;

export const demoMode = config.llm === "demo";

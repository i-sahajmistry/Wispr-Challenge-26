// Server-only configuration. Never import this from a client component:
// it reads secret environment variables.
import "server-only";

const forceDemo = process.env.DEMO_MODE === "true";
const anthropicKey = process.env.ANTHROPIC_API_KEY?.trim() || "";
const sarvamKey = process.env.SARVAM_API_KEY?.trim() || "";

/**
 * Each paid service switches to a free fallback when its key is missing,
 * so the app always starts without any secret keys:
 * - speech-to-text: Sarvam on the server, otherwise the browser's own recognition
 * - form filling and letters: Claude, otherwise canned demo replies and a letter template
 * DEMO_MODE=true forces both fallbacks even when keys are set.
 */
export const config = {
  useClaude: !forceDemo && Boolean(anthropicKey),
  useSarvam: !forceDemo && Boolean(sarvamKey),
  sarvamKey,
  anthropicModel: process.env.ANTHROPIC_MODEL?.trim() || "claude-opus-5-5",
} as const;

export const demoMode = !config.useClaude;

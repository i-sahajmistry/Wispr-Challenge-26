// Server-only configuration. Never import this from a client component:
// it reads secret environment variables.
import "server-only";

const hasAnthropicKey = Boolean(process.env.ANTHROPIC_API_KEY?.trim());

/**
 * Demo mode returns canned responses instead of calling paid APIs.
 * It is on when DEMO_MODE=true, or automatically when no API key is set,
 * so the app always starts without any secret keys.
 */
export const demoMode = process.env.DEMO_MODE === "true" || !hasAnthropicKey;

export const config = {
  demoMode,
  anthropicModel: process.env.ANTHROPIC_MODEL?.trim() || "claude-opus-5-5",
} as const;

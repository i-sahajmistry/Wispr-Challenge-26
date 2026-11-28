import "server-only";
import type { z } from "zod";
import { claudeJson, claudeText, isRateLimitError } from "@/lib/claude";
import {
  LlmHttpError,
  configuredTarget,
  openaiCompatJson,
  openaiCompatText,
  sarvamTarget,
  type LlmTarget,
} from "@/lib/openaiCompat";
import type { Providers } from "@/lib/providers";

export type ChatMessage = { role: "user" | "assistant"; content: string };

/**
 * One entry point for every LLM: Sarvam, an OpenAI-compatible server (Ollama, vLLM) or Claude.
 * Callers handle demo mode (providers.llm === "demo") themselves.
 */
function targetFor(p: Providers): LlmTarget | null {
  if (p.llm === "sarvam") return sarvamTarget(p.sarvamKey);
  if (p.llm === "openai-compatible") return configuredTarget();
  return null; // Claude
}

/** A plain text reply. */
export function generateText(p: Providers, system: string, messages: ChatMessage[]): Promise<string> {
  const target = targetFor(p);
  return target ? openaiCompatText(target, system, messages) : claudeText(system, messages);
}

/** A reply that matches a zod schema (structured output where the provider supports it). */
export function generateJson<T extends z.ZodType>(
  p: Providers,
  system: string,
  messages: ChatMessage[],
  schema: T,
  name = "output",
): Promise<z.infer<T>> {
  const target = targetFor(p);
  return target ? openaiCompatJson(target, system, messages, schema, name) : claudeJson(system, messages, schema);
}

export function isLlmRateLimited(error: unknown): boolean {
  return isRateLimitError(error) || (error instanceof LlmHttpError && error.status === 429);
}

/** Sarvam answers a bad or expired key with 403 (sometimes 401). */
export function isKeyRejected(error: unknown): boolean {
  return error instanceof LlmHttpError && (error.status === 401 || error.status === 403);
}

export const KEY_REJECTED_MESSAGE = "Sarvam didn't accept this API key. Check it under “Sarvam API key”, or remove it.";

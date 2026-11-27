import "server-only";
import { claudeExtract, claudeLetter, isRateLimitError } from "@/lib/claude";
import type { FieldKey, GrievanceFields } from "@/lib/grievance";
import {
  LlmHttpError,
  configuredTarget,
  openaiCompatExtract,
  openaiCompatLetter,
  sarvamTarget,
  type LlmTarget,
} from "@/lib/openaiCompat";
import type { Extraction } from "@/lib/prompts";
import type { Providers } from "@/lib/providers";

/** Callers handle demo mode (providers.llm === "demo") themselves. */
function targetFor(p: Providers): LlmTarget | null {
  if (p.llm === "sarvam") return sarvamTarget(p.sarvamKey);
  if (p.llm === "openai-compatible") return configuredTarget();
  return null; // Claude
}

export function extractFields(
  p: Providers,
  transcript: string,
  current: GrievanceFields,
  today: string,
  askedField: FieldKey | null,
): Promise<Extraction> {
  const target = targetFor(p);
  return target
    ? openaiCompatExtract(target, transcript, current, today, askedField)
    : claudeExtract(transcript, current, today, askedField);
}

export function writeLetter(p: Providers, fields: GrievanceFields, today: string): Promise<string> {
  const target = targetFor(p);
  return target ? openaiCompatLetter(target, fields, today) : claudeLetter(fields, today);
}

export function isLlmRateLimited(error: unknown): boolean {
  return isRateLimitError(error) || (error instanceof LlmHttpError && error.status === 429);
}

/** Sarvam answers a bad or expired key with 403 (sometimes 401). */
export function isKeyRejected(error: unknown): boolean {
  return error instanceof LlmHttpError && (error.status === 401 || error.status === 403);
}

export const KEY_REJECTED_MESSAGE = "Sarvam didn't accept this API key. Check it under “Sarvam API key”, or remove it.";

import "server-only";
import { claudeExtract, claudeLetter, isRateLimitError } from "@/lib/claude";
import { config } from "@/lib/config";
import type { FieldKey, GrievanceFields } from "@/lib/grievance";
import { LlmHttpError, openaiCompatExtract, openaiCompatLetter } from "@/lib/openaiCompat";
import type { Extraction } from "@/lib/prompts";

/** Picks the configured LLM. Callers fall back to demo mode when config.llm is "demo". */
export function extractFields(
  transcript: string,
  current: GrievanceFields,
  today: string,
  askedField: FieldKey | null,
): Promise<Extraction> {
  return config.llm === "openai-compatible"
    ? openaiCompatExtract(transcript, current, today, askedField)
    : claudeExtract(transcript, current, today, askedField);
}

export function writeLetter(fields: GrievanceFields, today: string): Promise<string> {
  return config.llm === "openai-compatible" ? openaiCompatLetter(fields, today) : claudeLetter(fields, today);
}

export function isLlmRateLimited(error: unknown): boolean {
  return isRateLimitError(error) || (error instanceof LlmHttpError && error.status === 429);
}

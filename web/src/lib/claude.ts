import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { config } from "@/lib/config";
import type { FieldKey, GrievanceFields } from "@/lib/grievance";
import {
  EXTRACT_SYSTEM,
  ExtractionSchema,
  LETTER_SYSTEM,
  extractUserMessage,
  letterUserMessage,
  type Extraction,
} from "@/lib/prompts";

let client: Anthropic | null = null;
function getClient(): Anthropic {
  client ??= new Anthropic(); // reads ANTHROPIC_API_KEY from the environment
  return client;
}

export async function claudeExtract(
  transcript: string,
  current: GrievanceFields,
  today: string,
  askedField: FieldKey | null,
): Promise<Extraction> {
  const response = await getClient().beta.messages.parse({
    model: config.anthropicModel,
    max_tokens: 8000,
    output_config: { effort: "low", format: betaZodOutputFormat(ExtractionSchema) },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: EXTRACT_SYSTEM,
    messages: [{ role: "user", content: extractUserMessage(transcript, current, today, askedField) }],
  });
  if (response.stop_reason === "refusal" || !response.parsed_output) {
    throw new Error("The form could not be filled from this message.");
  }
  return response.parsed_output;
}

export async function claudeLetter(fields: GrievanceFields, today: string): Promise<string> {
  const response = await getClient().beta.messages.create({
    model: config.anthropicModel,
    max_tokens: 8000,
    output_config: { effort: "low" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: LETTER_SYSTEM,
    messages: [{ role: "user", content: letterUserMessage(fields, today) }],
  });
  if (response.stop_reason === "refusal") throw new Error("The letter could not be written.");
  const text = response.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
  if (!text) throw new Error("The letter came back empty.");
  return text;
}

export function isRateLimitError(error: unknown): boolean {
  return error instanceof Anthropic.RateLimitError;
}

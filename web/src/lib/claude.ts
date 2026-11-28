import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { config } from "@/lib/config";
import type { ChatMessage } from "@/lib/llm";

let client: Anthropic | null = null;
function getClient(): Anthropic {
  client ??= new Anthropic(); // reads ANTHROPIC_API_KEY from the environment
  return client;
}

const common = {
  max_tokens: 8000,
  betas: ["server-side-fallback-2026-07-01"],
  fallbacks: "default" as const,
};

export async function claudeText(system: string, messages: ChatMessage[]): Promise<string> {
  const response = await getClient().beta.messages.create({
    ...common,
    model: config.anthropicModel,
    output_config: { effort: "low" },
    system,
    messages,
  });
  if (response.stop_reason === "refusal") throw new Error("The model declined to answer.");
  const text = response.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
  if (!text) throw new Error("The reply came back empty.");
  return text;
}

export async function claudeJson<T extends z.ZodType>(system: string, messages: ChatMessage[], schema: T): Promise<z.infer<T>> {
  const response = await getClient().beta.messages.parse({
    ...common,
    model: config.anthropicModel,
    output_config: { effort: "low", format: betaZodOutputFormat(schema) },
    system,
    messages,
  });
  if (response.stop_reason === "refusal" || !response.parsed_output) throw new Error("The model returned no structured output.");
  return response.parsed_output as z.infer<T>;
}

export function isRateLimitError(error: unknown): boolean {
  return error instanceof Anthropic.RateLimitError;
}

import "server-only";
import { z } from "zod";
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

/**
 * Any server that speaks the OpenAI chat-completions API: Ollama or vLLM
 * (e.g. Qwen3 on the Mac or on padum), or Sarvam's hosted models.
 */
export class LlmHttpError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export type LlmTarget = {
  baseUrl: string;
  model: string;
  headers: Record<string, string>;
  /** Provider-specific request fields, e.g. how to turn reasoning off. */
  extraBody: Record<string, unknown>;
};

/** The server configured with LLM_BASE_URL (local Ollama, vLLM, ...). */
export function configuredTarget(): LlmTarget {
  return {
    baseUrl: config.llmBaseUrl,
    model: config.llmModel,
    headers: config.llmApiKey ? { Authorization: `Bearer ${config.llmApiKey}` } : {},
    // Thinking adds latency and is not needed here; "none" turns it off on Ollama.
    extraBody: config.llmReasoningEffort ? { reasoning_effort: config.llmReasoningEffort } : {},
  };
}

/** Sarvam's chat API (sarvam-105b), with the visitor's or the server's key. */
export function sarvamTarget(key: string): LlmTarget {
  return {
    baseUrl: "https://api.sarvam.ai/v1",
    model: config.sarvamLlmModel,
    headers: { "api-subscription-key": key },
    // null turns sarvam-105b's reasoning off: faster, cheaper, and no empty replies at max_tokens.
    extraBody: { reasoning_effort: null },
  };
}

type ChatMessage = { role: "system" | "user"; content: string };

async function chat(target: LlmTarget, messages: ChatMessage[], extra: Record<string, unknown> = {}): Promise<string> {
  const res = await fetch(`${target.baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...target.headers },
    body: JSON.stringify({
      model: target.model,
      messages,
      temperature: 0.2,
      max_tokens: 2000,
      ...target.extraBody,
      ...extra,
    }),
    // Small local models can take a while to write a full letter.
    signal: AbortSignal.timeout(config.llmTimeoutMs),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new LlmHttpError(`LLM request failed (${res.status}): ${body.slice(0, 200)}`, res.status);
  }
  const data = (await res.json()) as { choices?: { message?: { content?: string | null } }[] };
  const content = data.choices?.[0]?.message?.content ?? "";
  // Thinking models (e.g. Qwen3) may still wrap reasoning in <think> tags; drop it, including an
  // unclosed tag left by hitting max_tokens. Use a non-thinking model (qwen3:4b-instruct) locally.
  // Sarvam returns reasoning in a separate field, so its content is already clean.
  return content
    .replace(/<think>[\s\S]*?<\/think>/g, "")
    .replace(/<think>[\s\S]*$/, "")
    .trim();
}

const extractionJsonSchema = z.toJSONSchema(ExtractionSchema, { target: "draft-7" });

export async function openaiCompatExtract(
  target: LlmTarget,
  transcript: string,
  current: GrievanceFields,
  today: string,
  askedField: FieldKey | null,
): Promise<Extraction> {
  const messages: ChatMessage[] = [
    { role: "system", content: EXTRACT_SYSTEM },
    { role: "user", content: extractUserMessage(transcript, current, today, askedField) },
  ];
  const schemaFormat = {
    response_format: {
      type: "json_schema",
      json_schema: { name: "grievance_extraction", strict: true, schema: extractionJsonSchema },
    },
  };
  let text: string;
  try {
    text = await chat(target, messages, schemaFormat);
  } catch (error) {
    // Some servers reject parts of the schema; retry once with plain JSON mode and the schema in the prompt.
    if (!(error instanceof LlmHttpError) || (error.status !== 400 && error.status !== 422)) throw error;
    const withSchema: ChatMessage[] = [
      { role: "system", content: `${EXTRACT_SYSTEM}\n\nReply with only a JSON object matching this JSON Schema:\n${JSON.stringify(extractionJsonSchema)}` },
      messages[1],
    ];
    text = await chat(target, withSchema, { response_format: { type: "json_object" } });
  }
  const jsonText = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  const parsed = ExtractionSchema.safeParse(JSON.parse(jsonText || "null"));
  if (!parsed.success) throw new Error("The model returned an invalid form.");
  return parsed.data;
}

export async function openaiCompatLetter(target: LlmTarget, fields: GrievanceFields, today: string): Promise<string> {
  const text = await chat(target, [
    { role: "system", content: LETTER_SYSTEM },
    { role: "user", content: letterUserMessage(fields, today) },
  ]);
  if (!text) throw new Error("The letter came back empty.");
  return text;
}

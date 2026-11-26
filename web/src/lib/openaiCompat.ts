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
 * (e.g. Qwen3 on the Mac or on padum), or a hosted service such as Sarvam.
 */
export class LlmHttpError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

type ChatMessage = { role: "system" | "user"; content: string };

async function chat(messages: ChatMessage[], extra: Record<string, unknown> = {}): Promise<string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (config.llmApiKey) headers.Authorization = `Bearer ${config.llmApiKey}`;
  const res = await fetch(`${config.llmBaseUrl}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: config.llmModel,
      messages,
      temperature: 0.2,
      max_tokens: 2000,
      // Thinking adds latency and is not needed for form filling; "none" turns it off on Ollama and Sarvam.
      ...(config.llmReasoningEffort ? { reasoning_effort: config.llmReasoningEffort } : {}),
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
  return content
    .replace(/<think>[\s\S]*?<\/think>/g, "")
    .replace(/<think>[\s\S]*$/, "")
    .trim();
}

const extractionJsonSchema = z.toJSONSchema(ExtractionSchema, { target: "draft-7" });

export async function openaiCompatExtract(
  transcript: string,
  current: GrievanceFields,
  today: string,
  askedField: FieldKey | null,
): Promise<Extraction> {
  const text = await chat(
    [
      { role: "system", content: EXTRACT_SYSTEM },
      { role: "user", content: extractUserMessage(transcript, current, today, askedField) },
    ],
    {
      response_format: {
        type: "json_schema",
        json_schema: { name: "grievance_extraction", strict: true, schema: extractionJsonSchema },
      },
    },
  );
  const jsonText = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  const parsed = ExtractionSchema.safeParse(JSON.parse(jsonText || "null"));
  if (!parsed.success) throw new Error("The model returned an invalid form.");
  return parsed.data;
}

export async function openaiCompatLetter(fields: GrievanceFields, today: string): Promise<string> {
  const text = await chat([
    { role: "system", content: LETTER_SYSTEM },
    { role: "user", content: letterUserMessage(fields, today) },
  ]);
  if (!text) throw new Error("The letter came back empty.");
  return text;
}

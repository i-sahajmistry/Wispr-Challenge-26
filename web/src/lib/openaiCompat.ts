import "server-only";
import { z } from "zod";
import { config } from "@/lib/config";
import type { ChatMessage } from "@/lib/llm";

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
    // Thinking adds latency; "none" turns it off on Ollama.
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

type WireMessage = { role: "system" | "user" | "assistant"; content: string };

async function complete(target: LlmTarget, messages: WireMessage[], extra: Record<string, unknown> = {}): Promise<string> {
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
    // Small local models can take a while on long replies.
    signal: AbortSignal.timeout(config.llmTimeoutMs),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new LlmHttpError(`LLM request failed (${res.status}): ${body.slice(0, 200)}`, res.status);
  }
  const data = (await res.json()) as { choices?: { message?: { content?: string | null } }[] };
  const content = data.choices?.[0]?.message?.content ?? "";
  // Thinking models (e.g. plain qwen3:4b) may put reasoning in <think> tags; drop it, including an
  // unclosed tag left by hitting max_tokens. Sarvam returns reasoning in a separate field.
  return content
    .replace(/<think>[\s\S]*?<\/think>/g, "")
    .replace(/<think>[\s\S]*$/, "")
    .trim();
}

export async function openaiCompatText(target: LlmTarget, system: string, messages: ChatMessage[]): Promise<string> {
  const text = await complete(target, [{ role: "system", content: system }, ...messages]);
  if (!text) throw new Error("The reply came back empty.");
  return text;
}

export async function openaiCompatJson<T extends z.ZodType>(
  target: LlmTarget,
  system: string,
  messages: ChatMessage[],
  schema: T,
  name: string,
): Promise<z.infer<T>> {
  const jsonSchema = z.toJSONSchema(schema, { target: "draft-7" });
  let text: string;
  try {
    text = await complete(target, [{ role: "system", content: system }, ...messages], {
      response_format: { type: "json_schema", json_schema: { name, strict: true, schema: jsonSchema } },
    });
  } catch (error) {
    // Some servers reject parts of the schema; retry once with plain JSON mode and the schema in the prompt.
    if (!(error instanceof LlmHttpError) || (error.status !== 400 && error.status !== 422)) throw error;
    const withSchema = `${system}\n\nReply with only a JSON object matching this JSON Schema:\n${JSON.stringify(jsonSchema)}`;
    text = await complete(target, [{ role: "system", content: withSchema }, ...messages], {
      response_format: { type: "json_object" },
    });
  }
  const jsonText = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  const parsed = schema.safeParse(JSON.parse(jsonText || "null"));
  if (!parsed.success) throw new Error("The model returned invalid JSON for the schema.");
  return parsed.data as z.infer<T>;
}

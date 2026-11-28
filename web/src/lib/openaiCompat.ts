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

async function complete(target: LlmTarget, messages: WireMessage[], extra: Record<string, unknown> = {}): Promise<{ text: string; finish: string }> {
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
  const data = (await res.json()) as { choices?: { message?: { content?: string | null }; finish_reason?: string }[] };
  const content = data.choices?.[0]?.message?.content ?? "";
  const finish = data.choices?.[0]?.finish_reason ?? "none";
  if (!content.trim()) throw new EmptyReplyError(`The reply came back empty (finish reason: ${finish}).`);
  // Thinking models (e.g. plain qwen3:4b) may put reasoning in <think> tags; drop it, including an
  // unclosed tag left by hitting max_tokens. Sarvam returns reasoning in a separate field.
  const text = content
    .replace(/<think>[\s\S]*?<\/think>/g, "")
    .replace(/<think>[\s\S]*$/, "")
    .trim();
  return { text, finish };
}

class EmptyReplyError extends Error {}

export async function openaiCompatText(target: LlmTarget, system: string, messages: ChatMessage[]): Promise<string> {
  const { text } = await complete(target, [{ role: "system", content: system }, ...messages]);
  if (!text) throw new Error("The reply came back empty.");
  return text;
}

/** Read a reply as JSON for the schema, or say why it isn't (field paths only, never values). */
function readJson<T extends z.ZodType>(schema: T, reply: { text: string; finish: string }): { ok: true; data: z.infer<T> } | { ok: false; why: string } {
  const { text, finish } = reply;
  const about = `${text.length} chars, finish reason: ${finish}`;
  let value: unknown;
  try {
    value = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1) || "null");
  } catch {
    return { ok: false, why: `The model returned text that isn't JSON (${about}).` };
  }
  const parsed = schema.safeParse(value);
  if (parsed.success) return { ok: true, data: parsed.data };
  const where = parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "(root)"}: ${i.code}`).join("; ");
  return { ok: false, why: `The model returned invalid JSON for the schema (${where}; ${about}).` };
}

/**
 * Structured output. Tries strict schema mode first, then once more in plain JSON mode with the
 * schema in the prompt: some servers reject parts of a schema, and Sarvam now and then pads a
 * schema-mode reply with whitespace until max_tokens. A small token cap makes that fail fast.
 */
export async function openaiCompatJson<T extends z.ZodType>(
  target: LlmTarget,
  system: string,
  messages: ChatMessage[],
  schema: T,
  name: string,
  maxTokens = 800,
): Promise<z.infer<T>> {
  const jsonSchema = z.toJSONSchema(schema, { target: "draft-7" });
  let why: string;
  try {
    const reply = await complete(target, [{ role: "system", content: system }, ...messages], {
      max_tokens: maxTokens,
      response_format: { type: "json_schema", json_schema: { name, strict: true, schema: jsonSchema } },
    });
    const result = readJson(schema, reply);
    if (result.ok) return result.data;
    why = result.why;
  } catch (error) {
    const rejected = error instanceof LlmHttpError && (error.status === 400 || error.status === 422);
    if (!rejected && !(error instanceof EmptyReplyError)) throw error;
    why = error instanceof Error ? error.message : String(error);
  }
  console.warn(`${why} Retrying in JSON mode.`);
  const withSchema = `${system}\n\nReply with only a JSON object matching this JSON Schema:\n${JSON.stringify(jsonSchema)}`;
  const result = readJson(schema, await complete(target, [{ role: "system", content: withSchema }, ...messages], { max_tokens: maxTokens, response_format: { type: "json_object" } }));
  if (!result.ok) throw new Error(result.why);
  return result.data;
}

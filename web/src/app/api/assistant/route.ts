import { z } from "zod";
import { answer } from "@/lib/assistant/answer";
import { parseWithLlm, parseWithRules, type Intent } from "@/lib/assistant/intent";
import { findMentions, loadCatalog } from "@/lib/assistant/resolve";
import { MAX_HISTORY_MESSAGES, MAX_MESSAGE_CHARS } from "@/lib/limits";
import { KEY_REJECTED_MESSAGE, isKeyRejected, isLlmRateLimited } from "@/lib/llm";
import { providersFor } from "@/lib/providers";
import { rateLimit, tooManyRequests } from "@/lib/rateLimit";

// The shop assistant: understand the latest message (LLM, or keywords without one), then answer it
// from the shop's records. The LLM only fills in a small intent object; the server never forwards
// free-form prompts, so the deployed app can't be used as a general LLM proxy.

const Body = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().min(1).max(MAX_MESSAGE_CHARS) }))
    .min(1)
    .max(MAX_HISTORY_MESSAGES),
});

export async function POST(request: Request) {
  const limit = rateLimit(request, "assistant", 60, 10 * 60_000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds);

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Please say or type something (up to 2000 characters)." }, { status: 400 });
  const { messages } = parsed.data;
  const last = messages[messages.length - 1];
  if (last.role !== "user") return Response.json({ error: "The last message must be yours." }, { status: 400 });

  const catalog = await loadCatalog();
  const providers = providersFor(request);
  const started = Date.now();

  let intent: Intent | null = null;
  let parser: "llm" | "rules" = "rules";
  if (providers.llm !== "demo") {
    try {
      intent = await parseWithLlm(providers, messages);
      parser = "llm";
    } catch (error) {
      if (isKeyRejected(error)) return Response.json({ error: KEY_REJECTED_MESSAGE }, { status: 401 });
      // Rate limits, timeouts or odd JSON: fall back to keywords rather than failing the owner.
      console.error("intent parsing failed, using keywords:", error instanceof Error ? error.message : error, isLlmRateLimited(error) ? "(rate limited)" : "");
    }
  }
  if (!intent) {
    const products = findMentions(last.content, catalog.products).map((p) => p.name);
    const customer = findMentions(last.content, catalog.customers)[0]?.name ?? null;
    intent = parseWithRules(last.content, { products, customer });
  }

  try {
    const result = await answer(intent, catalog);
    return Response.json({ ...result, intent, parser, ms: Date.now() - started });
  } catch (error) {
    console.error("assistant answer failed:", error instanceof Error ? error.message : error);
    return Response.json({ error: "Something went wrong while reading your records. Please try again." }, { status: 500 });
  }
}

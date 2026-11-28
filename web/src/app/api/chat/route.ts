import { z } from "zod";
import { MAX_HISTORY_MESSAGES, MAX_MESSAGE_CHARS } from "@/lib/limits";
import { KEY_REJECTED_MESSAGE, generateText, isKeyRejected, isLlmRateLimited } from "@/lib/llm";
import { providersFor } from "@/lib/providers";
import { rateLimit, tooManyRequests } from "@/lib/rateLimit";

// Placeholder assistant for testing speech-to-text and the LLM end to end, until Stage 2 connects it to
// the shop's records. The system prompt stays on the server so the deployed app can't be used as a free
// general LLM proxy.
const SYSTEM = `You are KaamSaathi, a voice assistant for a small Indian kirana shop owner. The user speaks Hindi,
English or Hinglish, transcribed by speech recognition, so expect small mistakes. Reply in the language the user
used, in one to three short sentences that sound natural when read aloud. You cannot see the shop's sales, stock
or udhar records yet: never make up numbers, names or amounts. If asked for them, say plainly that this is not
connected yet and suggest checking the Home screen. Never ask for Aadhaar numbers, OTPs, passwords or bank details.`;

const Body = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().min(1).max(MAX_MESSAGE_CHARS) }))
    .min(1)
    .max(MAX_HISTORY_MESSAGES),
});

export async function POST(request: Request) {
  const limit = rateLimit(request, "chat", 40, 10 * 60_000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds);

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Please say or type something (up to 2000 characters)." }, { status: 400 });
  const { messages } = parsed.data;

  const providers = providersFor(request);
  if (providers.llm === "demo") {
    const last = messages[messages.length - 1].content;
    return Response.json({ reply: `Demo mode, no LLM is set up. You said: “${last}”`, demo: true });
  }
  try {
    return Response.json({ reply: await generateText(providers, SYSTEM, messages), demo: false });
  } catch (error) {
    console.error("chat failed:", error instanceof Error ? error.message : error);
    if (isKeyRejected(error)) return Response.json({ error: KEY_REJECTED_MESSAGE }, { status: 401 });
    const status = isLlmRateLimited(error) ? 429 : 502;
    return Response.json({ error: "Could not get a reply right now. Please try again." }, { status });
  }
}

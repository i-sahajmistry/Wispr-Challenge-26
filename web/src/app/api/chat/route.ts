import { z } from "zod";
import { MAX_HISTORY_MESSAGES, MAX_MESSAGE_CHARS } from "@/lib/limits";
import { KEY_REJECTED_MESSAGE, generateText, isKeyRejected, isLlmRateLimited } from "@/lib/llm";
import { providersFor } from "@/lib/providers";
import { rateLimit, tooManyRequests } from "@/lib/rateLimit";

// Placeholder assistant for testing speech-to-text and the LLM end to end.
// The system prompt stays on the server so the deployed app can't be used as a free general LLM proxy.
const SYSTEM = `You are a helpful voice assistant. The user speaks Hindi, English or Hinglish, transcribed by
speech recognition, so expect small mistakes. Reply in the language the user used, in one to three short
sentences that sound natural when read aloud. Never ask for Aadhaar numbers, OTPs, passwords or bank details.`;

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

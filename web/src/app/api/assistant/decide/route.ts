import { z } from "zod";
import { decidePending } from "@/lib/assistant/entries";
import { rateLimit, tooManyRequests } from "@/lib/rateLimit";

// The Confirm / Cancel buttons on an entry preview. Saving happens at most once per preview.

const Body = z.object({ id: z.string().max(64), decision: z.enum(["confirm", "cancel"]), language: z.enum(["hinglish", "english"]).optional() });

export async function POST(request: Request) {
  const limit = rateLimit(request, "assistant-decide", 60, 10 * 60_000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds);
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid request." }, { status: 400 });
  const { id, decision, language } = parsed.data;
  try {
    const { status, ...reply } = await decidePending(id, decision, language);
    return Response.json({ ...reply, decided: { id, status } });
  } catch (error) {
    console.error("saving entry failed:", error instanceof Error ? error.message : error);
    return Response.json({ error: "Something went wrong while saving. Nothing was saved; please try again." }, { status: 500 });
  }
}

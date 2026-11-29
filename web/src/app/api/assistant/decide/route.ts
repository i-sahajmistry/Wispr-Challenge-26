import { z } from "zod";
import { decidePending } from "@/lib/assistant/entries";
import { makeT } from "@/lib/i18n/core";
import { rateLimit, tooManyRequests } from "@/lib/rateLimit";

// The Confirm / Cancel buttons on an entry preview. Saving happens at most once per preview.

const Body = z.object({ id: z.string().max(64), decision: z.enum(["confirm", "cancel"]), locale: z.enum(["en", "hi"]).default("en") });

export async function POST(request: Request) {
  const limit = rateLimit(request, "assistant-decide", 60, 10 * 60_000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds);
  const raw: unknown = await request.json().catch(() => null);
  const parsed = Body.safeParse(raw);
  if (!parsed.success) return Response.json({ error: makeT((raw as { locale?: unknown } | null)?.locale === "hi" ? "hi" : "en")("Invalid request.") }, { status: 400 });
  const { id, decision, locale } = parsed.data;
  const t = makeT(locale);
  try {
    const { status, ...reply } = await decidePending(id, decision, locale === "hi" ? "hinglish" : "english");
    return Response.json({ ...reply, decided: { id, status } });
  } catch (error) {
    console.error("saving entry failed:", error instanceof Error ? error.message : error);
    return Response.json({ error: t("Something went wrong while saving. Nothing was saved; please try again.") }, { status: 500 });
  }
}

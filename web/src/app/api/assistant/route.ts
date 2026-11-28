import { z } from "zod";
import { answer, pick, type Lang } from "@/lib/assistant/answer";
import { WRITE_INTENTS, decidePending, draftEntry, pendingIntent, savePending } from "@/lib/assistant/entries";
import { RECENT_MESSAGES, parseTextWithRules, parseWithLlm, quickAnswer, soundsLikeYes, summarizeConversation, type Intent } from "@/lib/assistant/intent";
import { loadCatalog } from "@/lib/assistant/resolve";
import { verifyEntry } from "@/lib/assistant/verify";
import { MAX_HISTORY_MESSAGES, MAX_MESSAGE_CHARS } from "@/lib/limits";
import { KEY_REJECTED_MESSAGE, isKeyRejected, isLlmRateLimited } from "@/lib/llm";
import { providersFor } from "@/lib/providers";
import { rateLimit, tooManyRequests } from "@/lib/rateLimit";

// The shop assistant: understand the latest message (LLM, or keywords without one), then answer it
// from the shop's records, or turn it into an entry preview that is saved only after "haan".
// The LLM only fills in a small intent object; the server never forwards
// free-form prompts, so the deployed app can't be used as a general LLM proxy.

const Body = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().min(1).max(MAX_MESSAGE_CHARS) }))
    .min(1)
    .max(MAX_HISTORY_MESSAGES),
  /** The entry preview on screen, if any: "haan"/"nahi" in the next message answers it. */
  pendingId: z.string().max(64).nullish(),
  /** A summary of the messages before these, from an earlier reply's `memory`. */
  summary: z.string().max(1000).nullish(),
  /** Which of several same-named customers a "Nahi, Rahul Sharma" button picked. */
  customerId: z.string().uuid().nullish(),
});

const langOf = (text: string): Lang => (/[\u0900-\u097F]/.test(text) || /\b(hai|haan|nahi|karo|kitna|ko|ka|ki)\b/i.test(text) ? "hinglish" : "english");

export async function POST(request: Request) {
  const limit = rateLimit(request, "assistant", 60, 10 * 60_000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds);

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Please say or type something (up to 2000 characters)." }, { status: 400 });
  const { messages, pendingId, summary, customerId } = parsed.data;
  const last = messages[messages.length - 1];
  if (last.role !== "user") return Response.json({ error: "The last message must be yours." }, { status: 400 });

  const started = Date.now();
  const timing = () => ({ ms: Date.now() - started });

  // "Haan" / "nahi" to a preview needs no LLM round trip.
  const quick = quickAnswer(last.content);
  if (quick && !pendingId) {
    const lang = langOf(last.content);
    return Response.json({
      reply: quick === "confirm" ? pick(lang, "Abhi save karne ke liye koi entry nahi hai.", "There's no entry waiting to be saved.") : pick(lang, "Theek hai.", "Okay."),
      parser: "quick",
      ...timing(),
    });
  }
  if (pendingId && quick) {
    try {
      const { status, ...reply } = await decidePending(pendingId, quick, langOf(last.content));
      return Response.json({ ...reply, decided: { id: pendingId, status }, parser: "quick", ...timing() });
    } catch (error) {
      console.error("saving entry failed:", error instanceof Error ? error.message : error);
      return Response.json({ error: "Something went wrong while saving. Nothing was saved; please try again." }, { status: 500 });
    }
  }

  const catalog = await loadCatalog();
  const providers = providersFor(request);

  // Messages older than the recent window are folded into the running summary, alongside the
  // intent call so the reply isn't slower. The browser sends the summary back next time.
  const older = messages.slice(0, -RECENT_MESSAGES);
  const folding =
    providers.llm !== "demo" && older.length
      ? summarizeConversation(providers, summary, older).then(
          (text) => ({ memory: { summary: text, folded: older.length } }),
          (error) => {
            console.error("conversation summary failed:", error instanceof Error ? error.message : error);
            return {};
          },
        )
      : Promise.resolve({});
  // A slow summary never holds up the reply: past a short wait it's dropped, and the same messages
  // are folded on a later turn instead.
  const json = async (body: object, init?: ResponseInit) => {
    const memory = await Promise.race([folding, new Promise<object>((r) => setTimeout(() => r({}), 1500))]);
    return Response.json({ ...body, ...memory }, init);
  };

  let intent: Intent | null = null;
  let parser: "llm" | "rules" = "rules";
  if (providers.llm !== "demo") {
    try {
      intent = await parseWithLlm(providers, messages, new Date(), summary);
      parser = "llm";
    } catch (error) {
      if (isKeyRejected(error)) return json({ error: KEY_REJECTED_MESSAGE }, { status: 401 });
      // Rate limits, timeouts or odd JSON: fall back to keywords rather than failing the owner.
      console.error("intent parsing failed, using keywords:", error instanceof Error ? error.message : error, isLlmRateLimited(error) ? "(rate limited)" : "");
    }
  }
  if (!intent) {
    intent = parseTextWithRules(last.content, catalog);
  }

  // "Haan, tel bhi jodo" can come back as "confirm" with items: it's a change to the waiting entry.
  if (intent.intent === "confirm" && pendingId && intent.items.length) {
    const kind = await pendingIntent(pendingId);
    if (kind) intent = { ...intent, intent: kind };
  }
  if (WRITE_INTENTS.has(intent.intent)) {
    const userText = messages.filter((m) => m.role === "user").map((m) => m.content).join(" \n ");
    intent = verifyEntry(intent, last.content, userText, catalog);
  }
  const lang: Lang = intent.language;
  try {
    if (intent.intent === "confirm" || intent.intent === "cancel") {
      if (!pendingId) return json({ reply: pick(lang, "Abhi save karne ke liye koi entry nahi hai.", "There's no entry waiting to be saved."), intent, parser, ...timing() });
      // Saving needs a clear yes. Anything else said with it might be a change we didn't catch.
      if (intent.intent === "confirm" && !soundsLikeYes(last.content)) {
        return json({ reply: pick(lang, "Save karne ke liye \"haan\" boliye ya Save dabaiye. Kuch badalna ho to poori entry dobara boliye.", "Say \"yes\" or tap Save to save it. To change something, say the whole entry again."), intent, parser, ...timing() });
      }
      const { status, ...reply } = await decidePending(pendingId, intent.intent, lang);
      return json({ ...reply, decided: { id: pendingId, status }, intent, parser, ...timing() });
    }
    if (WRITE_INTENTS.has(intent.intent)) {
      // A new entry (often a correction: "nahi, 3 kilo") replaces the preview on screen, even if
      // the new one can't be drafted yet; a later "haan" must never save the old version.
      const replaced = pendingId ?? undefined;
      if (pendingId) await decidePending(pendingId, "cancel", lang).catch(() => undefined);
      const draft = await draftEntry(intent, catalog, last.content, customerId);
      if ("reply" in draft) return json({ ...draft.reply, replaced, intent, parser, ...timing() });
      const id = await savePending(draft.action);
      return json({ ...draft.preview, pending: { id }, replaced, intent, parser, ...timing() });
    }
    const result = await answer(intent, catalog);
    return json({ ...result, intent, parser, ...timing() });
  } catch (error) {
    console.error("assistant answer failed:", error instanceof Error ? error.message : error);
    return json({ error: "Something went wrong while reading your records. Please try again." }, { status: 500 });
  }
}


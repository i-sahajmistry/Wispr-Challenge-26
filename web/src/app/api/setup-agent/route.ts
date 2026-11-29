import { z } from "zod";
import { getStarters } from "@/app/setup/starters";
import { rateLimit, tooManyRequests } from "@/lib/rateLimit";
import { istDate } from "@/lib/time";
import { applyOps } from "@/lib/setupAgent/apply";
import { blockText, blockers, COST_KINDS, UNITS, type Draft } from "@/lib/setupAgent/draft";
import { agentConfigured, runAgent } from "@/lib/setupAgent/llm";

// One turn of the voice setup conversation. Stateless: the browser sends the draft so far and the
// recent messages; we return the new draft and what to say. Nothing is written to the database
// here: that happens only after the owner confirms, through the normal onboarding action.

const money = z.number().finite().min(0).max(100_000_000);
const text = (n: number) => z.string().trim().max(n);
const DraftSchema = z.object({
  shop: z.object({ name: text(120), city: text(120), phone: text(15) }),
  cash: z.object({ drawer: money.nullable(), bank: money.nullable() }),
  products: z.array(z.object({ name: text(120), category: text(60), unit: z.enum(UNITS), buy: money, sell: money.optional().default(0).transform(() => 0), qty: money, supplier: text(120).optional(), buySet: z.boolean().optional(), stocked: z.boolean().optional() })).max(200),
  suppliers: z.array(z.object({ name: text(120), phone: text(15).optional(), creditDays: money })).max(30),
  costs: z.array(z.object({ kind: z.enum(COST_KINDS), title: text(80), amount: money, dueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() })).max(15),
});
const Body = z.object({
  messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: text(1500) })).min(1).max(30),
  draft: DraftSchema,
  locale: z.enum(["en", "hi"]).default("en"),
  awaitingConfirm: z.boolean().default(false),
});

export async function POST(request: Request) {
  const limit = rateLimit(request, "setup-agent", 120, 10 * 60_000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds);
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    console.error("setup agent: invalid request:", JSON.stringify(parsed.error.issues.slice(0, 3)));
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }
  if (!agentConfigured()) return Response.json({ error: "Key not set: ANTHROPIC_API_KEY. Voice setup is off on this server.", unavailable: true }, { status: 503 });
  const { locale, awaitingConfirm } = parsed.data;
  const messages = parsed.data.messages.filter((m) => m.content.trim());
  if (!messages.some((m) => m.role === "user")) return Response.json({ error: "Invalid request." }, { status: 400 });
  const draft: Draft = parsed.data.draft;
  const starters = getStarters();
  const started = Date.now();
  try {
    const ops = await runAgent({ messages, draft, catalogue: starters.map((s) => s.name), locale, awaitingConfirm, today: istDate() });
    const next = applyOps(draft, ops, starters);
    const missing = blockers(next).map(blockText);
    const ready = missing.length === 0;
    // The server, not the model, decides what counts as approval: only right after a summary was
    // read out, and only when nothing is missing.
    const confirm = ops.finish === "confirm" && awaitingConfirm && ready;
    const ask = ready && (ops.finish === "ask" || (ops.finish === "confirm" && !confirm));
    // "Yes" with no summary before it: the app re-asks instead of relaying a premature "it's open".
    const reask = ops.finish === "confirm" && !confirm && ready;
    // If the model says "ready" while something is still missing, the app says what is missing instead.
    const blocked = (ops.finish === "ask" || ops.finish === "confirm") && !ready;
    return Response.json({ reply: blocked || reask ? "" : ops.reply, blocked, reask, draft: next, replyLang: ops.reply_language ?? locale, ready, missing, awaitingConfirm: ask && !confirm, confirm, ms: Date.now() - started });
  } catch (error) {
    console.error("setup agent failed:", error instanceof Error ? error.message : error);
    return Response.json({ error: "I couldn't understand that just now. Please say it again." }, { status: 502 });
  }
}

import { z } from "zod";
import { answer, pick, type Lang } from "@/lib/assistant/answer";
import { WRITE_INTENTS, decidePending, draftEntry, pendingIntent, savePending } from "@/lib/assistant/entries";
import { RECENT_MESSAGES, parseTextWithRules, parseWithLlm, quickAnswer, soundsLikeYes, spokenAmount, summarizeConversation, type Intent } from "@/lib/assistant/intent";
import { adviseFromData, shopContext } from "@/lib/assistant/context";
import { findMentions, loadCatalog } from "@/lib/assistant/resolve";
import { splitOperations } from "@/lib/assistant/compound";
import { namedProductsOnly, stockBought, verifyEntry } from "@/lib/assistant/verify";
import { makeT } from "@/lib/i18n/core";
import { MAX_HISTORY_MESSAGES, MAX_MESSAGE_CHARS } from "@/lib/limits";
import { KEY_REJECTED_MESSAGE, isKeyRejected, isLlmRateLimited } from "@/lib/llm";
import { providersFor } from "@/lib/providers";
import { rateLimit, tooManyRequests } from "@/lib/rateLimit";
import { clockNow } from "@/lib/time";

// The shop assistant: understand the latest message (LLM, or keywords without one), then answer it
// from the shop's records, or turn it into an entry preview that is saved only after "yes".
// The LLM only fills in a small intent object; the server never forwards
// free-form prompts, so the deployed app can't be used as a general LLM proxy.

const Body = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().min(1).max(MAX_MESSAGE_CHARS) }))
    .min(1)
    .max(MAX_HISTORY_MESSAGES),
  /** The entry preview on screen, if any: "haan"/"nahi" in the next message answers it. */
  pendingId: z.string().max(64).nullish(),
  /** The visitor's chosen language: replies are written in it whatever language they speak. */
  locale: z.enum(["en", "hi"]).default("en"),
  /** A summary of the messages before these, from an earlier reply's `memory`. */
  summary: z.string().max(1000).nullish(),
  /** Which of several same-named customers a "Nahi, Rahul Sharma" button picked. */
  customerId: z.string().uuid().nullish(),
});

export async function POST(request: Request) {
  const limit = rateLimit(request, "assistant", 60, 10 * 60_000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds);

  const raw: unknown = await request.json().catch(() => null);
  const parsed = Body.safeParse(raw);
  const asked = (raw as { locale?: unknown } | null)?.locale;
  if (!parsed.success) return Response.json({ error: makeT(asked === "hi" ? "hi" : "en")("Please say or type something (up to 2000 characters).") }, { status: 400 });
  const { messages, pendingId, locale, summary, customerId } = parsed.data;
  const t = makeT(locale);
  // "hinglish" is the internal name for a Hindi reply (written in Devanagari).
  const lang: Lang = locale === "hi" ? "hinglish" : "english";
  let last = messages[messages.length - 1];
  if (last.role !== "user") return Response.json({ error: t("The last message must be yours.") }, { status: 400 });

  // Forgiving a customer's udhaar is not something the books can record yet; saying so beats writing new credit by mistake.
  if (/\b(maaf|maf|waive\w*|write ?off|bad debt)\b/i.test(last.content) && /\b(udhaa?r|credit|baaki|khata|khaata)\b/i.test(last.content)) {
    return Response.json({
      reply: pick(lang, "उधार माफ़ करना अभी वॉइस से नहीं हो सकता, ताकि गलती से खाता न बिगड़े। अगर ग्राहक ने पैसे दिए हैं तो बोलिए: 'सुनीता ने 300 दिए'। माफ़ करने के लिए खाते में जाकर रकम घटाइए।", "Forgiving udhaar can't be done by voice yet, so the books are never changed by mistake. If the customer paid, say: 'Sunita ne 300 diye'. To forgive an amount, open the customer's ledger."),
      parser: "rules",
      ms: 0,
    });
  }

  const started = Date.now();
  const timing = () => ({ ms: Date.now() - started });

  // "Yes" / "no" to a preview needs no LLM round trip.
  const quick = quickAnswer(last.content);
  if (quick && !pendingId) {
    return Response.json({
      reply: quick === "confirm" ? t("There's no entry waiting to be saved.") : t("Okay."),
      parser: "quick",
      ...timing(),
    });
  }
  if (pendingId && quick) {
    try {
      const { status, ...reply } = await decidePending(pendingId, quick, lang);
      return Response.json({ ...reply, decided: { id: pendingId, status }, parser: "quick", ...timing() });
    } catch (error) {
      console.error("saving entry failed:", error instanceof Error ? error.message : error);
      return Response.json({ error: t("Something went wrong while saving. Nothing was saved; please try again.") }, { status: 500 });
    }
  }

  const providers = providersFor(request);
  // The shop's own data goes to the model with every message: names to recognise, stock and prices to suggest from.
  const [catalog, context] = await Promise.all([loadCatalog(), providers.llm !== "demo" ? shopContext() : Promise.resolve("")]);

  // Several entries in one message: handle the first now, offer the rest once it is saved (never silently drop one).
  let rest: string[] = [];
  if (!pendingId) {
    const ops = splitOperations(last.content, catalog);
    if (ops.length > 1) {
      rest = ops.slice(1);
      last = { ...last, content: ops[0] };
      messages[messages.length - 1] = last;
    }
  }
  const thenText = rest.join(" aur ");
  const later = (reply: string) => (rest.length ? `${reply} ${pick(lang, `(फिर: "${thenText}")`, `(Then: "${thenText}")`)}` : reply);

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
  const json = async (body: object, init?: ResponseInit) => Response.json({ ...body, ...(await folding) }, init);

  let intent: Intent | null = null;
  let parser: "llm" | "rules" = "rules";
  if (providers.llm !== "demo") {
    try {
      intent = await parseWithLlm(providers, messages, clockNow(), summary, context);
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
  intent = { ...intent, language: lang }; // the reply language is the visitor's choice, not guessed from what they said
  // "Sharma ka kitna baaki hai?" with Sharma a supplier: what the shop owes them, not the list of customers who owe.
  if (intent.intent === "check_balance" || intent.intent === "pending_udhar" || intent.intent === "bills_due") {
    const sup = findMentions(last.content, catalog.suppliers)[0];
    if (sup && !findMentions(last.content, catalog.customers).length) intent = { ...intent, intent: "check_balance", customer: sup.entry.name };
  }

  // "Yes, add oil too" can come back as "confirm" with items: it's a change to the waiting entry.
  if (intent.intent === "confirm" && pendingId && intent.items.length) {
    const kind = await pendingIntent(pendingId);
    if (kind) intent = { ...intent, intent: kind };
  }
  intent = stockBought(intent, last.content, catalog); // "I purchased cheeni" is stock in, not a purchase plan
  // "Sharma kal 8000 maang raha hai, aur Mohan late dega": the customer the model left out of a what-if.
  if (intent.intent === "what_if" && !intent.customer) {
    const sups = findMentions(last.content, catalog.suppliers).map((m) => m.key);
    const person = findMentions(last.content, catalog.customers).find((m) => !sups.some((k) => k.includes(m.key) || m.key.includes(k)));
    if (person) intent = { ...intent, customer: person.key }; // the words said: "Mohan" may be two customers
  }
  intent = namedProductsOnly(intent, last.content, catalog);
  // "das hazaar mein kya kharidun?": an amount said in words wins over the model's reading of it.
  if (["purchase_plan", "restock_suggestions", "what_if", "safe_withdrawal"].includes(intent.intent)) {
    const said = spokenAmount(last.content);
    if (said !== null && said !== intent.amount_rupees) intent = { ...intent, amount_rupees: said };
  } // "10000 mein kya kharidun?" is the whole basket, whatever product the model added
  if (WRITE_INTENTS.has(intent.intent)) {
    const userText = messages.filter((m) => m.role === "user").map((m) => m.content).join(" \n ");
    intent = verifyEntry(intent, last.content, userText, catalog);
  }
  try {
    if (intent.intent === "confirm" || intent.intent === "cancel") {
      if (!pendingId) return json({ reply: t("There's no entry waiting to be saved."), intent, parser, ...timing() });
      // Saving needs a clear yes. Anything else said with it might be a change we didn't catch.
      if (intent.intent === "confirm" && !soundsLikeYes(last.content)) {
        return json({ reply: t("Say \"yes\" or tap Save to save it. To change something, say the whole entry again."), intent, parser, ...timing() });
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
      if ("reply" in draft) return json({ ...draft.reply, reply: later(draft.reply.reply), replaced, intent, parser, ...timing() });
      const id = await savePending(rest.length ? { ...draft.action, then: thenText } : draft.action);
      return json({ ...draft.preview, reply: later(draft.preview.reply), pending: { id }, replaced, intent, parser, ...timing() });
    }
    if (intent.intent === "advice") {
      // An open question: answered by the model, from this shop's data only.
      if (providers.llm === "demo" || !context) return json({ reply: pick(lang, "माफ़ कीजिए, यह मैं समझ नहीं पाया। आप बिक्री, स्टॉक या उधार के बारे में पूछ सकते हैं।", "Sorry, I didn't understand that. You can ask about sales, stock or customer credit."), intent, parser, ...timing() });
      const reply = await adviseFromData(providers, messages, context, lang);
      return json({ reply, intent, parser, ...timing() });
    }
    const result = await answer(intent, catalog);
    // The forecasting engine could not answer (too little history, or offline): the model answers from the shop's own data.
    if (result.fallback === "engine" && providers.llm !== "demo" && context) {
      try {
        const reply = await adviseFromData(providers, messages, context, lang);
        return json({ reply, intent, parser, ...timing() });
      } catch (error) {
        console.error("advice fallback failed:", error instanceof Error ? error.message : error);
      }
    }
    return json({ ...result, fallback: undefined, intent, parser, ...timing() });
  } catch (error) {
    console.error("assistant answer failed:", error instanceof Error ? error.message : error);
    return json({ error: t("Something went wrong while reading your records. Please try again.") }, { status: 500 });
  }
}


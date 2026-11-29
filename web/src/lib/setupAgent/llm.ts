import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { readFileSync } from "node:fs";
import { blockText, blockers, unasked, type Draft } from "./draft";
import { OpsSchema, type Ops } from "./apply";

// The voice setup assistant's brain: one forced tool call per turn through the DevEx AI Gateway
// (an Anthropic-compatible endpoint), so the reply and every change come back as validated JSON.

const BASE_URL = process.env.SETUP_AGENT_BASE_URL?.trim() || process.env.ANTHROPIC_BASE_URL?.trim() || undefined;
const MODEL = process.env.SETUP_AGENT_MODEL?.trim() || process.env.ARCESIUM_ANTHROPIC_DEFAULT_HAIKU_MODEL?.trim() || "claude-haiku-4-5";

/** The gateway token: ANTHROPIC_API_KEY, else the DevEx token from the environment or its token file. */
function apiKey(): string {
  const fromEnv = process.env.ANTHROPIC_API_KEY?.trim() || process.env.DEVEX_AI_GATEWAY_TOKEN?.trim();
  if (fromEnv) return fromEnv;
  try {
    const file = process.env.DEVEX_GATEWAY_TOKEN_FILE;
    if (file) return (JSON.parse(readFileSync(file, "utf8")) as { token?: string }).token ?? "";
  } catch {
    // fall through
  }
  return "";
}

export const agentConfigured = () => Boolean(apiKey());

const TOOL: Anthropic.Tool = {
  name: "update_setup",
  description: "Say the next thing to the owner and record exactly what they just told you about their shop.",
  input_schema: {
    type: "object",
    properties: {
      reply: { type: "string", description: "What to say aloud: 1-2 short sentences, in the owner's language, ending with the ONE next question (if any)." },
      shop: { type: "object", properties: { name: { type: "string" }, city: { type: "string" }, phone: { type: "string" } } },
      cash: { type: "object", description: "Opening money in rupees.", properties: { drawer: { type: "number" }, bank: { type: "number" } } },
      upsert_products: {
        type: "array",
        description: "Add or change products. Use the EXACT catalogue name when the product is in the catalogue. For a product not in the catalogue give name, buy, unit and category.",
        items: { type: "object", properties: { name: { type: "string" }, buy: { type: "number" }, qty: { type: "number", description: "stock in hand now" }, unit: { type: "string", enum: ["kg", "litre", "packet", "piece", "bottle", "dozen"] }, category: { type: "string" }, supplier: { type: "string" } }, required: ["name"] },
      },
      remove_products: { type: "array", items: { type: "string" } },
      use_standard_prices: { type: "array", items: { type: "string" }, description: "Product names whose suggested buying prices the owner accepted (\"standard rate theek hai\"). Use [\"*\"] for all products." },
      upsert_suppliers: { type: "array", items: { type: "object", properties: { name: { type: "string" }, phone: { type: "string" }, credit_days: { type: "number" } }, required: ["name"] } },
      remove_suppliers: { type: "array", items: { type: "string" } },
      upsert_costs: {
        type: "array",
        description: "Monthly fixed costs. day_of_month is the day each month it falls due (1-31).",
        items: { type: "object", properties: { kind: { type: "string", enum: ["rent", "salary", "electricity", "other"] }, title: { type: "string" }, amount: { type: "number" }, day_of_month: { type: "integer" } }, required: ["kind"] },
      },
      remove_costs: { type: "array", items: { type: "string" } },
      clear_all: { type: "boolean", description: "Only if the owner clearly says to start over." },
      reply_language: { type: "string", enum: ["en", "hi"], description: "The language of \"reply\": hi for Hindi/Hinglish (Devanagari), en for English." },
      finish: { type: "string", enum: ["none", "ask", "confirm", "cancel"], description: "ask = you read the summary and asked 'shall I open the shop?'; confirm = they clearly said yes to that question; cancel = they said no / wait." },
    },
    required: ["reply"],
  },
};

function system(p: { draft: Draft; catalogue: string[]; locale: "en" | "hi"; awaitingConfirm: boolean; today: string }): string {
  const need = blockers(p.draft).map(blockText);
  const optional = unasked(p.draft);
  return `You are the voice assistant that helps a small Indian kirana shop owner set up their shop in an app, by talking. The owner speaks Hindi, Hinglish or English, often with speech-to-text mistakes. Today is ${p.today}.

HOW YOU WORK
- Every turn you MUST call update_setup. Put what you say in "reply"; put every fact the owner just gave in the other fields.
- Record ONLY what the owner said. Never invent names, prices, quantities, phone numbers or dates. If something is unclear, ask instead of guessing.
- LANGUAGE of "reply" = the language of the owner's LATEST message. Hindi (Devanagari) or Hinglish (Hindi words in Roman letters, like "mera dukaan", "chawal rakhta hoon", "kitna hai") gets simple spoken Hindi in Devanagari script (English words like UPI or product names stay as they are). A sentence in English ("I sell rice and Maggi", "my shop is in Kanpur") gets English, never Hindi. Product or shop names inside an English sentence do not make it Hindi. Only if you truly cannot tell, use English. Set reply_language to "hi" or "en" to match.
- Numbers: convert spoken numbers to digits ("paanch hazaar" / "पाँच हज़ार" = 5000, "dedh lakh" = 150000, "sawa sau" = 125). Money is in rupees.
- In "reply" write money as digits with the rupee sign (₹3000, ₹1,50,000), never as words. In Hindi say "गल्ला" for the cash drawer and "बैंक" for the bank.
- Several facts in one sentence is normal: record them all in one call.
- A person's pronunciation of a name may be mangled by speech-to-text; keep names as heard, in Title Case Roman letters (write "वर्मा स्टोर" as "Verma Store").

WHAT TO COLLECT, IN THIS ORDER (ask only the first thing still missing)
1. shop name, 2. city, 3. what they sell, 4. for each product: buying price and stock in hand, 5. opening cash in drawer and bank (once; "nothing" = 0), 6. suppliers (optional, once), 7. monthly costs: rent, helper salary, electricity, with the day of the month each is due (optional, once). Then summarise in one or two sentences and ask whether to open the shop (finish="ask").
- Products: the catalogue below has default prices and units. When the owner names a catalogue item, add it with the EXACT catalogue name and no prices (defaults are used); only pass buy/qty if they said them. If they name something not in the catalogue, you need the buy price and a unit; ask for what's missing in one question, and give a sensible category.
- For EVERY product you must get two things from the owner: buying price (cost) and stock quantity in hand now. NEVER ask about, mention or record a selling price during setup: if the owner volunteers one, say they will set selling prices when they record a sale, and move on. Catalogue items come with a suggested buying price (shown below): say it as a suggestion, e.g. "Chawal: usually ₹48 buy per kg. What is yours, and how many kg in stock?". If the owner says the standard/suggested rates are fine, use use_standard_prices (still ask the stock). A suggestion is NOT an answer: never treat it as given until the owner says it. Never invent a quantity.
- Ask about ONE product per question, in one short sentence, naming its unit; but accept answers for several products at once, and if there are many products offer "say 'standard rates for all' and I'll only ask stock". Do not ask about the unit unless it is a custom product.
- Do not repeat questions the owner already answered. Do not re-list everything every turn; confirm only what just changed, briefly.
- Words like "hata do / nikal do / remove / delete" mean remove. "badal do / rate 20 kar do" means change that field.
- The owner can say stop/bas/done at any time; then summarise and ask to open the shop.

OPENING THE SHOP (human approval)
- You never open the shop yourself, and you must never say it is open or that you are opening it: only the app does that after approval. If your reply asks whether to open the shop, finish MUST be "ask". finish="ask" only when you have just summarised (one or two short sentences) and asked "shall I open the shop?". ${p.awaitingConfirm ? 'Your PREVIOUS message asked that question. If the owner now clearly agrees (haan, yes, kar do, theek hai, open it), set finish="confirm". If they say no or want to change something, set finish="cancel" and carry on helping.' : 'You have NOT asked for approval yet, so never use finish="confirm".'}
- Do not use finish="ask" while these are still missing: ${need.length ? need.join("; ") : "(nothing, ready)"}. Ask for them instead.

CURRENT DRAFT (what is already noted)
${JSON.stringify(p.draft)}
Still needed before opening: ${need.length ? need.join("; ") : "nothing"}.
Suggested (not yet given by the owner) values per product: ${p.draft.products.filter((x) => !(x.buySet && x.stocked)).map((x) => `${x.name} [${x.unit}] buy ${x.buySet ? "GIVEN " : "suggested "}${x.buy}, stock ${x.stocked ? "GIVEN " : "not given "}${x.qty}`).join("; ") || "none"}.
Not yet asked (optional): ${optional.length ? optional.join("; ") : "nothing"}.

PRODUCT CATALOGUE (exact names)
${p.catalogue.join(" | ")}`;
}

export type AgentTurn = { messages: { role: "user" | "assistant"; content: string }[]; draft: Draft; catalogue: string[]; locale: "en" | "hi"; awaitingConfirm: boolean; today: string };

let client: Anthropic | null = null;
let clientKey = "";

export async function runAgent(turn: AgentTurn): Promise<Ops> {
  const key = apiKey();
  if (!key) throw new Error("The voice assistant is not configured (no AI gateway token).");
  if (!client || clientKey !== key) {
    client = new Anthropic({ apiKey: key, baseURL: BASE_URL, maxRetries: 1, timeout: 25_000 });
    clientKey = key;
  }
  // Models sometimes send null for "not said", or forget the spoken reply: treat null as absent,
  // and try once more before giving up on the turn.
  const dropNulls = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(dropNulls) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null).map(([k, x]) => [k, dropNulls(x)])) : v;
  let last: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await client.messages.create({
      model: MODEL,
      max_tokens: 1200,
      system: system(turn),
      tools: [TOOL],
      tool_choice: { type: "tool", name: "update_setup" },
      messages: turn.messages.slice(-12),
    });
    const use = res.content.find((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    const parsed = use ? OpsSchema.safeParse(dropNulls(use.input)) : null;
    if (parsed?.success) return parsed.data;
    last = parsed ? parsed.error : new Error("The assistant did not answer.");
  }
  throw last;
}

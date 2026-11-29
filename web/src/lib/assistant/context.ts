import "server-only";
import { getCashPosition } from "@/lib/engine/books";
import { generateText, type ChatMessage } from "@/lib/llm";
import type { Providers } from "@/lib/providers";
import { getCustomers, getExpenseBreakdown, getInventory, getRecentExpenses } from "@/lib/queries";
import { istDate, istRange, clockNow } from "@/lib/time";

// The shop's own numbers, handed to the language model so it can make informed suggestions
// (what to put on a bill, what to restock, who to remind) instead of guessing. Read-only, compact,
// and rebuilt for every message so it is never stale.

const rs = (paise: number) => `₹${Math.round(paise / 100).toLocaleString("en-IN")}`;
const rsExact = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export async function shopContext(now = clockNow()): Promise<string> {
  try {
    const month = istRange("month", now);
    const [inventory, customers, spent, recent, cash] = await Promise.all([getInventory(), getCustomers(), getExpenseBreakdown(month.start, month.end), getRecentExpenses(6), getCashPosition(now)]);
    const products = [...inventory].sort((a, b) => b.sold30 - a.sold30 || a.name.localeCompare(b.name)).slice(0, 60);
    const owing = customers.filter((c) => c.balancePaise > 0).sort((a, b) => b.balancePaise - a.balancePaise).slice(0, 15);
    const lines = [
      `SHOP DATA (today ${istDate(now)}; read-only facts about this shop, rupees):`,
      `Products (${inventory.length} total; name | unit | in stock | reorder level | buying price | selling price | sold in last 30 days):`,
      ...products.map((p) => `${p.name} | ${p.unit} | ${p.quantity} | ${p.minStock} | ${p.purchasePricePaise ? rsExact(p.purchasePricePaise) : "?"} | ${p.sellingPricePaise ? rsExact(p.sellingPricePaise) : "NOT SET"} | ${p.sold30}`),
      `Customers: ${customers.length} total; ${owing.length ? "owing money: " + owing.map((c) => `${c.name} ${rs(c.balancePaise)}${c.phone ? "" : " (no phone)"}`).join(", ") : "nobody owes anything"}.`,
      `Expenses this month: ${spent.length ? spent.map((s) => `${s.category} ${rs(s.totalPaise)}`).join(", ") + `, total ${rs(spent.reduce((n, s) => n + s.totalPaise, 0))}` : "none yet"}.`,
      recent.length ? `Latest expenses: ${recent.map((e) => `${e.category} ${rs(e.amountPaise)} (${e.method}${e.description ? ", " + e.description : ""})`).join("; ")}.` : "",
      `Money now: drawer ${rs(cash.cashPaise)}, bank ${rs(cash.bankPaise)}; falling due in the next 7 days: ${rs(cash.duePaise)}; owed to suppliers: ${rs(cash.payablePaise)}; customers owe: ${rs(cash.receivablePaise)}.`,
    ];
    return lines.filter(Boolean).join("\n");
  } catch (error) {
    console.error("shop context failed:", error instanceof Error ? error.message : error);
    return "";
  }
}

/** A grounded answer to an open question ("what should I restock?"), written from the shop's data only. */
export async function adviseFromData(providers: Providers, messages: ChatMessage[], context: string, language: "hinglish" | "english"): Promise<string> {
  const system = `You are the assistant inside a small Indian kirana shop's accounting app, talking to the shop owner out loud.
Answer ONLY from the SHOP DATA below. Never invent products, customers, amounts or dates. If the data does not contain the answer, say so briefly.
Be concrete and useful: name the products, customers or expense categories and give the numbers from the data. Give a recommendation when one is asked for or clearly helps (for example what to restock first, who to remind about credit, which cost is high).
Reply in ${language === "hinglish" ? "simple spoken Hindi in Devanagari script (product and person names stay as they are)" : "simple, friendly English"}, at most 4 short sentences, no lists, no markdown, money as ₹ digits.
You can only talk: you cannot save or change anything. Do not offer to record things unless the owner asked for that; if they did, tell them to say it as a command (for example "sold 2 Maggi").

${context}`;
  const reply = await generateText(providers, system, messages.slice(-6));
  return reply.trim().slice(0, 900);
}

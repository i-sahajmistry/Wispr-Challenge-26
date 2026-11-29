import { parseTextWithRules, type IntentName } from "./intent";
import type { Catalog } from "./resolve";

// "Sharma ko 5000 diye aur 20 kilo cheeni aayi" is two entries. The assistant handles one at a time, so the first is
// drafted now and the rest is offered once it is saved: nothing the owner said is silently dropped.

const WRITES = new Set<IntentName>(["record_sale", "record_credit", "record_payment", "add_stock", "adjust_stock", "add_customer", "add_product", "update_product", "remove_product", "pay_supplier", "record_expense", "record_withdrawal"]);
/** Entries made of item lists: "2 kilo cheeni aur 3 maggi becha" is one bill, not two. */
const ITEM_LISTS = new Set<IntentName>(["record_sale", "add_stock", "adjust_stock"]);
const CONNECT = /\s*(?:,|;|\baur\b|\band\b|\bphir\b|\bfir\b|\bthen\b|\bplus\b|और|फिर)\s*/i;

/** The separate entries in a message, in the order said; a single entry (or a question) comes back as itself. */
export function splitOperations(text: string, catalog: Catalog): string[] {
  const parts = text.split(CONNECT).map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return [text];
  const kind = (seg: string) => parseTextWithRules(seg, catalog).intent;
  const groups: { text: string; intent: IntentName | null }[] = [];
  let lead = "";
  for (const seg of parts) {
    const intent = kind(seg);
    if (!WRITES.has(intent)) {
      // Words that belong to the entry next to them: the items before "becha", or "cash" after it.
      if (groups.length) groups[groups.length - 1].text += `, ${seg}`;
      else lead = lead ? `${lead} aur ${seg}` : seg;
      continue;
    }
    const last = groups.at(-1);
    if (last?.intent && ITEM_LISTS.has(last.intent) && last.intent === intent) last.text += ` aur ${seg}`;
    else {
      groups.push({ text: lead ? `${lead} aur ${seg}` : seg, intent });
      lead = "";
    }
  }
  return groups.length >= 2 ? groups.map((g) => g.text) : [text];
}

import type { T } from "@/lib/i18n/core";

/**
 * Phrases the books store in English ("Goods on credit", "Bill of 3 items on credit") shown in the
 * chosen language. Unknown text (a note the owner typed) is shown as written.
 */
export function dbText(t: T, text: string): string {
  const bill = /^Bill of (\d+) items? on credit$/.exec(text);
  if (bill) {
    const n = Number(bill[1]);
    return n === 1 ? t("Bill of 1 item on credit") : t("Bill of {n} items on credit", { n });
  }
  return t(text);
}

import { makeT, type Locale } from "@/lib/i18n/core";
import type { ExampleNames } from "@/lib/queries";

/**
 * "Try saying" phrases, filled with names from the shop's own database. The phrases are in the
 * visitor's language (English or Devanagari Hindi); product and customer names stay as stored.
 * The parser understands English, Hinglish and Devanagari input whatever language is shown.
 */
export function examplesFor(e: ExampleNames, locale: Locale = "en") {
  const t = makeT(locale);
  const hi = locale === "hi";
  const sale = hi
    ? [`2 किलो ${e.product} और एक ${e.product2}, नकद में`, `${e.customer} को 500 का सामान उधार दिया`, `एक ${e.product2}, यूपीआई से`]
    : [`2 kg ${e.product} and one ${e.product2}, cash`, `Gave ${e.customer} 500 rupees of goods on credit`, `One ${e.product2}, paid by UPI`];
  const stock = hi ? `${e.product} का स्टॉक कितना है?` : `How much ${e.product} is left?`;
  const today = hi ? "आज कितनी बिक्री हुई?" : "How much did we sell today?";
  return {
    ask: [today, stock, hi ? `${e.customer} का कितना उधार है?` : `How much does ${e.customer} owe?`],
    sale,
    guides: [
      { title: t("Record a sale"), say: sale.slice(0, 2) },
      { title: t("Check or add stock"), say: [stock, hi ? `20 किलो ${e.product} आई है` : `20 kg ${e.product} arrived`] },
      { title: t("Customer credit"), say: [hi ? `${e.customer2} का कितना उधार है?` : `How much does ${e.customer2} owe?`, hi ? `${e.customer} ने 200 रुपये वापस दिए` : `${e.customer} paid back 200 rupees`] },
      { title: t("Reports"), say: [today, hi ? "इस हफ्ते कितना मुनाफ़ा हुआ?" : "How much profit did we make this week?"] },
    ],
  };
}
export type Examples = ReturnType<typeof examplesFor>;

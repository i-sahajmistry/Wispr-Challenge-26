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
  const forecast = hi ? "क्या अगले हफ्ते पैसा कम पड़ेगा?" : "Will cash run short next week?";
  /** The short "Try saying" chips under the mic: three quick ones, one each for sales, cash and stock. */
  /** "Aata (loose)" reads as "Aata" on a chip; the parser still finds the product. */
  const short = e.product.replace(/\s*\(.*?\)/g, "");
  const shortForecast = hi ? "क्या पैसा कम पड़ेगा?" : "Will cash run short?";
  return {
    ask: [hi ? "आज की बिक्री?" : "Today's sales?", shortForecast, hi ? `${short} कितना बचा?` : `How much ${short} left?`],
    /** The forecasting question in `ask`, so the checks can hold it to the cash forecast. */
    forecast: shortForecast,
    sale,
    guides: [
      { title: t("Record a sale"), say: sale.slice(0, 2) },
      { title: t("Check or add stock"), say: [stock, hi ? `20 किलो ${e.product} आई है` : `20 kg ${e.product} arrived`] },
      { title: t("Customer credit"), say: [hi ? `${e.customer2} का कितना उधार है?` : `How much does ${e.customer2} owe?`, hi ? `${e.customer} ने 200 रुपये वापस दिए` : `${e.customer} paid back 200 rupees`] },
      { title: t("Reports"), say: [today, hi ? "इस हफ्ते कितना मुनाफ़ा हुआ?" : "How much profit did we make this week?"] },
      { title: t("Forecast"), say: [forecast, hi ? `${e.product2} कब खत्म होगा?` : `When will ${e.product2} run out?`] },
    ],
  };
}
export type Examples = ReturnType<typeof examplesFor>;

/**
 * Everything the voice assistant can do, for Help: what each group covers and phrases to try,
 * filled with the shop's own names. Mirrors the intents in lib/assistant/intent.ts.
 */
export function capabilitiesFor(e: ExampleNames, locale: Locale = "en") {
  const t = makeT(locale);
  const hi = locale === "hi";
  const say = (en: string[], h: string[]) => (hi ? h : en);
  return [
    {
      title: t("Today's plan"),
      hint: t("The most valuable things to do today, and your survival score."),
      say: say(["What should I do today?", "Give me the shop summary"], ["आज क्या करना चाहिए?", "दुकान का हाल बताओ"]),
    },
    {
      title: t("Sales and profit"),
      hint: t("Sales, real profit after costs, comparisons and next week's sales."),
      say: say(["How much did we sell today?", "How much profit did we make this week?", "Compare this week with last week", "How much will we sell next week?"], ["आज कितनी बिक्री हुई?", "इस हफ्ते कितना मुनाफ़ा हुआ?", "इस हफ्ते की तुलना पिछले हफ्ते से करो", "अगले हफ्ते कितनी बिक्री होगी?"]),
    },
    {
      title: t("Cash"),
      hint: t("The cash forecast, and how much you can safely take home."),
      say: say(["Will cash run short next week?", "How much can I withdraw safely?"], ["क्या अगले हफ्ते पैसा कम पड़ेगा?", "कितना पैसा निकाल सकता हूँ?"]),
    },
    {
      title: t("Stock"),
      hint: t("What is left, what is running low, when it runs out and what to order."),
      say: say([`How much ${e.product} is left?`, "What is running low?", `When will ${e.product2} run out?`, "What to order this week?"], [`${e.product} का स्टॉक कितना है?`, "क्या खत्म होने वाला है?", `${e.product2} कब खत्म होगा?`, "क्या ऑर्डर करूँ?"]),
    },
    {
      title: t("Buying plan"),
      hint: t("The best basket for your budget that still leaves cash for bills."),
      say: say(["What to buy with 10,000?"], ["10,000 में क्या खरीदूँ?"]),
    },
    {
      title: t("What if…"),
      hint: t("Test a surprise before it happens, and get a plan to stay safe."),
      say: say([`${e.supplier} wants 8,000 tomorrow`, "A distributor offers 20,000 of goods at 10% off, should I take it?", "What if sales drop 20%?", "Can I withdraw 5,000 for home?"], [`${e.supplier} कल 8,000 माँग रहा है`, "डिस्ट्रीब्यूटर 20,000 का माल 10% छूट पर दे रहा है, लूँ?", "अगर बिक्री 20% कम हो जाए तो?", "5,000 घर के लिए निकाल लूँ?"]),
    },
    {
      title: t("Customer credit"),
      hint: t("Who owes how much, and whom to call first."),
      say: say([`How much does ${e.customer} owe?`, "Whom should I collect from today?"], [`${e.customer} का कितना उधार है?`, "आज किससे पैसे लेने हैं?"]),
    },
    {
      title: t("Record by voice"),
      hint: t("Sales, credit, repayments, goods received, stock counts, expenses, supplier payments, new customers and products, price changes. You always see a preview before anything is saved, and the last entry can be undone."),
      say: say(
        [`2 kg ${e.product} and one ${e.product2}, cash`, `Gave ${e.customer} 500 rupees of goods on credit`, `${e.customer2} paid back 200 rupees`, `20 kg ${e.product} arrived from ${e.supplier}`, `Only 5 ${e.product2} left`, "Paid 300 for electricity", `Paid ${e.supplier} 5,000`, "Undo the last entry"],
        [`2 किलो ${e.product} और एक ${e.product2}, नकद में`, `${e.customer} को 500 का सामान उधार दिया`, `${e.customer2} ने 200 रुपये वापस दिए`, `${e.supplier} से 20 किलो ${e.product} आई है`, `${e.product2} सिर्फ़ 5 बचे हैं`, "बिजली का बिल 300 दिया", `${e.supplier} को 5,000 दिए`, "पिछली एंट्री हटा दो"],
      ),
    },
  ];
}


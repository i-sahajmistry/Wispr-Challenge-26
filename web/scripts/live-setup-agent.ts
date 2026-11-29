// Drives /api/setup-agent like the browser does, with scripted owner utterances.
// Needs the app running with a Sarvam key in its environment.   npx tsx scripts/live-setup-agent.ts [en|hi|hinglish]
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
type Draft = Record<string, unknown> & { products: { name: string }[] };
const EMPTY: Draft = { shop: { name: "", city: "", phone: "" }, cash: { drawer: null, bank: null }, products: [], suppliers: [], costs: [] };
const SCRIPTS: Record<string, [string, string[], string]> = {
  en: ["en", ["My shop is called Sharma General Store in Kanpur", "I sell rice, Maggi and Amul milk", "Rice I buy at 45, I have 80 kg", "Maggi standard rates are fine, I have 40 packets", "Milk I buy for 27, 24 packets", "I have 5000 rupees in the drawer and 20000 in the bank", "I also sell kala namak, I buy it for 22", "Supplier is Agarwal Traders, phone 9811122233, 7 days credit", "Rent is 12000 on the 5th, helper salary 8000 on the 1st", "That's all"], "yes please open it"],
  hinglish: ["en", ["mera dukaan ka naam Gupta Kirana hai, Lucknow mein", "chawal, dal, Maggi, doodh aur Parle-G rakhta hoon", "sabke standard rate theek hain, chawal 40 kilo, dal 20 kilo, Maggi 30 packet, doodh 24 packet, Parle-G 50 packet", "galle mein paanch hazaar aur bank mein dedh lakh hai", "kiraya das hazaar hai har mahine ki 1 tarikh ko", "bas itna hi"], "haan kar do"],
  hi: ["hi", ["मेरी दुकान का नाम वर्मा स्टोर है, जयपुर में", "मैं आटा, चीनी, मैगी और अमूल दूध बेचता हूँ", "सबके स्टैंडर्ड रेट ठीक हैं, आटा 50 किलो, चीनी 30 किलो, मैगी 40 पैकेट, दूध 20 पैकेट", "गल्ले में आठ हज़ार और बैंक में पचास हज़ार रुपये हैं", "बिजली का बिल तीन हज़ार है, हर महीने की 10 तारीख़", "बस इतना ही"], "हाँ, खोल दो"],
};

type Reply = { error?: string; reply: string; draft: Draft; awaitingConfirm: boolean; missing: unknown; confirm: unknown; reask?: boolean };

async function main() {
  const [locale, lines, yes] = SCRIPTS[process.argv[2] ?? "en"];
  let draft = EMPTY, awaiting = false;
  let msgs: { role: string; content: string }[] = [];
  const times: number[] = [];

  async function turn(said: string): Promise<Reply> {
    msgs = [...msgs, { role: "user", content: said }];
    const t0 = Date.now();
    const res = await fetch(`${BASE}/api/setup-agent`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages: msgs.slice(-12), draft, locale, awaitingConfirm: awaiting }), signal: AbortSignal.timeout(60_000) });
    const d = (await res.json().catch(() => ({ error: `HTTP ${res.status}` }))) as Reply;
    const secs = (Date.now() - t0) / 1000;
    times.push(secs);
    if (d.error) { console.log(`USER: ${said}\n  ERROR ${d.error}`); return d; }
    draft = d.draft;
    awaiting = d.awaitingConfirm;
    msgs = [...msgs, { role: "assistant", content: d.reply }];
    console.log(`USER: ${said}\n  BOT (${secs.toFixed(1)}s): ${d.reply}\n  products=${JSON.stringify(draft.products.map((p) => p.name))} missing=${JSON.stringify(d.missing)} await=${awaiting} confirm=${JSON.stringify(d.confirm)}`);
    return d;
  }

  for (const l of lines) await turn(l);
  let d = await turn(locale === "en" ? "ok that's everything, summarise" : "बस, सारांश बताइए");
  if (!awaiting) d = await turn(locale === "en" ? "yes that is all, please ask me to open the shop" : "ठीक है, दुकान खोलने के लिए पूछिए");
  d = await turn(yes);
  if (d.reask) { console.log("  (app re-asked)"); d = await turn(yes); } // the app re-asked instead of opening; a second yes now counts
  console.log("\nFINAL DRAFT:", JSON.stringify(draft));
  console.log(`confirm=${JSON.stringify(d.confirm)}  turns=${times.length} avg=${(times.reduce((a, b) => a + b, 0) / times.length).toFixed(1)}s max=${Math.max(...times).toFixed(1)}s`);
}
main().catch((e) => { console.error(e); process.exit(1); });

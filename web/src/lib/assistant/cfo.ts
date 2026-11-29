import "server-only";
import { getDb } from "@/lib/db";
import { getBriefing, getCollections } from "@/lib/engine/briefing";
import type { Scenario } from "@/lib/engine/scenario";
import { getOfferCheck, getSimulation } from "@/lib/engine/simulate";
import { getCustomerBalance } from "@/lib/services/customers";
import { addDays } from "@/lib/time";
import { pick, rs, spoken, type AssistantReply, type Lang, type Option } from "./answer";
import type { Intent } from "./intent";
import { resolve, type Catalog } from "./resolve";

// The CFO's answers: today's actions, whom to collect from, and what a surprise would do to cash.
// Every number comes from the engines; the words are templates.

const dayFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" });
function on(lang: Lang, day: string, today: string) {
  if (day <= today) return pick(lang, "aaj", "today");
  if (day === addDays(today, 1)) return pick(lang, "kal", "tomorrow");
  return dayFmt.format(new Date(`${day}T12:00:00+05:30`));
}
const and = (lang: Lang, parts: string[]) => (parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} ${pick(lang, "aur", "and")} ${parts.at(-1)}`);
const say = (lang: Lang, hi: string, en: string): Option => ({ label: pick(lang, hi, en), say: pick(lang, hi, en) });

export async function morningBriefing(intent: Intent, now: Date): Promise<AssistantReply> {
  const lang = intent.language;
  const { actions } = await getBriefing(now);
  if (!actions.length) return { reply: pick(lang, "Aaj sab theek hai, koi zaroori kaam nahi. 👍", "All good today: nothing urgent. 👍") };
  const top = actions.slice(0, 3);
  const lines = top.map((a, i) => `${i + 1}) ${lang === "english" ? a.title : a.hi}.`);
  return {
    reply: pick(lang, `Aaj ke ${top.length} zaroori kaam: ${lines.join(" ")}`, `Today's top ${top.length}: ${lines.join(" ")}`),
    card: {
      title: pick(lang, "Aaj kya karein", "Today's actions"),
      rows: actions.map((a) => ({ label: a.title, value: rs(a.amountPaise), tone: a.kind === "crunch" ? ("red" as const) : a.kind === "collect" || a.kind === "pay" ? ("amber" as const) : undefined })),
      link: { label: pick(lang, "Home par dekhiye", "Open home"), href: "/" },
    },
    options: [say(lang, "Kisse paise lene hain?", "Who should I collect from?"), say(lang, "Kitne ka maal le sakta hoon?", "How much stock can I buy?")],
  };
}

export async function collections(intent: Intent, now: Date): Promise<AssistantReply> {
  const lang = intent.language;
  const c = await getCollections(now);
  if (!c.list.length) {
    return {
      reply: pick(lang, `Koi bhi customer der nahi kar raha. Kul udhaar ${rs(c.totalOwedPaise)} hai, sab apne samay par de rahe hain.`, `Nobody is behind. Total udhaar is ${rs(c.totalOwedPaise)}, and everyone is paying on their usual pace.`),
      options: [say(lang, "Kis kis ka udhaar baaki hai?", "Who owes money?")],
    };
  }
  const top = c.list.slice(0, 3);
  const since = (d: string | null) => (d ? Math.round((Date.parse(c.today) - Date.parse(d)) / 86_400_000) : null);
  const first = top[0];
  const days = since(first.lastPaidOn);
  const why = days !== null ? pick(lang, ` ${first.name} ne ${days} din se kuch nahi diya.`, ` ${first.name} last paid ${days} days ago.`) : "";
  const need = c.crunch ? pick(lang, ` ${on(lang, c.crunch.day, c.today)} ko paisa kam padega, isliye aaj hi phone kijiye.`, ` Cash runs low on ${on(lang, c.crunch.day, c.today)}, so call today.`) : "";
  const total = top.reduce((s, x) => s + x.owedPaise, 0);
  return {
    reply: pick(
      lang,
      `Pehle in se maangiye: ${and(lang, top.map((x) => `${x.name} ${rs(x.owedPaise)}`))}, kul ${rs(total)}.${why}${need}`,
      `Ask these first: ${and(lang, top.map((x) => `${x.name} ${rs(x.owedPaise)}`))}, ${rs(total)} in all.${why}${need}`,
    ),
    card: {
      title: pick(lang, "Pehle kisse maangein", "Collect first"),
      rows: c.list.slice(0, 6).map((x) => {
        const d = since(x.lastPaidOn);
        return { label: `${x.name}${d !== null ? pick(lang, ` · ${d} din se nahi diya`, ` · last paid ${d} days ago`) : ""}`, value: rs(x.owedPaise), tone: x.late ? ("red" as const) : ("amber" as const) };
      }),
      link: { label: pick(lang, "Khata kholiye", "Open khata"), href: "/customers" },
    },
  };
}

/** A customer said by name: one match, or of several (two Mohans) the one who owes more. */
async function customerId(said: string, catalog: Catalog): Promise<{ id: string; name: string } | null> {
  const m = resolve(said, catalog.customers);
  if (m.status === "found") return { id: m.entry.id, name: m.entry.name };
  if (m.status !== "ambiguous") return null;
  const db = await getDb();
  const owed = await Promise.all(m.options.map(async (o) => ({ o, owed: await getCustomerBalance(db, o.id) })));
  const best = owed.sort((a, b) => b.owed - a.owed)[0].o;
  return { id: best.id, name: best.name };
}

export async function whatIf(intent: Intent, catalog: Catalog, now: Date): Promise<AssistantReply> {
  const lang = intent.language;
  const supplierMatch = intent.supplier ? resolve(intent.supplier, catalog.suppliers) : null;
  const supplier = supplierMatch?.status === "found" ? supplierMatch.entry.name : null;
  const amount = intent.amount_rupees && intent.amount_rupees > 0 ? Math.round(intent.amount_rupees) * 100 : 0;

  if (intent.discount_pct && intent.discount_pct > 0 && amount) return offer(lang, supplier, amount, intent.discount_pct, now);

  const s: Scenario = {};
  if (amount) {
    if (!supplier) {
      return {
        reply: pick(lang, "Kaunsa supplier paise maang raha hai? Naam boliye, jaise: Sharma kal 8000 maang raha hai.", "Which supplier is asking for money? Say the name, like: Sharma wants 8000 tomorrow."),
        options: catalog.suppliers.slice(0, 4).map((x) => ({ label: x.name, say: pick(lang, `${x.name} kal ${amount / 100} maang raha hai`, `${x.name} wants ${amount / 100} tomorrow`) })),
      };
    }
    s.supplier = { name: supplier, amountPaise: amount, inDays: Math.max(0, Math.min(14, Math.round(intent.in_days ?? 1))) };
  }
  let lateName: string | null = null;
  if (intent.late_days && intent.late_days > 0) {
    const who = intent.customer ? await customerId(intent.customer, catalog) : null;
    lateName = who?.name ?? null;
    s.late = { days: Math.min(30, Math.round(intent.late_days)), customerId: who?.id };
  }
  if (intent.sales_down_pct && intent.sales_down_pct > 0) s.salesDown = Math.min(90, intent.sales_down_pct) / 100;
  if (intent.withdrawal_rupees && intent.withdrawal_rupees > 0) s.withdrawalPaise = Math.round(intent.withdrawal_rupees) * 100;
  if (!s.supplier && !s.late && !s.salesDown && !s.withdrawalPaise) {
    return {
      reply: pick(lang, "Kaunsi surprise dekhni hai? Jaise: Sharma kal 8000 maang raha hai, ya udhaar 7 din late aaye to.", "Which surprise should I check? Like: Sharma wants 8000 tomorrow, or udhaar comes in 7 days late."),
      options: [say(lang, "Udhaar 7 din late aaye to?", "What if udhaar is 7 days late?"), say(lang, "Sale 20% kam ho gayi to?", "What if sales drop 20%?")],
    };
  }

  const sim = await getSimulation(null, s, true, now);
  const r = sim.recovery!;
  const a = sim.after;
  const parts: string[] = [];
  if (s.supplier) parts.push(pick(lang, `${s.supplier.name.split(" ")[0]} ko ${on(lang, addDays(sim.today, s.supplier.inDays), sim.today)} ${rs(s.supplier.amountPaise)}`, `${s.supplier.name.split(" ")[0]} takes ${rs(s.supplier.amountPaise)} ${on(lang, addDays(sim.today, s.supplier.inDays), sim.today)}`));
  if (s.late) parts.push(pick(lang, `${lateName ? `${lateName} ka` : "sabka"} udhaar ${s.late.days} din late`, `${lateName ? `${lateName}'s` : "all"} udhaar ${s.late.days} days late`));
  if (s.salesDown) parts.push(pick(lang, `sale ${Math.round(s.salesDown * 100)}% kam`, `sales ${Math.round(s.salesDown * 100)}% down`));
  if (s.withdrawalPaise) parts.push(pick(lang, `ghar ke liye ${rs(s.withdrawalPaise)}`, `${rs(s.withdrawalPaise)} taken home`));
  const what = and(lang, parts);

  let reply: string;
  if (a.verdict === "ok") {
    reply = pick(lang, `Agar ${what}: phir bhi paisa theek rahega, sabse kam ${rs(a.lowest.paise)} (${on(lang, a.lowest.day, sim.today)}), cushion ${rs(sim.bufferPaise)} se upar. 👍`, `If ${what}: cash still holds, the lowest is ${rs(a.lowest.paise)} (${on(lang, a.lowest.day, sim.today)}), above the ${rs(sim.bufferPaise)} cushion. 👍`);
  } else {
    const hit = pick(lang, `Agar ${what}: ${on(lang, a.lowest.day, sim.today)} ko paisa ${rs(a.lowest.paise)} reh jayega, cushion ${rs(sim.bufferPaise)} se kam.`, `If ${what}: cash falls to ${rs(a.lowest.paise)} on ${on(lang, a.lowest.day, sim.today)}, below the ${rs(sim.bufferPaise)} cushion.`);
    const steps: string[] = [];
    const names = r.calls.slice(0, 3).map((c) => c.name);
    const people = r.calls.length > 3 ? pick(lang, `${names.join(", ")} aur ${r.calls.length - 3} aur logon`, `${names.join(", ")} and ${r.calls.length - 3} more`) : and(lang, names);
    if (r.calls.length) steps.push(pick(lang, `${people} se udhaar maangiye (lagbhag ${rs(r.expectPaise)})`, `ask ${people} for udhaar (about ${rs(r.expectPaise)})`));
    if (r.basket.costPaise < sim.planned.costPaise) steps.push(pick(lang, `maal ${rs(r.basket.costPaise)} ka lijiye, ${rs(sim.planned.costPaise)} ki jagah`, `buy ${rs(r.basket.costPaise)} of stock instead of ${rs(sim.planned.costPaise)}`));
    const fix = steps.length
      ? pick(lang, ` Kya karein: ${and(lang, steps)}. Isse sabse kam ${rs(r.cash.lowest.paise)} rahega, ${rs(Math.max(0, r.preservedPaise))} bacha.`, ` What to do: ${and(lang, steps)}. Then the lowest is ${rs(r.cash.lowest.paise)}, ${rs(Math.max(0, r.preservedPaise))} preserved.`)
      : pick(lang, " Sirf zaroori maal lijiye aur udhaar wasool kijiye.", " Buy only essentials and collect udhaar.");
    reply = hit + fix;
  }
  const q = new URLSearchParams({ recover: "1" });
  if (s.supplier) {
    q.set("sup", s.supplier.name);
    q.set("amt", String(s.supplier.amountPaise / 100));
    q.set("in", String(s.supplier.inDays));
  }
  if (s.late) {
    q.set("late", String(s.late.days));
    if (s.late.customerId) q.set("who", s.late.customerId);
  }
  if (s.salesDown) q.set("slow", String(Math.round(s.salesDown * 100)));
  if (s.withdrawalPaise) q.set("take", String(s.withdrawalPaise / 100));
  const tone = (p: number) => (p < 0 ? ("red" as const) : p < sim.bufferPaise ? ("amber" as const) : ("green" as const));
  return {
    reply,
    card: {
      title: pick(lang, "Agar aisa hua", "What if"),
      rows: [
        { label: pick(lang, "Sabse kam paisa, bina surprise", "Lowest cash, no surprise"), value: rs(sim.before.lowest.paise), tone: tone(sim.before.lowest.paise) },
        { label: pick(lang, "Surprise ke saath", "With the surprise"), value: rs(a.lowest.paise), tone: tone(a.lowest.paise) },
        ...(a.verdict !== "ok" ? [{ label: pick(lang, "Recover ke baad", "After Recover"), value: rs(r.cash.lowest.paise), tone: tone(r.cash.lowest.paise) }] : []),
        { label: pick(lang, "Safety cushion", "Safety cushion"), value: rs(sim.bufferPaise) },
      ],
      link: { label: pick(lang, "Poora plan dekhiye", "See the full plan"), href: `/simulate?${q}` },
    },
  };
}

async function offer(lang: Lang, supplier: string | null, listPaise: number, pct: number, now: Date): Promise<AssistantReply> {
  const o = await getOfferCheck(supplier, listPaise, pct, now);
  const who = o.supplier ? spoken(o.supplier).split(" ")[0] : pick(lang, "Distributor", "The distributor");
  const extra = o.full.extraPaise > 0 ? pick(lang, ` Isme ${rs(o.full.extraPaise)} ka maal mahine bhar mein nahi bikega.`, ` ${rs(o.full.extraPaise)} of it won't sell within a month.`) : "";
  let reply: string;
  if (o.verdict === "take") {
    reply = pick(lang, `Le lijiye: ${pct}% chhoot se ${rs(o.full.savedPaise)} bachenge, aur paisa sabse kam ${rs(o.after.lowest.paise)} rahega, cushion se upar.${extra}`, `Take it: the ${pct}% discount saves ${rs(o.full.savedPaise)}, and cash stays above the cushion (lowest ${rs(o.after.lowest.paise)}).${extra}`);
  } else if (o.verdict === "part") {
    reply = pick(
      lang,
      `Poora ${rs(listPaise)} ka mat lijiye: ${on(lang, o.after.lowest.day, o.today)} ko paisa ${rs(o.after.lowest.paise)} reh jayega, cushion ${rs(o.bufferPaise)} se kam.${extra} Sirf ${rs(o.part.listPaise)} ka lijiye: ${rs(o.part.savedPaise)} bachenge aur paisa ${rs(o.part.lowest.paise)} se neeche nahi jayega.`,
      `Don't take all ${rs(listPaise)}: cash would fall to ${rs(o.after.lowest.paise)} on ${on(lang, o.after.lowest.day, o.today)}, below the ${rs(o.bufferPaise)} cushion.${extra} Take only ${rs(o.part.listPaise)}: it saves ${rs(o.part.savedPaise)} and cash stays at ${rs(o.part.lowest.paise)} or more.`,
    );
  } else if (o.full.gainPaise <= 0) {
    reply = pick(lang, `Mat lijiye: ${rs(o.full.savedPaise)} ki chhoot se zyada ${rs(o.full.holdingPaise)} ka nuksaan extra stock pada rehne se hoga.${extra}`, `Skip it: the ${rs(o.full.savedPaise)} discount is less than the ${rs(o.full.holdingPaise)} that extra stock costs to hold.${extra}`);
  } else {
    reply = pick(lang, `Abhi mat lijiye: paisa pehle se tight hai, ${on(lang, o.after.lowest.day, o.today)} ko ${rs(o.after.lowest.paise)} reh jayega.${extra}`, `Not now: cash is already tight, it would fall to ${rs(o.after.lowest.paise)} on ${on(lang, o.after.lowest.day, o.today)}.${extra}`);
  }
  return {
    reply,
    card: {
      title: pick(lang, `${who} ka offer`, `${who}'s offer`),
      rows: [
        { label: pick(lang, `Maal (${pct}% chhoot)`, `Goods (${pct}% off)`), value: `${rs(listPaise)} → ${rs(o.full.payPaise)}` },
        { label: pick(lang, "Mahine mein bikega", "Sells within a month"), value: rs(o.full.usefulPaise) },
        { label: pick(lang, "Chhoot se bachat", "Discount saved"), value: rs(o.full.savedPaise), tone: "green" },
        ...(o.full.extraPaise > 0 ? [{ label: pick(lang, "Extra stock ka nuksaan", "Cost of extra stock"), value: rs(o.full.holdingPaise), tone: "amber" as const }] : []),
        { label: pick(lang, "Sabse kam paisa (poora lene par)", "Lowest cash (all of it)"), value: rs(o.after.lowest.paise), tone: o.after.lowest.paise < o.bufferPaise ? ("red" as const) : ("green" as const) },
        ...(o.verdict === "part" ? [{ label: pick(lang, "Sahi order", "Best order"), value: rs(o.part.listPaise), tone: "green" as const }] : []),
      ],
      link: { label: pick(lang, "Kharid plan", "Purchase plan"), href: "/plan" },
    },
  };
}

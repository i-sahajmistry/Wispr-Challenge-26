// A brand-new shop with 7 days of realistic trading, on a throwaway database (never touches web/.data).
// Every number the app shows is compared with an independent tally of the same sales.
//   npm run week:check            (LOAD=1 writes the shop into the real database instead: stop the web app first)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

if (!process.env.LOAD) process.env.PGLITE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "week-check-"));
let failed = 0;
const ok = (c: boolean, m: string) => { console.log(c ? "  ok  " : "  FAIL", m); if (!c) failed++; };
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

// rate = true average units a day, open = opening stock, ago = days since it was first stocked
type P = { name: string; cat: string; unit: "kg" | "packet" | "bottle"; buy: number; sell: number; open: number; min: number; rate: number; ago?: number };
const CATALOG: P[] = [
  { name: "Aashirvaad Atta 5kg", cat: "Staples", unit: "packet", buy: 230, sell: 255, open: 60, min: 15, rate: 8 },
  { name: "Sugar", cat: "Staples", unit: "kg", buy: 42, sell: 48, open: 80, min: 20, rate: 6 },
  { name: "Toor Dal", cat: "Staples", unit: "kg", buy: 120, sell: 140, open: 50, min: 10, rate: 3 },
  { name: "Fortune Oil 1L", cat: "Staples", unit: "bottle", buy: 130, sell: 150, open: 40, min: 10, rate: 4 },
  { name: "Amul Milk 500ml", cat: "Dairy", unit: "packet", buy: 26, sell: 28, open: 45, min: 15, rate: 14 },
  { name: "Maggi Noodles", cat: "Snacks", unit: "packet", buy: 12, sell: 14, open: 100, min: 20, rate: 10 },
  { name: "Parle-G", cat: "Snacks", unit: "packet", buy: 8, sell: 10, open: 120, min: 30, rate: 12 },
  { name: "Tata Tea 250g", cat: "Staples", unit: "packet", buy: 140, sell: 160, open: 200, min: 5, rate: 1 },
  { name: "Salt", cat: "Staples", unit: "kg", buy: 18, sell: 22, open: 30, min: 5, rate: 2 },
  { name: "Surf Excel 1kg", cat: "Household", unit: "packet", buy: 120, sell: 135, open: 50, min: 8, rate: 3 },
  { name: "Dettol 500ml", cat: "Household", unit: "bottle", buy: 90, sell: 110, open: 12, min: 3, rate: 0, ago: 45 }, // stocked 45 days ago, never sold
  { name: "Bournvita 500g", cat: "Dairy", unit: "packet", buy: 210, sell: 240, open: 10, min: 2, rate: 0 }, // new, not sold yet
];
const DAYS = 7;
const WEEKEND = [0, 6]; // Sunday and Saturday sell 30% more

function rng(seed: number) { let a = seed; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

async function main() {
  const { closeDb, getHandle, schema } = await import("../src/lib/db");
  const { createShop } = await import("../src/lib/services/onboarding");
  const { recordSale } = await import("../src/lib/services/sales");
  const { addCustomer, recordPayment } = await import("../src/lib/services/customers");
  const { getTopProducts, getDailySales, getLowStock, getUdharSummary } = await import("../src/lib/queries");
  const { getPeriodBooks, getCashPosition } = await import("../src/lib/engine/books");
  const { getForecast } = await import("../src/lib/engine/forecast");
  const { getPlan } = await import("../src/lib/engine/plan");
  const { getBriefing, getCollections } = await import("../src/lib/engine/briefing");
  const { istDate, istAt, istDayStart, addDays } = await import("../src/lib/time");
  const { sql } = await import("drizzle-orm");
  const { db } = await getHandle({ autoSeed: false });

  const first = addDays(istDate(new Date()), -DAYS);
  await createShop(db, {
    store: { name: "Week Check Kirana", city: "Lucknow" },
    suppliers: [{ key: "s", name: "Agarwal Traders", creditDays: 7 }],
    products: CATALOG.map((p) => ({ name: p.name, category: p.cat, unit: p.unit, buy: p.buy, sell: p.sell, qty: p.open, min: p.min, supplierKey: "s" })),
    cash: { drawer: 20000, bank: 5000 },
    fixedCosts: [{ kind: "rent", title: "Shop rent", amount: 8000, day: 5 }, { kind: "salary", title: "Helper", amount: 6000, day: 1 }],
  });
  for (const p of CATALOG) await db.update(schema.products).set({ sellingPricePaise: p.sell * 100 }).where(sql`name = ${p.name}`);
  const prod = Object.fromEntries((await db.select().from(schema.products)).map((p) => [p.name, p]));
  // The shop opened the evening before the first trading day (Dettol 45 days earlier).
  await db.execute(sql`update cash_entries set created_at = ${istAt(addDays(first, -1), 18)} where kind = 'opening'`);
  for (const p of CATALOG) await db.execute(sql`update inventory_movements set created_at = ${istAt(addDays(first, -1 - (p.ago ?? 0)), 18)} where product_id = ${prod[p.name].id} and reason = 'opening'`);

  // ---- 7 days of trading, tallied independently as we go ----
  const rnd = rng(7);
  const poisson = (m: number) => { const l = Math.exp(-m); let k = 0, p = 1; do { k++; p *= rnd(); } while (p > l); return k - 1; };
  const tally = new Map(CATALOG.map((p) => [p.name, { qty: 0, rev: 0, byDay: Array<number>(DAYS).fill(0) }]));
  const stock = new Map(CATALOG.map((p) => [p.name, p.open]));
  const dayRev = Array<number>(DAYS).fill(0);
  let cashIn = 0, upiIn = 0, credit = 0, bills = 0, cogs = 0;
  const custIds = new Map<string, string>();
  const owed = new Map<string, number>();
  const people = ["Sharma ji", "Mrs Verma"];
  for (const name of people) custIds.set(name, (await addCustomer(db, { name, phone: "9812345670" })).id);
  for (let d = 0; d < DAYS; d++) {
    const date = addDays(first, d);
    const factor = WEEKEND.includes(new Date(`${date}T00:00:00Z`).getUTCDay()) ? 1.3 : 1;
    // Each product's demand today (Poisson around its rate, capped by stock) is dropped into random bills.
    const billLines: Map<string, number>[] = Array.from({ length: 12 }, () => new Map());
    for (const p of CATALOG) {
      const take = Math.min(poisson(p.rate * factor), stock.get(p.name)!);
      for (let u = 0; u < take; u++) { const m = billLines[Math.floor(rnd() * 12)]; m.set(p.name, (m.get(p.name) ?? 0) + 1); }
      stock.set(p.name, stock.get(p.name)! - take);
    }
    for (let b = 0; b < 12; b++) {
      const picked = [...billLines[b]].map(([name, qty]) => ({ p: CATALOG.find((x) => x.name === name)!, qty }));
      if (!picked.length) continue;
      const total = picked.reduce((s, l) => s + l.qty * l.p.sell, 0);
      const r = rnd();
      const method = r < 0.62 ? "cash" : r < 0.92 ? "upi" : "credit";
      const who = people[b % 2];
      await recordSale(db, { items: picked.map((l) => ({ productId: prod[l.p.name].id, quantity: l.qty })), paymentMethod: method, at: istAt(date, 9 + b, (b * 7) % 60), customerId: method === "credit" ? custIds.get(who)! : undefined });
      bills++;
      dayRev[d] += total;
      if (method === "cash") cashIn += total; else if (method === "upi") upiIn += total; else { credit += total; owed.set(who, (owed.get(who) ?? 0) + total); }
      for (const l of picked) { const t = tally.get(l.p.name)!; t.qty += l.qty; t.rev += l.qty * l.p.sell; t.byDay[d] += l.qty; cogs += l.qty * l.p.buy; }
    }
  }
  if (owed.has("Mrs Verma")) { await recordPayment(db, { customerId: custIds.get("Mrs Verma")!, amountPaise: 20000, method: "cash", at: istAt(addDays(first, 5), 18) }); owed.set("Mrs Verma", owed.get("Mrs Verma")! - 200); cashIn += 200; }
  const totalRev = dayRev.reduce((a, b) => a + b, 0), totalOwed = [...owed.values()].reduce((a, b) => a + b, 0);
  console.log(`\n${bills} bills over ${DAYS} days: sales ₹${totalRev} (cash ${cashIn}, UPI ${upiIn}, credit ${credit})\n`);
  console.table(CATALOG.map((p) => ({ product: p.name, nominalWeek: p.rate * 7, sold: tally.get(p.name)!.qty, byDay: tally.get(p.name)!.byDay.join(" "), left: stock.get(p.name) })));

  const now = new Date();
  // ---- 1. the books ----
  console.log("books");
  const daily = await getDailySales(DAYS + 1, now);
  ok(dayRev.every((v, i) => daily.find((x) => x.day === addDays(first, i))!.totalPaise === v * 100), "daily sales equal our tally on each of the 7 days");
  const inv = Object.fromEntries((await db.select().from(schema.products)).map((p) => [p.name, p]));
  ok(CATALOG.every((p) => inv[p.name].quantity === stock.get(p.name)), "every product's stock = opening − sold");
  const pos = await getCashPosition(now);
  ok(near(pos.availablePaise / 100, 25000 + cashIn + upiIn, 0.5), `cash + bank ₹${pos.availablePaise / 100} = opening ₹25000 + cash ${cashIn} + UPI ${upiIn}`);
  const pnl = (await getPeriodBooks(first, istDate(now), now)).pnl;
  ok(pnl.revenuePaise === totalRev * 100 && pnl.cogsPaise === cogs * 100, `profit & loss: sales ₹${totalRev}, cost of goods ₹${cogs}`);
  ok(pnl.netProfitPaise === (totalRev - cogs) * 100 && pnl.fixedAllocationPaise === 0, `net profit ₹${pnl.netProfitPaise / 100}: no rent or salary was paid, so none is charged`);
  ok((await getUdharSummary()).totalPaise === totalOwed * 100, `udhaar to collect ₹${totalOwed}`);

  // ---- 2. best sellers ----
  console.log("best sellers");
  const top = await getTopProducts(istDayStart(first), now, 5);
  const wantTop = [...tally.entries()].sort((a, b) => b[1].rev - a[1].rev).slice(0, 5);
  ok(top.map((t) => t.name).join() === wantTop.map((t) => t[0]).join(), `top 5 by revenue: ${top.map((t) => t.name).join(", ")}`);
  ok(top.every((t, i) => t.revenuePaise === wantTop[i][1].rev * 100 && t.quantity === wantTop[i][1].qty), "their units and revenue match");

  // ---- 3. the forecast ----
  console.log("forecast");
  const f = await getForecast(7, now);
  const fp = Object.fromEntries(f.demand.products.map((p) => [p.name, p]));
  ok(Object.keys(fp).length === CATALOG.length, `one forecast row per product (${Object.keys(fp).length})`);
  for (const p of CATALOG.filter((x) => x.rate > 0)) {
    const r = fp[p.name], t = tally.get(p.name)!, left = stock.get(p.name)!;
    const milk = p.name === "Amul Milk 500ml"; // sold out on day 3: what it sold is not what it would have sold
    ok(milk || near(r.week.expected, t.qty, t.qty * 0.4 + 2), `${p.name}: 7-day demand ${r.week.expected} (range ${r.week.low}–${r.week.high}) vs sold ${t.qty}`);
    ok(r.week.low <= r.week.expected && r.week.expected <= r.week.high, `${p.name}: range brackets the expectation`);
    const perDay = r.week.expected / 7;
    ok(left === 0 ? r.coverDays === 0 : r.coverDays !== null && near(r.coverDays, left / perDay, 0.25 * (left / perDay) + 0.3), `${p.name}: ${r.coverDays} days of cover ≈ ${left} ÷ ${perDay.toFixed(1)}/day`);
  }
  const milk = fp["Amul Milk 500ml"], milkSold = tally.get("Amul Milk 500ml")!;
  ok(milk.week.expected > milkSold.qty * 1.5, `milk sold out on day ${milkSold.byDay.findIndex((q, i) => i > 0 && q === 0)}: forecast ${milk.week.expected}/week is well above the ${milkSold.qty} actually sold`);
  ok(fp["Dettol 500ml"].week.expected < 3 && fp["Bournvita 500g"].week.expected < 3, `unsold items forecast ≈ 0 (Dettol ${fp["Dettol 500ml"].week.expected}, Bournvita ${fp["Bournvita 500g"].week.expected})`);

  console.log("shortfalls, reorder, dead stock");
  const out = f.demand.products.filter((p) => p.status === "out").map((p) => p.name);
  const emptyOrLow = CATALOG.filter((p) => stock.get(p.name)! < p.min && p.rate > 0).map((p) => p.name);
  ok(emptyOrLow.every((n) => ["out", "order"].includes(fp[n].status)), `items under their reorder level need action: ${emptyOrLow.map((n) => `${n} (${fp[n].status})`).join(", ")}`);
  ok(emptyOrLow.every((n) => fp[n].order.qty > 0 && fp[n].order.qty % fp[n].packSize === 0), "each has a reorder in whole packs");
  // An order covers the days until the delivery after the next one (the supplier's visit days decide how many).
  const until = (n: string) => Math.round((Date.parse(fp[n].followingDelivery!) - Date.parse(f.today)) / 86_400_000);
  ok(emptyOrLow.every((n) => fp[n].order.qty + fp[n].stock + fp[n].packSize >= (fp[n].week.expected / 7) * until(n) * 0.9), `reorder + stock covers the days until the following delivery (${emptyOrLow.map((n) => `${n}: ${fp[n].stock}+${fp[n].order.qty} vs ${(((fp[n].week.expected / 7) * until(n))).toFixed(0)} for ${until(n)} days`).join("; ")})`);
  const lowSql = new Set((await getLowStock()).map((x) => x.name));
  ok(emptyOrLow.every((n) => lowSql.has(n)), "the home screen's low-stock list shows the same items");
  ok(fp["Dettol 500ml"].excess !== null && fp["Dettol 500ml"].excess.lockedPaise === 12 * 90 * 100, `dead stock: Dettol has ₹${(fp["Dettol 500ml"].excess?.lockedPaise ?? 0) / 100} tied up (12 × ₹90)`);
  ok(fp["Dettol 500ml"].order.qty === 0 && fp["Tata Tea 250g"].order.qty === 0, "nothing is reordered for dead or slow stock");
  ok(fp["Bournvita 500g"].excess === null, `unsold item stocked 8 days ago is not called dead (status ${fp["Bournvita 500g"].status})`);
  ok(!out.includes("Dettol 500ml"), "dead stock is never 'running out'");

  console.log("cash, plan, briefing");
  ok(f.cash.days.length === 7 && f.cash.days.every((d) => d.lowClosingPaise <= d.closingPaise + 1), "cash band ordered pessimistic ≤ expected");
  ok(near(f.balances.cash + f.balances.bank, pos.availablePaise, 1), "forecast starts from today's cash");
  const plan = await getPlan(1_000_000, now);
  ok(plan.basket.costPaise <= 1_000_000, `plan spend ₹${plan.basket.costPaise / 100} within the ₹10,000 budget`);
  const bought = new Set(plan.basket.lines.map((l) => l.name));
  ok(emptyOrLow.filter((n) => fp[n].essential || fp[n].order.costPaise > 0).some((n) => bought.has(n)), `plan buys the short fast sellers (${[...bought].join(", ")})`);
  ok(!bought.has("Dettol 500ml") && !bought.has("Tata Tea 250g"), "plan skips dead and slow stock");
  const col = await getCollections(now);
  ok(col.totalOwedPaise === totalOwed * 100, `collections ₹${col.totalOwedPaise / 100} = udhaar tally`);
  const brief = await getBriefing(now);
  ok(Array.isArray(brief.actions) && brief.actions.length > 0, `briefing: ${brief.actions.length} actions for the owner`);


  console.log("what the screens and the assistant get (advice layer)");
  const adv = await import("../src/lib/engine/advice");
  const [b, fc, pl, co, cr] = await Promise.all([adv.getBriefing("en"), adv.getForecast(), adv.getPlan(10000), adv.getCollections(), adv.getCredit()]);
  ok(b.score.score >= 0 && b.score.score <= 100 && b.score.p_cashout >= 0 && b.score.p_cashout <= 1, `briefing: survival score ${b.score.score}/100, cash-out risk ${Math.round(b.score.p_cashout * 100)}%, safe to withdraw ₹${b.score.safe_withdrawal}`);
  ok(b.actions.length > 0 && b.actions.every((a) => ["high", "medium", "opportunity"].includes(a.priority) && a.title && a.detail), `briefing: ${b.actions.length} actions, each with a priority and a reason`);
  ok(b.receivables.total === Math.round(totalOwed) && b.receivables.top.every((t) => t.age >= 0 && t.usual > 0), `briefing: udhaar ₹${b.receivables.total}, overdue ₹${b.receivables.overdue}`);
  ok(fc.cash.p50.length === 30 && fc.cash.p10.every((v, i) => v <= fc.cash.p50[i] && fc.cash.p50[i] <= fc.cash.p90[i]), "forecast: 30-night cash band ordered p10 ≤ p50 ≤ p90");
  ok(fc.cash.p_short.every((v) => v >= 0 && v <= 1) && fc.stock.length === CATALOG.length, "forecast: shortfall chances in [0,1], one stock row per product");
  ok(fc.stock[0].days_left <= fc.stock[fc.stock.length - 1].days_left, `forecast: stock sorted by days left (first: ${fc.stock[0].name})`);
  ok(pl.spend <= 10000 + 1e-6 && pl.items.every((i) => i.qty % i.pack === 0), `plan: ₹${pl.spend} within the ₹10,000 budget, whole packs`);
  ok(pl.ideal.spend >= pl.spend - 1e-6 && pl.pay_now + pl.on_credit === pl.spend, "plan: ideal basket ≥ budgeted basket; pay-now + on-credit = spend");
  ok(co.total === Math.round(totalOwed) && co.customers.every((c) => c.expected <= c.amount), `collections: ₹${co.total} owed, ₹${co.overdue} overdue`);
  ok(cr.customers.length === 2 && cr.customers.every((c) => c.p_default >= 0 && c.p_default < 1 && c.limit >= 0), `credit: a limit for every customer (${cr.customers.map((c) => `${c.customer} ₹${c.limit}`).join(", ")})`);
  const shock = await adv.runWhatIf({ type: "supplier_demand", amount: 8000, day: 1, delay_days: 10 });
  ok(shock.after.p_cashout >= shock.before.p_cashout && shock.alternative !== null, `what-if supplier asks ₹8,000: cash-out risk ${Math.round(shock.before.p_cashout * 100)}% → ${Math.round(shock.after.p_cashout * 100)}%, ${shock.verdict}`);
  const draw = await adv.runWhatIf({ type: "withdraw", amount: 5000 });
  ok(draw.after.p_cashout >= draw.before.p_cashout, `what-if withdraw ₹5,000: ${draw.verdict}`);
  const scheme = await adv.runWhatIf({ type: "scheme", sup: 0, spend: 20000, disc: 0.1 });
  ok(["go", "no-go"].includes(scheme.verdict) && scheme.notes.length > 0, `what-if scheme ₹20,000 at 10% off: ${scheme.verdict}`);
  const clear = await adv.runWhatIf({ type: "clear", sku: "Dettol 500ml", discount: 0.2 });
  ok(clear.verdict === "go", "what-if clearing dead stock at 20% off: go");

  console.log("asking about one product, not the whole plan");
  const { answer } = await import("../src/lib/assistant/answer");
  const { loadCatalog } = await import("../src/lib/assistant/resolve");
  const { parseTextWithRules } = await import("../src/lib/assistant/intent");
  const cat = await loadCatalog();
  const about = (name: string) => answer({ ...parseTextWithRules("namaste", cat), intent: "purchase_plan", language: "english", products: [name] }, cat);
  const atta = await about("Aashirvaad Atta 5kg");
  ok(/Aashirvaad Atta 5kg/.test(atta.reply) && /Order \d+/.test(atta.reply) && !/With ₹/.test(atta.reply) && !!atta.options?.length, "a fast seller that is out: how much to order for that product only, with a one-tap 'received'");
  const tea = await about("Tata Tea 250g");
  ok(/No need to order yet/.test(tea.reply), "a slow seller with months of stock: no need to order");

  console.log("plain questions: money, profit, prices, stuck stock, bills, reminders");
  const q = (intent: string, extra: Record<string, unknown> = {}) => answer({ ...parseTextWithRules("namaste", cat), intent: intent as never, language: "english", ...extra } as never, cat, now);
  const rsText = (rupees: number) => `₹${Math.round(rupees).toLocaleString("en-IN")}`;
  const money = await q("cash_balance");
  ok(money.reply.includes(rsText(25000 + cashIn + upiIn)), `cash balance: ${rsText(25000 + cashIn + upiIn)} in all (opening + cash + UPI sales)`);
  ok(money.reply.includes(rsText(totalOwed)), "…and what customers owe");
  const day = addDays(first, 3);
  const dayGross = CATALOG.reduce((t, p) => t + tally.get(p.name)!.byDay[3] * (p.sell - p.buy), 0);
  const profit = await q("profit_summary", { period: "date", date: day });
  ok(profit.reply.includes(rsText(dayRev[3])) && profit.reply.includes(rsText(dayGross)), `profit for one day: sales ${rsText(dayRev[3])}, gross ${rsText(dayGross)}`);
  ok(/Net profit/.test(profit.reply) && profit.card?.rows.length === 5, "…with the expenses paid and the net on the card");
  const price = await q("price_lookup", { products: ["Sugar"] });
  ok(price.reply.includes("₹48") && price.reply.includes("₹42") && /13% margin/.test(price.reply), "price lookup: sugar sells ₹48, costs ₹42, 13% margin");
  const stuck = await q("dead_stock");
  ok(/Dettol/.test(stuck.reply) && stuck.reply.includes("₹1,080"), "dead stock: Dettol with the ₹1,080 tied up");
  const due = await q("bills_due");
  ok(/Shop rent|Helper/.test(due.reply) && /falls due in the next 14 days/.test(due.reply), "bills due: the monthly bills with dates");
  const owes = await q("check_balance", { customer: "Agarwal Traders" });
  ok(/You owe Agarwal Traders nothing/.test(owes.reply), "a supplier asked like a customer: what the shop owes them");
  const remind = await q("remind_customer", { customer: "Sharma ji" });
  ok(/wa\.me\/919812345670/.test(remind.card?.link?.href ?? "") && remind.reply.includes(rsText(owed.get("Sharma ji") ?? 0)), "reminder: the message with the right amount, ready to open on WhatsApp");

  console.log(failed ? `\n${failed} FAILED` : "\nAll passed");
  if (process.env.LOAD) console.log("Loaded into the real database. Start the app.");
  await closeDb();
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

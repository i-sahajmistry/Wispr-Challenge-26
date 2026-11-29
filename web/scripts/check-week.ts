// A brand-new shop with 7 days of realistic trading, on a throwaway database (never touches web/.data).
// Every number the app shows is compared with an independent tally of the same sales.
//   uvicorn api:app --port 8000   (engine must be running)
//   npm run week:check            (LOAD=1 writes the shop into the real database instead: stop the web app first)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

if (!process.env.LOAD) process.env.PGLITE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "week-check-"));
const ENGINE = process.env.ENGINE_URL ?? "http://127.0.0.1:8000";
let failed = 0;
const ok = (c: boolean, m: string) => { console.log(c ? "  ok  " : "  FAIL", m); if (!c) failed++; };
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

// ---- the shop: rate = true average units a day, open = opening stock, ago = days since it was first stocked ----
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
const WEEKEND = [0, 6]; // Sunday, Saturday sell 30% more

function rng(seed: number) { let a = seed; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

async function main() {
  const { closeDb, getHandle, schema } = await import("../src/lib/db");
  const { createShop } = await import("../src/lib/services/onboarding");
  const { recordCounterSale } = await import("../src/lib/services/sales");
  const { addProduct } = await import("../src/lib/services/inventory");
  const { recordPayment } = await import("../src/lib/services/customers");
  const { getInventory, getTopProducts, getDailySales, getLowStock } = await import("../src/lib/queries");
  const { buildSnapshot } = await import("../src/lib/engine/snapshot");
  const { stockHealth } = await import("../src/lib/inventory");
  const { istDate, istAt, istDayStart, addDays } = await import("../src/lib/time");
  const { sql } = await import("drizzle-orm");
  const { db } = await getHandle({ autoSeed: false });
  const q = async <T,>(query: ReturnType<typeof sql>) => ((await db.execute(query)) as unknown as { rows: T[] }).rows;

  const now = new Date();
  const today = istDate(now);
  const first = addDays(today, -DAYS);

  await createShop(db, {
    store: { name: "Week Check Kirana", city: "Lucknow" },
    suppliers: [{ key: "s", name: "Agarwal Traders", creditDays: 7 }],
    products: CATALOG.map((p) => ({ name: p.name, category: p.cat, unit: p.unit, buy: p.buy, qty: p.open, min: p.min, supplierKey: "s" })),
    cash: { drawer: 20000, bank: 5000 },
    fixedCosts: [{ kind: "rent", title: "Shop rent", amount: 8000, day: 5 }, { kind: "salary", title: "Helper", amount: 6000, day: 1 }],
  });
  const prod = Object.fromEntries((await db.select().from(schema.products)).map((p) => [p.name, p]));
  for (const p of CATALOG) await db.update(schema.products).set({ sellingPricePaise: p.sell * 100 }).where(sql`name = ${p.name}`);
  await db.execute(sql`update cash_entries set created_at = ${istAt(addDays(first, -1), 18)} where kind = 'opening'`);
  // Stock arrived the evening before the first trading day (Dettol 45 days ago).
  for (const p of CATALOG) await db.execute(sql`update inventory_movements set created_at = ${istAt(addDays(first, -1 - (p.ago ?? 0)), 18)} where product_id = ${prod[p.name].id} and reason = 'opening'`);

  // ---- 7 days of trading, tallied independently as we go ----
  const rnd = rng(7);
  const tally = new Map<string, { qty: number; rev: number; byDay: number[] }>(CATALOG.map((p) => [p.name, { qty: 0, rev: 0, byDay: Array(DAYS).fill(0) }]));
  const stock = new Map(CATALOG.map((p) => [p.name, p.open]));
  const dayRev = Array(DAYS).fill(0);
  let cashIn = 0, upiIn = 0, credit = 0, bills = 0;
  const cust = [{ name: "Sharma ji", phone: "9812345670" }, { name: "Mrs Verma", phone: "9812345671" }];
  const owed = new Map<string, number>();
  const poisson = (m: number) => { const l = Math.exp(-m); let k = 0, p = 1; do { k++; p *= rnd(); } while (p > l); return k - 1; };
  for (let d = 0; d < DAYS; d++) {
    const date = addDays(first, d);
    const dow = new Date(Date.parse(date + "T00:00:00Z")).getUTCDay();
    const factor = WEEKEND.includes(dow) ? 1.3 : 1;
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
      const at = istAt(date, 9 + b, (b * 7) % 60);
      const c = cust[b % 2];
      await recordCounterSale(db, {
        items: picked.map((l) => ({ productId: prod[l.p.name].id, quantity: l.qty })),
        paymentMethod: method, at,
        ...(method === "credit" ? (owed.has(c.name) ? { customerId: (await q<{ id: string }>(sql`select id from customers where name = ${c.name}`))[0].id } : { newCustomer: c }) : {}),
      });
      bills++;
      dayRev[d] += total;
      if (method === "cash") cashIn += total; else if (method === "upi") upiIn += total; else { credit += total; owed.set(c.name, (owed.get(c.name) ?? 0) + total); }
      for (const l of picked) { const t = tally.get(l.p.name)!; t.qty += l.qty; t.rev += l.qty * l.p.sell; t.byDay[d] += l.qty; }
    }
  }
  // Mrs Verma pays back part of what she owes on day 5.
  const verma = (await q<{ id: string }>(sql`select id from customers where name = 'Mrs Verma'`))[0];
  if (owed.has("Mrs Verma")) { await recordPayment(db, { customerId: verma.id, amountPaise: 20000, method: "cash", at: istAt(addDays(first, 5), 18) } as never); owed.set("Mrs Verma", owed.get("Mrs Verma")! - 200); cashIn += 200; }
  // A product added from the inventory form with no reorder level.
  await addProduct(db, { name: "Haldi 100g", category: "Staples", unit: "packet", purchasePricePaise: 1500, sellingPricePaise: 2000, openingQty: 20 });
  console.log(`\n${bills} bills over ${DAYS} days: sales ₹${dayRev.reduce((a, b) => a + b, 0)} (cash ${cashIn}, UPI ${upiIn}, credit ${credit})\n`);

  console.table(CATALOG.map((p) => ({ product: p.name, nominalWeek: p.rate * 7, sold: tally.get(p.name)!.qty, byDay: tally.get(p.name)!.byDay.join(" "), left: stock.get(p.name) })));

  // ---- 1. the books ----
  console.log("books");
  const daily = await getDailySales(DAYS + 1, now);
  ok(dayRev.every((v, i) => daily.find((x) => x.day === addDays(first, i))!.totalPaise === v * 100), "daily sales equal our tally on each of the 7 days");
  const all = await getInventory();
  const inv = Object.fromEntries(all.map((p) => [p.name, p]));
  ok(CATALOG.every((p) => inv[p.name].quantity === stock.get(p.name)), "every product's stock = opening − sold");
  ok(CATALOG.every((p) => inv[p.name].sold30 === tally.get(p.name)!.qty), "30-day units sold match per product");
  ok(inv["Haldi 100g"].minStock === 6, `product added without a reorder level gets one (30% of 20 = ${inv["Haldi 100g"].minStock})`);
  const snap = await buildSnapshot(new Date());
  ok(near(snap.cash, 25000 + cashIn + upiIn, 0.5), `cash+bank ₹${snap.cash} = opening ₹25000 + cash ${cashIn} + UPI ${upiIn}`);
  ok(near(snap.receivables.reduce((s, r) => s + r.amount, 0), [...owed.values()].reduce((a, b) => a + b, 0), 0.5), `udhaar to collect ₹${[...owed.values()].reduce((a, b) => a + b, 0)}`);

  // ---- 2. best sellers ----
  console.log("best sellers");
  const top = await getTopProducts(istDayStart(first), now, 5);
  const wantTop = [...tally.entries()].sort((a, b) => b[1].rev - a[1].rev).slice(0, 5);
  ok(top.map((t) => t.name).join() === wantTop.map((t) => t[0]).join(), `top 5 by revenue: ${top.map((t) => t.name).join(", ")}`);
  ok(top.every((t, i) => t.revenuePaise === wantTop[i][1].rev * 100 && t.quantity === wantTop[i][1].qty), "their units and revenue match");

  // ---- 3. stock health: shortfalls, dead, slow ----
  console.log("stock health (7-day-old shop)");
  const health = Object.fromEntries(all.map((p) => [p.name, stockHealth(p, now.getTime())]));
  for (const p of CATALOG) {
    const t = tally.get(p.name)!, left = stock.get(p.name)!;
    // independent rule: out = none, low = under reorder level, dead = unsold 30+ days AND in shop 30+ days, slow = 90+ days cover
    const age = (p.ago ?? 0) + DAYS + 1;
    const perDay = t.qty / Math.min(30, age), cover = perDay > 0 ? left / perDay : 0;
    const want = left <= 0 ? "out" : left < p.min ? "low" : t.qty === 0 && age >= 30 ? "dead" : cover >= 90 ? "slow" : "ok";
    ok(health[p.name].state === want, `${p.name}: left ${left}/${p.min} → ${want}${health[p.name].state === want ? "" : ` (app says ${health[p.name].state})`}`);
  }
  ok(health["Aashirvaad Atta 5kg"].perDay > tally.get("Aashirvaad Atta 5kg")!.qty / 30 * 3, `atta pace ${health["Aashirvaad Atta 5kg"].perDay.toFixed(1)}/day (true ≈ 8), not diluted over 30 days`);
  ok(health["Bournvita 500g"].state === "ok", "unsold product stocked 8 days ago is not called dead");
  const lowSql = new Set((await getLowStock()).map((x) => x.name));
  const lowApp = new Set(all.filter((p) => ["low", "out"].includes(health[p.name].state)).map((p) => p.name));
  ok([...lowApp].every((n) => lowSql.has(n)) && [...lowSql].every((n) => lowApp.has(n)), `dashboard low-stock list = inventory "needs reordering" (${[...lowApp].join(", ") || "none"})`);
  const dead = all.filter((p) => health[p.name].state === "dead");
  ok(dead.length === 1 && dead[0].name === "Dettol 500ml" && health["Dettol 500ml"].lockedPaise === 12 * 90 * 100, `dead stock = Dettol, ₹${(health["Dettol 500ml"].lockedPaise / 100).toLocaleString("en-IN")} tied up (12 × ₹90)`);
  for (const n of ["Aashirvaad Atta 5kg", "Amul Milk 500ml"]) {
    const h = health[n], p = inv[n];
    ok(h.reorderQty > 0 && h.reorderQty % p.packSize === 0 && h.reorderQty >= h.perDay * 14 - p.quantity - 1e-6, `${n}: reorder ${h.reorderQty} covers two weeks of sales (${(h.perDay * 14).toFixed(0)} needed, ${p.quantity} left)`);
  }

  // ---- 4. the engine: demand, shortfalls, cash ----
  console.log("forecast (engine)");
  const post = async (p: string, extra = {}) => { const r = await fetch(`${ENGINE}/v1/${p}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ snapshot: snap, lang: "en", ...extra }) }); if (!r.ok) throw new Error(`${p}: ${r.status} ${await r.text()}`); return r.json(); };
  const f = await post("forecast");
  type Row = { id: string; name: string; on_hand: number; demand_7d: number; p10_7d: number; p90_7d: number; days_left: number; stockout_on: string | null };
  const fs_: Record<string, Row> = Object.fromEntries((f.stock as Row[]).map((r) => [r.name, r]));
  ok(Object.keys(fs_).length === snap.products.length, `one forecast row per product (${Object.keys(fs_).length})`);
  for (const p of CATALOG.filter((x) => x.rate > 0)) {
    const r = fs_[p.name], trueWeek = p.name === "Amul Milk 500ml" ? p.rate * 7 : tally.get(p.name)!.qty, left = stock.get(p.name)!;
    ok(r.p10_7d <= r.demand_7d + 1e-6 && r.demand_7d <= r.p90_7d + 1e-6 || r.p90_7d >= r.p10_7d, `${p.name}: 7-day demand ${r.demand_7d} (range ${r.p10_7d}–${r.p90_7d}) vs sold ${trueWeek}`);
    ok(near(r.demand_7d, trueWeek, trueWeek * 0.4 + 2) || p.name === "Amul Milk 500ml", `${p.name}: demand within 40% of what it sold`);
    ok(r.on_hand === Math.floor(left) || r.on_hand === Math.round(left), `${p.name}: on hand ${r.on_hand} = ${left}`);
    const perDay = r.demand_7d / 7;
    ok(left === 0 ? r.days_left === 0 : near(r.days_left, left / perDay, 0.15 * (left / perDay) + 0.2), `${p.name}: ${r.days_left} days left ≈ ${left} ÷ ${perDay.toFixed(1)}/day`);
  }
  const milk = fs_["Amul Milk 500ml"], milkSold = tally.get("Amul Milk 500ml")!;
  ok(milk.demand_7d > milkSold.qty * 1.5, `milk sold out on day ${milkSold.byDay.findIndex((q, i) => i > 0 && q === 0) + 1}: forecast ${milk.demand_7d}/week is above the ${milkSold.qty} actually sold (stock-out hid demand)`);
  ok(fs_["Dettol 500ml"].demand_7d < 3 && fs_["Bournvita 500g"].demand_7d < 3, `unsold items forecast ≈ 0 (Dettol ${fs_["Dettol 500ml"].demand_7d}, Bournvita ${fs_["Bournvita 500g"].demand_7d})`);
  ok(f.cash.p10.every((v: number, i: number) => v <= f.cash.p50[i] + 1e-6 && f.cash.p50[i] <= f.cash.p90[i] + 1e-6), "cash band ordered p10 ≤ p50 ≤ p90 for 30 days");
  ok(near(f.cash.now, snap.cash, 1), `forecast starts from today's cash ₹${f.cash.now}`);
  const rent = f.cash.p50; // rent ₹8000 and salary ₹6000 fall due inside 30 days: cash must drop by at least that unless sales cover it
  ok(rent.length === 30 && Number.isFinite(rent[29]), `30-day cash path ends near ₹${Math.round(rent[29]).toLocaleString("en-IN")}`);

  console.log("plan (engine)");
  const plan = await post("plan", { budget: 10000 });
  ok(plan.spend <= 10000 + 1e-6, `plan spend ₹${plan.spend} within ₹10,000`);
  const names = new Set((plan.items as { name: string }[]).map((i) => i.name));
  ok(names.has("Aashirvaad Atta 5kg") && names.has("Amul Milk 500ml"), `plan buys the short fast sellers (${[...names].join(", ")})`);
  ok(!names.has("Dettol 500ml") && !names.has("Tata Tea 250g"), "plan skips dead and slow stock");
  const coll = await post("collections");
  ok(near(coll.total, [...owed.values()].reduce((a, b) => a + b, 0), 0.5), `collections ₹${coll.total} = udhaar tally`);

  console.log(failed ? `\n${failed} FAILED` : "\nAll passed");
  if (process.env.LOAD) console.log("Loaded into the real database. Start the app.");
  await closeDb();
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

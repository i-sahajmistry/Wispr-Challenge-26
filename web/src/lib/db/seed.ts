import { randomUUID } from "node:crypto";
import { count, sql } from "drizzle-orm";
import type { DB, Executor } from "./index";
import * as schema from "./schema";
import {
  CUSTOMERS,
  ESSENTIALS,
  FIXED_COSTS,
  LOW_AT_END,
  OPENING_CASH,
  OVERSTOCK,
  ONE_OFF_PAYMENTS,
  OWNER_WEEKLY_WITHDRAWAL,
  PACK_SIZE,
  PRICE_BEFORE,
  PRICE_CHANGES,
  PRODUCTS,
  SHELF_LIFE_DAYS,
  STORE,
  SUPPLIERS,
  festiveFactor,
  type Habit,
  type SeedProduct,
  type SupplierKey,
} from "./seed-data";
import { lineTotalPaise, roundQty } from "../money";
import { addDays, addMonths, istAt, istDate } from "../time";

/**
 * Three months of believable history for the demo shop, from 1 Sep 2026 up to now.
 * The shop is simulated day by day (opening stock, supplier restocks, bills, udhar,
 * repayments, expenses, supplier bills paid when due, the drawer and the bank), so stock,
 * balances and cash reconcile by construction; `db:check` verifies it. A fixed random seed makes the data the same on every reset (for a given day).
 */
export const SEED_START = "2026-09-01";
const RANDOM_SEED = 2026;

export async function seedIfEmpty(db: DB): Promise<boolean> {
  const [{ n }] = await db.select({ n: count() }).from(schema.stores);
  if (n > 0) return false;
  return (await seedDatabase(db, new Date(), { onlyIfEmpty: true })) !== null;
}

/** Deletes every row (the schema stays). Used by the demo reset and by onboarding a new shop. */
export async function wipeDatabase(db: Executor) {
  await db.execute(
    sql.raw(
      `TRUNCATE ${[
        "messages",
        "pending_actions",
        "cash_entries",
        "obligations",
        "supplier_payments",
        "reminders",
        "purchase_items",
        "purchases",
        "expenses",
        "customer_ledger",
        "inventory_movements",
        "sale_items",
        "sales",
        "customers",
        "products",
        "suppliers",
        "stores",
      ].join(", ")} CASCADE`,
    ),
  );
}

export async function resetDatabase(db: DB, now = new Date()) {
  await wipeDatabase(db);
  return seedDatabase(db, now);
}

type SeedSummary = { sales: number; saleItems: number; purchases: number; expenses: number; from: string; to: string };

/** Fills the database with the demo shop. With onlyIfEmpty, returns null if another process already did. */
export async function seedDatabase(db: DB, now?: Date): Promise<SeedSummary>;
export async function seedDatabase(db: DB, now: Date, options: { onlyIfEmpty: true }): Promise<SeedSummary | null>;
export async function seedDatabase(db: DB, now = new Date(), options: { onlyIfEmpty?: boolean } = {}): Promise<SeedSummary | null> {
  const data = generate(now);
  const seeded = await db.transaction(async (tx) => {
    if (options.onlyIfEmpty) {
      // Several fresh server instances can start at once: only the first one seeds.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(727001)`);
      const [{ n }] = await tx.select({ n: count() }).from(schema.stores);
      if (n > 0) return false;
    }
    await tx.insert(schema.stores).values(data.store);
    await insertChunks(tx, schema.suppliers, data.suppliers);
    await insertChunks(tx, schema.products, data.products);
    await insertChunks(tx, schema.customers, data.customers);
    await insertChunks(tx, schema.purchases, data.purchases);
    await insertChunks(tx, schema.purchaseItems, data.purchaseItems);
    await insertChunks(tx, schema.supplierPayments, data.supplierPayments);
    await insertChunks(tx, schema.sales, data.sales);
    await insertChunks(tx, schema.saleItems, data.saleItems);
    await insertChunks(tx, schema.inventoryMovements, data.movements);
    await insertChunks(tx, schema.customerLedger, data.ledger);
    await insertChunks(tx, schema.expenses, data.expenses);
    await insertChunks(tx, schema.reminders, data.reminders);
    await insertChunks(tx, schema.obligations, data.obligations);
    await insertChunks(tx, schema.cashEntries, data.cashEntries);
    return true;
  });
  if (!seeded) return null;
  return {
    sales: data.sales.length,
    saleItems: data.saleItems.length,
    purchases: data.purchases.length,
    expenses: data.expenses.length,
    from: SEED_START,
    to: istDate(now),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function insertChunks(tx: any, table: any, rows: any[], size = 500) {
  for (let i = 0; i < rows.length; i += size) await tx.insert(table).values(rows.slice(i, i + size));
}

// ---------------------------------------------------------------------------------------------
// Simulation

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Row<T extends keyof typeof schema> = (typeof schema)[T] extends { $inferInsert: infer I } ? I : never;

export function generate(now: Date) {
  const rng = mulberry32(RANDOM_SEED);
  const between = (lo: number, hi: number) => lo + rng() * (hi - lo);
  const chance = (p: number) => rng() < p;
  const pick = <T>(xs: T[]) => xs[Math.floor(rng() * xs.length)];
  const weighted = <T>(xs: T[], weight: (x: T) => number) => {
    const total = xs.reduce((s, x) => s + weight(x), 0);
    let r = rng() * total;
    for (const x of xs) if ((r -= weight(x)) <= 0) return x;
    return xs[xs.length - 1];
  };
  const paise = (rupees: number) => Math.round(rupees * 100);
  const round10 = (rupees: number) => Math.max(10, Math.round(rupees / 10) * 10);

  const today = istDate(now);
  const lowFrom = addDays(today, -12);

  // Master data
  const store: Row<"stores"> = { id: randomUUID(), ...STORE, createdAt: istAt(SEED_START, 6) };
  const supplierIds = {} as Record<SupplierKey, string>;
  const suppliers: Row<"suppliers">[] = (Object.keys(SUPPLIERS) as SupplierKey[]).map((key) => {
    supplierIds[key] = randomUUID();
    const s = SUPPLIERS[key];
    return { id: supplierIds[key], name: s.name, phone: s.phone, address: s.address, creditDays: s.creditDays, visitDays: s.visitDays, createdAt: istAt(SEED_START, 6) };
  });

  type P = SeedProduct & { id: string };
  const prods: P[] = PRODUCTS.map((p) => ({ ...p, id: randomUUID() }));
  const priceAt = (p: P, day: string) => {
    const change = PRICE_CHANGES.find(([name]) => name === p.name);
    if (change && day < change[1]) return { buy: paise(PRICE_BEFORE[p.name].buy), sell: paise(PRICE_BEFORE[p.name].sell) };
    return { buy: paise(p.buy), sell: paise(p.sell) };
  };

  // Expected daily demand per product, used for opening stock and restock targets.
  const BILLS_PER_DAY = 76;
  const ITEMS_PER_BILL = 2.3;
  const sumPop = prods.reduce((s, p) => s + p.pop, 0);
  const daily = (p: P) => (BILLS_PER_DAY * ITEMS_PER_BILL * p.pop * (p.qty.reduce((a, b) => a + b, 0) / p.qty.length)) / sumPop;
  const wholeUnits = (p: P, q: number) => (p.unit === "kg" ? Math.ceil(q) : Math.ceil(q));
  // Milk and bread keep two to four days: topped up every morning to about a day and a half.
  const perishable = (p: P) => (SHELF_LIFE_DAYS[p.name] ?? 99) <= 4;
  const target = (p: P, day: string) => {
    const boost = p.festive && day >= "2026-10-24" && day <= "2026-11-08" ? 1.7 : 1;
    if (perishable(p)) return Math.max(1, wholeUnits(p, daily(p) * (p.cover ?? 1.5) * boost));
    return Math.max(p.min * 3, wholeUnits(p, daily(p) * (p.cover ?? 7) * boost));
  };
  const lowFloor = (p: P) => roundQty(Math.max(1, Math.floor(p.min * 0.35)));

  const custs = CUSTOMERS.map((c) => ({ ...c, id: randomUUID() }));
  const customers: Row<"customers">[] = custs.map((c) => ({
    id: c.id,
    name: c.name,
    phone: c.phone,
    aliases: c.aliases ?? [],
    createdAt: istAt(SEED_START, 7),
  }));

  const stock = new Map<string, number>();
  const balance = new Map<string, number>(custs.map((c) => [c.id, 0]));
  const sales: Row<"sales">[] = [];
  const saleItems: Row<"saleItems">[] = [];
  const movements: Row<"inventoryMovements">[] = [];
  const ledger: Row<"customerLedger">[] = [];
  const purchases: Row<"purchases">[] = [];
  const purchaseItems: Row<"purchaseItems">[] = [];
  const expenses: Row<"expenses">[] = [];
  const supplierPayments: Row<"supplierPayments">[] = [];
  const cashEntries: Row<"cashEntries">[] = [];
  const isPast = (at: Date) => at.getTime() <= now.getTime();

  // Money: the cash drawer and the bank (UPI lands there). Every flow below moves one of them.
  const money = { cash: paise(OPENING_CASH.drawer), bank: paise(OPENING_CASH.bank) };
  const acct = (method: "cash" | "upi") => (method === "upi" ? "bank" : "cash");
  cashEntries.push(
    { account: "cash", kind: "opening", amountPaise: money.cash, note: "Galle mein shuru ka paisa", source: "seed", createdAt: istAt(SEED_START, 6) },
    { account: "bank", kind: "opening", amountPaise: money.bank, note: "Bank mein shuru ka balance", source: "seed", createdAt: istAt(SEED_START, 6) },
  );
  /** Move money between drawer and bank (a deposit, or cash taken out of the bank). */
  const transfer = (from: "cash" | "bank", amount: number, at: Date, note: string) => {
    const to = from === "cash" ? "bank" : "cash";
    money[from] -= amount;
    money[to] += amount;
    cashEntries.push({ account: from, kind: "deposit", amountPaise: -amount, note, source: "seed", createdAt: at }, { account: to, kind: "deposit", amountPaise: amount, note, source: "seed", createdAt: at });
  };
  /** Pay from the bank if it can, else the drawer, topping one up from the other when short. */
  const payFrom = (preferred: "cash" | "bank", amount: number, at: Date): "cash" | "upi" => {
    const other = preferred === "cash" ? "bank" : "cash";
    if (money[preferred] < amount && money[other] >= amount - money[preferred]) transfer(other, amount - money[preferred], at, other === "cash" ? "Galle se bank mein jama" : "Bank se cash nikala");
    money[preferred] -= amount;
    return preferred === "bank" ? "upi" : "cash";
  };
  const dailyMoney: { day: string; cash: number; bank: number }[] = [];
  // Supplier bills waiting to be paid on their due date.
  const payables: { purchaseId: string; supplierId: string; owed: number; dueOn: string }[] = [];

  // Opening stock on day one.
  for (const p of prods) {
    const q = target(p, SEED_START);
    stock.set(p.id, q);
    movements.push({ productId: p.id, changeQty: q, reason: "opening", note: "Opening stock", createdAt: istAt(SEED_START, 6) });
  }

  // The scheme delivery: the supplier's last visit at least a week before today.
  let overstockDay = addDays(today, -OVERSTOCK.atLeastDaysAgo);
  while (!SUPPLIERS[OVERSTOCK.supplier].visitDays.includes(new Date(`${overstockDay}T00:00:00Z`).getUTCDay())) overstockDay = addDays(overstockDay, -1);

  const restock = (day: string, key: SupplierKey, at: Date) => {
    const items: { p: P; q: number; cost: number }[] = [];
    for (const p of prods) {
      if (p.supplier !== key) continue;
      if (LOW_AT_END.includes(p.name) && day >= lowFrom) continue; // let them run low
      if (p.name.startsWith("Diya") && (day < "2026-10-20" || day > "2026-11-06")) continue; // seasonal
      const have = stock.get(p.id)!;
      const tgt = target(p, day);
      const reorderAt = perishable(p) ? tgt : Math.max(p.min * 1.8, tgt * 0.55);
      if (have >= reorderAt) continue;
      const q = wholeUnits(p, tgt - have);
      if (q > 0) items.push({ p, q, cost: priceAt(p, day).buy });
    }
    if (key === OVERSTOCK.supplier && day === overstockDay) {
      const p = prods.find((x) => x.name === OVERSTOCK.product)!;
      const line = items.find((i) => i.p === p);
      if (line) line.q += OVERSTOCK.qty;
      else items.push({ p, q: OVERSTOCK.qty, cost: priceAt(p, day).buy });
    }
    if (items.length === 0 || !isPast(at)) return;
    const purchaseId = randomUUID();
    const total = items.reduce((s, i) => s + lineTotalPaise(i.q, i.cost), 0);
    const credit = SUPPLIERS[key].creditDays;
    if (credit === 0) {
      // Dairy is paid in cash at the door.
      const method = payFrom("cash", total, at);
      purchases.push({ id: purchaseId, supplierId: supplierIds[key], totalPaise: total, paidPaise: total, method, createdAt: at });
    } else {
      const dueOn = addDays(day, credit);
      purchases.push({ id: purchaseId, supplierId: supplierIds[key], totalPaise: total, paidPaise: 0, method: "upi", dueOn, createdAt: at });
      payables.push({ purchaseId, supplierId: supplierIds[key], owed: total, dueOn });
    }
    for (const i of items) {
      purchaseItems.push({ purchaseId, productId: i.p.id, quantity: i.q, unitCostPaise: i.cost, totalPaise: lineTotalPaise(i.q, i.cost) });
      movements.push({ productId: i.p.id, changeQty: i.q, reason: "purchase", referenceId: purchaseId, createdAt: at });
      stock.set(i.p.id, roundQty(stock.get(i.p.id)! + i.q));
    }
  };

  const WEEKDAY = [1.25, 0.9, 0.92, 0.95, 0.97, 1.05, 1.15]; // Sun..Sat
  const HOURS: [number, number][] = [
    [7, 4], [8, 8], [9, 8], [10, 6], [11, 5], [12, 4], [13, 3], [14, 3], [15, 3], [16, 4], [17, 6], [18, 9], [19, 10], [20, 9], [21, 5],
  ];
  const ITEM_COUNTS: [number, number][] = [[1, 34], [2, 28], [3, 18], [4, 11], [5, 6], [6, 3]];

  for (let day = SEED_START; day <= today; day = addDays(day, 1)) {
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    const dayOfMonth = Number(day.slice(8));
    const fest = festiveFactor(day);

    // Supplier bills due today are paid from the bank in the morning.
    const payAt = istAt(day, 10, 30);
    if (isPast(payAt)) {
      for (const bill of payables) {
        if (bill.owed <= 0 || bill.dueOn > day) continue;
        const method = payFrom("bank", bill.owed, payAt);
        supplierPayments.push({ supplierId: bill.supplierId, purchaseId: bill.purchaseId, amountPaise: bill.owed, method, note: "Bill payment", source: "seed", createdAt: payAt });
        bill.owed = 0;
      }
    }

    // Supplier visits: dairy every morning, others on their days, on their credit terms.
    for (const key of Object.keys(SUPPLIERS) as SupplierKey[]) {
      if (!SUPPLIERS[key].visitDays.includes(weekday)) continue;
      restock(day, key, istAt(day, key === "amul" ? 6 : 9, key === "amul" ? 30 : Math.floor(between(0, 50))));
      if (key === "sharma" && chance(0.5)) {
        const at = istAt(day, 9, 55);
        if (isPast(at)) {
          const amount = paise(round10(between(150, 350)));
          expenses.push({ category: "transport", amountPaise: amount, description: "Tempo bhada (mandi se maal)", method: payFrom("cash", amount, at), source: "seed", createdAt: at });
        }
      }
    }

    // Repayments first (from balances up to yesterday), so running balances never dip below zero.
    for (const c of custs) {
      const owed = balance.get(c.id)!;
      if (owed < 5000 || c.habit === "cash") continue; // below ₹50 nobody bothers
      const p = c.habit === "credit_regular" ? 0.16 : c.habit === "credit_slow" ? 0.06 : day < "2026-10-15" ? 0.05 : 0;
      if (!chance(p)) continue;
      const share = c.habit === "credit_regular" ? (chance(0.5) ? 1 : between(0.5, 0.8)) : between(0.3, 0.6);
      let amount = Math.min(owed, paise(Math.floor(((owed / 100) * share) / 10) * 10));
      if (owed - amount < 5000) amount = owed; // nobody leaves ₹7 of udhar behind
      if (amount <= 0) continue;
      const at = istAt(day, Math.floor(between(9, 21)), Math.floor(between(0, 60)));
      if (!isPast(at)) continue;
      const method = chance(0.6) ? "cash" : "upi";
      ledger.push({ customerId: c.id, type: "repayment", amountPaise: -amount, method, description: method === "upi" ? "Payment received (UPI)" : "Payment received (cash)", createdAt: at });
      money[acct(method)] += amount;
      balance.set(c.id, owed - amount);
    }

    // Bills
    const monthStart = dayOfMonth <= 7 ? 1.1 : dayOfMonth >= 25 ? 0.93 : 1;
    const nBills = Math.round(BILLS_PER_DAY * WEEKDAY[weekday] * fest * monthStart * between(0.85, 1.15));
    const times = Array.from({ length: nBills }, () => {
      const [hour] = weighted(HOURS, ([, w]) => w);
      return istAt(day, hour, Math.floor(between(0, 60)));
    }).sort((a, b) => a.getTime() - b.getTime());

    for (const at of times) {
      if (!isPast(at)) break;
      const customer = chance(0.38) ? weighted(custs, (c) => c.visits) : null;
      let nItems = weighted(ITEM_COUNTS, ([, w]) => w)[0];
      if (fest > 1 && chance(0.3)) nItems += 1;
      const chosen = new Set<P>();
      for (let tries = 0; chosen.size < nItems && tries < nItems * 4; tries++) {
        chosen.add(weighted(prods, (p) => p.pop * (p.festive && fest > 1 ? 1.8 : 1) * (p.name.startsWith("Diya") && fest === 1 ? 0 : 1)));
      }
      const lines: { p: P; q: number; price: number; cost: number }[] = [];
      for (const p of chosen) {
        const q = pick(p.qty);
        const floor = LOW_AT_END.includes(p.name) && day >= lowFrom ? lowFloor(p) : 0;
        if (stock.get(p.id)! - q < floor) continue; // out of stock: the customer goes without
        const price = priceAt(p, day);
        lines.push({ p, q, price: price.sell, cost: price.buy });
        stock.set(p.id, roundQty(stock.get(p.id)! - q));
      }
      if (lines.length === 0) continue;

      const total = lines.reduce((s, l) => s + lineTotalPaise(l.q, l.price), 0);
      const owed = customer ? balance.get(customer.id)! : 0;
      const creditP: Record<Habit, number> = { cash: 0, credit_regular: 0.3, credit_slow: 0.35, credit_overdue: day < "2026-11-10" ? 0.4 : 0 };
      const canCredit = customer && owed < paise(customer.habit === "credit_overdue" ? 2200 : 1200);
      let method: "cash" | "upi" | "credit" | "mixed";
      if (customer && canCredit && chance(creditP[customer.habit])) method = chance(0.1) && total > 10000 ? "mixed" : "credit";
      else method = chance(day < "2026-10-15" ? 0.4 : 0.46) ? "upi" : "cash";
      const paid = method === "credit" ? 0 : method === "mixed" ? paise(round10(total / 200)) : total;

      const saleId = randomUUID();
      sales.push({ id: saleId, customerId: customer?.id ?? null, totalPaise: total, paidPaise: paid, paymentMethod: method, source: "seed", createdAt: at });
      if (paid > 0) money[method === "upi" ? "bank" : "cash"] += paid;
      for (const l of lines) {
        saleItems.push({ saleId, productId: l.p.id, quantity: l.q, unitPricePaise: l.price, totalPaise: lineTotalPaise(l.q, l.price), costPricePaise: l.cost });
        movements.push({ productId: l.p.id, changeQty: -l.q, reason: "sale", referenceId: saleId, createdAt: at });
      }
      if (total - paid > 0 && customer) {
        ledger.push({ customerId: customer.id, type: "credit_sale", amountPaise: total - paid, referenceId: saleId, description: `Bill of ${lines.length} item${lines.length === 1 ? "" : "s"} on credit`, createdAt: at });
        balance.set(customer.id, owed + total - paid);
      }
    }

    // Occasional lump-sum udhar with no item list ("500 ka samaan udhaar"), as in the PRD.
    for (const c of custs) {
      if (c.habit === "cash" || !chance(0.02)) continue;
      if (c.habit === "credit_overdue" && day >= "2026-11-10") continue;
      if (balance.get(c.id)! > paise(1200)) continue;
      const amount = paise(round10(between(100, 400)));
      const at = istAt(day, Math.floor(between(17, 21)), Math.floor(between(0, 60)));
      if (!isPast(at)) continue;
      const saleId = randomUUID();
      sales.push({ id: saleId, customerId: c.id, totalPaise: amount, paidPaise: 0, paymentMethod: "credit", hasItems: false, note: "Goods on credit", source: "seed", createdAt: at });
      ledger.push({ customerId: c.id, type: "credit_sale", amountPaise: amount, referenceId: saleId, description: "Goods on credit", createdAt: at });
      balance.set(c.id, balance.get(c.id)! + amount);
    }

    // Expenses
    // Expenses: fixed costs go from the bank, small ones from the drawer.
    const spend = (category: Row<"expenses">["category"], rupees: number, description: string, hour: number) => {
      const at = istAt(day, hour, Math.floor(between(0, 60)));
      if (!isPast(at)) return;
      const fixed = category === "rent" || category === "salary" || category === "electricity";
      const method = payFrom(fixed ? "bank" : "cash", paise(rupees), at);
      expenses.push({ category, amountPaise: paise(rupees), description, method, source: "seed", createdAt: at });
    };
    for (const f of FIXED_COSTS) {
      if (dayOfMonth !== f.day) continue;
      const amount = f.kind === "electricity" ? round10(day.slice(5, 7) === "10" ? between(2900, 3300) : between(2300, 2800)) : f.amount;
      spend(f.kind, amount, f.title, f.kind === "electricity" ? 12 : f.kind === "rent" ? 10 : 11);
    }
    if (chance(0.3)) spend("delivery", round10(between(80, 250)), "Home delivery (rickshaw)", Math.floor(between(11, 20)));
    if (dayOfMonth % 10 === 3) spend("packaging", round10(between(300, 600)), "Polythene aur kagaz ke lifafe", 10);
    if (chance(0.03)) spend("maintenance", round10(between(300, 1200)), pick(["Fridge repair", "Tube light badli", "Weighing scale service"]), 15);
    if (day === "2026-11-03") spend("other", 1500, "Diwali decoration aur lights", 16);

    // Closing: extra cash goes to the bank, and on Sunday night the owner takes the week's
    // household money.
    const closeAt = istAt(day, 21, 45);
    if (isPast(closeAt)) {
      if (weekday === 0) {
        const amount = paise(OWNER_WEEKLY_WITHDRAWAL);
        const from = money.cash >= amount + paise(3000) ? "cash" : "bank";
        money[from] -= amount;
        cashEntries.push({ account: from, kind: "owner_withdrawal", amountPaise: -amount, note: "Ghar kharch", source: "seed", createdAt: closeAt });
      }
      if (money.cash > paise(25000)) transfer("cash", money.cash - paise(10000), istAt(day, 21, 50), "Galle se bank mein jama");
      dailyMoney.push({ day, cash: money.cash, bank: money.bank });
    }
    for (const out of ONE_OFF_PAYMENTS) {
      if (out.day !== day) continue;
      const at = istAt(day, 13);
      if (!isPast(at)) continue;
      payFrom("bank", paise(out.amount), at);
      cashEntries.push({ account: "bank", kind: "other", amountPaise: -paise(out.amount), note: out.note, source: "seed", createdAt: at });
    }
  }

  const products: Row<"products">[] = prods.map((p) => ({
    id: p.id,
    name: p.name,
    aliases: p.aliases,
    category: p.category,
    unit: p.unit,
    purchasePricePaise: paise(p.buy),
    sellingPricePaise: paise(p.sell),
    quantity: roundQty(stock.get(p.id)!),
    minStock: p.min,
    supplierId: supplierIds[p.supplier],
    packSize: PACK_SIZE[p.name] ?? 1,
    shelfLifeDays: SHELF_LIFE_DAYS[p.name] ?? null,
    essential: ESSENTIALS.includes(p.name),
    createdAt: istAt(SEED_START, 6),
    updatedAt: now,
  }));

  const owedBy = (name: string) => Math.round((balance.get(custs.find((c) => c.name === name)!.id) ?? 0) / 100);
  const reminders: Row<"reminders">[] = [
    { title: "Agarwal Wholesale ko payment karna hai", type: "supplier_payment", dueAt: istAt(addDays(today, 1), 18), status: "open" },
    { title: "Mohan Singh se udhaar wapas lena", description: `Baaki: ₹${owedBy("Mohan Singh")}`, type: "customer_payment", dueAt: istAt(today, 19), status: "open" },
    { title: "Cheeni aur sarson ka tel mangwana", type: "stock", dueAt: istAt(addDays(today, 1), 10), status: "open" },
    { title: "Deepak Yadav ko udhaar yaad dilana", description: `Baaki: ₹${owedBy("Deepak Yadav")}`, type: "customer_payment", dueAt: istAt(addDays(today, 2), 18), status: "open" },
    { title: "Bijli ka bill bharna", type: "general", dueAt: istAt("2026-11-06", 12), status: "done" },
    { title: "Diwali ka stock order dena", type: "stock", dueAt: istAt("2026-10-24", 10), status: "done" },
  ];

  // Fixed costs fall due next on their day of the month after today.
  const nextOn = (dom: number) => {
    let d = `${today.slice(0, 8)}${String(dom).padStart(2, "0")}`;
    if (d <= today) d = addMonths(d, 1);
    return d;
  };
  const obligations: Row<"obligations">[] = FIXED_COSTS.map((f) => ({
    kind: f.kind,
    title: f.title,
    amountPaise: paise(f.amount),
    nextDueOn: nextOn(f.day),
    recurrence: "monthly",
    createdAt: istAt(SEED_START, 6),
  }));

  return { store, suppliers, products, customers, purchases, purchaseItems, supplierPayments, sales, saleItems, movements, ledger, expenses, reminders, obligations, cashEntries, money, dailyMoney };
}

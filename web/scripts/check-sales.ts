// Cash vs credit at the counter, against a throwaway database (never touches web/.data):
//   npm run sales:check
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.PGLITE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "sales-check-"));
let failed = 0;
const ok = (c: boolean, m: string) => { console.log(c ? "  ok  " : "  FAIL", m); if (!c) failed++; };

async function main() {
  const { closeDb, getHandle, schema } = await import("../src/lib/db");
  const { createShop } = await import("../src/lib/services/onboarding");
  const { recordCounterSale } = await import("../src/lib/services/sales");
  const { sql } = await import("drizzle-orm");
  const { db } = await getHandle({ autoSeed: false });
  const q = async <T,>(query: ReturnType<typeof sql>) => ((await db.execute(query)) as unknown as { rows: T[] }).rows;
  const expectFail = async (p: Promise<unknown>) => p.then(() => null, (e: Error) => e.message);

  await createShop(db, {
    store: { name: "Test Store", city: "Kanpur" },
    suppliers: [], products: [
      { name: "Rice", category: "Staples", unit: "kg", buy: 40, sell: 50, qty: 100, min: 10 },
      { name: "Soap", category: "Household", unit: "piece", buy: 20, sell: 30, qty: 50, min: 5 },
      { name: "Salt", category: "Staples", unit: "kg", buy: 10, sell: 0, qty: 20, min: 2 },
    ],
    cash: { drawer: 1000, bank: 0 }, fixedCosts: [],
  });
  // Onboarding leaves every selling price unset; price Rice and Soap the way a first sale would.
  await db.update(schema.products).set({ sellingPricePaise: 5000 }).where(sql`name = 'Rice'`);
  await db.update(schema.products).set({ sellingPricePaise: 3000 }).where(sql`name = 'Soap'`);
  const priceOf = async (n: string) => Number((await q<{ p: string }>(sql`select selling_price_paise p from products where name=${n}`))[0].p);
  const [salt] = await db.select().from(schema.products).where(sql`name = 'Salt'`);
  console.log("unpriced product");
  ok((await priceOf("Salt")) === 0, "onboarding creates Salt with no selling price");
  const noPrice = await expectFail(recordCounterSale(db, { items: [{ productId: salt.id, quantity: 1 }], paymentMethod: "cash" }));
  ok(!!noPrice && /selling price of Salt/.test(noPrice), "sale without a price is refused");
  ok(!!(await expectFail(recordCounterSale(db, { items: [{ productId: salt.id, quantity: 1, unitPricePaise: 0 }], paymentMethod: "cash" }))), "price 0 is refused");
  ok(Number((await q<{ q: string }>(sql`select quantity q from products where name='Salt'`))[0].q) === 20, "refused sale moved no stock");
  const salt1 = await recordCounterSale(db, { items: [{ productId: salt.id, quantity: 2, unitPricePaise: 1800 }], paymentMethod: "cash" });
  ok(salt1.totalPaise === 3600 && (await priceOf("Salt")) === 1800, "first sale bills at the typed price and saves it");
  const salt2 = await recordCounterSale(db, { items: [{ productId: salt.id, quantity: 1 }], paymentMethod: "cash" });
  ok(salt2.totalPaise === 1800, "next sale needs no price");
  await recordCounterSale(db, { items: [{ productId: salt.id, quantity: 1, unitPricePaise: 2500 }], paymentMethod: "cash" });
  ok((await priceOf("Salt")) === 1800, "explicit price on a priced product is a one-off and does not change it");
  const [rice] = await db.select().from(schema.products).where(sql`name = 'Rice'`);
  const drawer = async () => Number((await q<{ t: string }>(sql`select coalesce(sum(amount_paise),0) t from cash_entries where account='cash'`))[0].t)
    + Number((await q<{ t: string }>(sql`select coalesce(sum(paid_paise),0) t from sales where payment_method='cash'`))[0].t);

  console.log("cash sale");
  const before = await drawer();
  const cash = await recordCounterSale(db, { items: [{ productId: rice.id, quantity: 2 }], paymentMethod: "cash" });
  ok(cash.totalPaise === 10000 && cash.outstandingPaise === 0, "2 kg rice = ₹100, nothing owed");
  ok((await drawer()) - before === 10000, "cash drawer +₹100");
  ok(Number((await q<{ n: string }>(sql`select count(*) n from customer_ledger`))[0].n) === 0, "no ledger entry, no customer needed");
  ok(Number((await q<{ quantity: string }>(sql`select quantity from products where name='Rice'`))[0].quantity) === 98, "stock 100 → 98");

  console.log("credit sale: needs name AND mobile");
  const items = [{ productId: rice.id, quantity: 4 }];
  ok(/customer/i.test((await expectFail(recordCounterSale(db, { items, paymentMethod: "credit" }))) ?? ""), "no customer → refused");
  ok(/name/i.test((await expectFail(recordCounterSale(db, { items, paymentMethod: "credit", newCustomer: { name: " ", phone: "98390 12345" } }))) ?? ""), "blank name → refused");
  ok(/mobile/i.test((await expectFail(recordCounterSale(db, { items, paymentMethod: "credit", newCustomer: { name: "Ramesh", phone: "12345" } }))) ?? ""), "bad mobile → refused");
  ok(Number((await q<{ n: string }>(sql`select count(*) n from customers`))[0].n) === 0, "refused sales leave no half-made customer");
  ok(Number((await q<{ quantity: string }>(sql`select quantity from products where name='Rice'`))[0].quantity) === 98, "refused sales leave stock alone");

  const cashBefore = await drawer();
  const credit = await recordCounterSale(db, { items, paymentMethod: "credit", newCustomer: { name: "Ramesh Kumar", phone: "098390-12345" } });
  ok(credit.totalPaise === 20000 && credit.outstandingPaise === 20000, "4 kg on credit = ₹200 owed");
  ok((await drawer()) === cashBefore, "cash drawer unchanged by a credit sale");
  const [c] = await db.select().from(schema.customers);
  ok(c.name === "Ramesh Kumar" && c.phone === "+91 98390 12345", `customer saved with name and mobile (${c.name}, ${c.phone})`);
  const [bal] = await q<{ b: string }>(sql`select sum(amount_paise) b from customer_ledger where customer_id = ${c.id}`);
  ok(Number(bal.b) === 20000, "ledger balance = ₹200");
  const [sale] = await q<{ customer_id: string; payment_method: string }>(sql`select customer_id, payment_method from sales order by created_at desc limit 1`);
  ok(sale.customer_id === c.id && sale.payment_method === "credit", "the sale points at that customer");

  console.log("credit to an existing customer");
  const again = await recordCounterSale(db, { items: [{ productId: rice.id, quantity: 1 }], paymentMethod: "credit", customerId: c.id });
  ok(again.outstandingPaise === 5000, "existing customer with a mobile on file: no re-entry needed");
  await db.insert(schema.customers).values({ name: "No Phone" });
  const [np] = await db.select().from(schema.customers).where(sql`name = 'No Phone'`);
  ok(/mobile/i.test((await expectFail(recordCounterSale(db, { items, paymentMethod: "credit", customerId: np.id }))) ?? ""), "existing customer without a mobile → asked for it");
  await recordCounterSale(db, { items: [{ productId: rice.id, quantity: 1 }], paymentMethod: "credit", customerId: np.id, customerPhone: "9876543210" });
  const [np2] = await db.select().from(schema.customers).where(sql`name = 'No Phone'`);
  ok(np2.phone === "+91 98765 43210", "…and the mobile is saved on the customer");

  console.log("part credit");
  const mixed = await recordCounterSale(db, { items: [{ productId: rice.id, quantity: 2 }], paymentMethod: "mixed", paidPaise: 4000, customerId: c.id });
  ok(mixed.outstandingPaise === 6000, "₹100 bill, ₹40 paid → ₹60 on credit");

  console.log("over-selling");
  ok(/in stock/i.test((await expectFail(recordCounterSale(db, { items: [{ productId: rice.id, quantity: 1000 }], paymentMethod: "cash" }))) ?? ""), "more than in stock → refused");

  await closeDb();
  fs.rmSync(process.env.PGLITE_DIR!, { recursive: true, force: true });
  console.log(failed ? `\n${failed} FAILED` : "\nALL PASSED");
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

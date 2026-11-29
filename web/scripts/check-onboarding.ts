// Shop onboarding against a throwaway database (never touches web/.data):
//   npm run onboarding:check
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.PGLITE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "onboarding-check-"));
let failed = 0;
const ok = (c: boolean, m: string) => { console.log(c ? "  ok  " : "  FAIL", m); if (!c) failed++; };

async function main() {
  const { closeDb, getHandle, schema } = await import("../src/lib/db");
  const { createShop, onboardSchema } = await import("../src/lib/services/onboarding");
  const { addProduct } = await import("../src/lib/services/inventory");
  const { getStore } = await import("../src/lib/queries");
  const { getStarters } = await import("../src/app/setup/starters");
  const { sql } = await import("drizzle-orm");
  const { db } = await getHandle({ autoSeed: false });
  const q = async <T,>(query: ReturnType<typeof sql>) => ((await db.execute(query)) as unknown as { rows: T[] }).rows;
  const refused = (p: Promise<unknown>) => p.then(() => null, (e: Error) => e.message);

  const base = {
    store: { name: "Test Kirana", city: "Kanpur", phone: "9812345678" },
    suppliers: [{ key: "a", name: "Agarwal Traders", creditDays: 7 }, { key: "b", name: "Verma FMCG", creditDays: 0 }],
    products: [
      { name: "Rice", category: "Staples", unit: "kg" as const, buy: 40, sell: 50, qty: 100, min: 10, supplierKey: "a" },
      { name: "Soap", category: "Household", unit: "piece" as const, buy: 20, sell: 30, qty: 50, min: 0, supplierKey: "b", packSize: 12, shelfLifeDays: 365, essential: true },
    ],
    cash: { drawer: 5000, bank: 2000 },
    fixedCosts: [{ kind: "rent" as const, title: "Shop rent", amount: 8000, day: 5 }, { kind: "salary" as const, title: "Helper", amount: 0, day: 1 }],
  };

  console.log("first run");
  ok((await getStore()) === null, "a new database has no shop (the app sends the owner to /setup)");
  ok(getStarters().length > 40 && getStarters().every((s) => s.buy > 0 && s.sell > s.buy * 0.5), `${getStarters().length} starter products with buying and selling prices`);

  console.log("opening a shop");
  const r = await createShop(db, base);
  ok(r.products === 2 && r.suppliers === 2, "2 products and 2 suppliers created");
  ok((await getStore())?.name === "Test Kirana", "the shop exists");
  const prod = await q<{ name: string; quantity: string; min_stock: string; selling_price_paise: string; purchase_price_paise: string; pack_size: string; essential: boolean; supplier: string }>(sql`
    select p.name, p.quantity, p.min_stock, p.selling_price_paise, p.purchase_price_paise, p.pack_size, p.essential, s.name as supplier from products p left join suppliers s on s.id = p.supplier_id order by p.name`);
  const rice = prod.find((p) => p.name === "Rice")!, soap = prod.find((p) => p.name === "Soap")!;
  ok(Number(rice.quantity) === 100 && Number(rice.selling_price_paise) === 5000 && Number(rice.purchase_price_paise) === 4000, "rice: stock 100, buy ₹40, sell ₹50 (paise)");
  ok(Number(rice.min_stock) === 10 && Number(soap.min_stock) === 15, "reorder level kept when given, 30% of opening stock when not (50 → 15)");
  ok(rice.supplier === "Agarwal Traders" && soap.supplier === "Verma FMCG", "each product linked to its supplier");
  ok(Number(soap.pack_size) === 12 && soap.essential, "pack size and essential flag saved");
  const moves = await q<{ n: string; total: string }>(sql`select count(*) n, sum(change_qty) total from inventory_movements where reason = 'opening'`);
  ok(Number(moves[0].n) === 2 && Number(moves[0].total) === 150, "stock comes from opening movements (the stock ledger reconciles)");
  const cash = await q<{ account: string; amount_paise: string }>(sql`select account, amount_paise from cash_entries where kind = 'opening' order by account`);
  ok(cash.length === 2 && Number(cash.find((c) => c.account === "cash")!.amount_paise) === 500000 && Number(cash.find((c) => c.account === "bank")!.amount_paise) === 200000, "opening drawer ₹5,000 and bank ₹2,000");
  const bills = await q<{ title: string; amount_paise: string; next_due_on: string }>(sql`select title, amount_paise, next_due_on::text from obligations`);
  ok(bills.length === 1 && bills[0].title === "Shop rent" && Number(bills[0].amount_paise) === 800000, "only bills with an amount are saved (rent ₹8,000; salary ₹0 skipped)");
  ok(bills[0].next_due_on >= new Date().toISOString().slice(0, 10), `next due date is in the future (${bills[0].next_due_on})`);

  console.log("what the setup screen sends");
  const payload = { ...base, products: [{ ...base.products[0], aliases: ["chawal"], shelfLifeDays: null, packSize: 1, essential: false }], store: { name: "Gupta Kirana", city: "Lucknow", phone: "" } };
  ok(onboardSchema.safeParse(payload).success, "a normal form payload is accepted");
  ok(!onboardSchema.safeParse({ ...payload, products: [{ ...payload.products[0], unit: "tonne" }] }).success, "an unknown unit is rejected");
  ok(!onboardSchema.safeParse({ ...payload, cash: { drawer: -5, bank: 0 } }).success, "negative opening cash is rejected before it reaches the database");
  ok(!onboardSchema.safeParse({ ...payload, store: { name: " ", city: "x" } }).success, "a blank shop name is rejected");

  console.log("validation: nothing is saved when the input is wrong");
  const names = async () => Number((await q<{ n: string }>(sql`select count(*) n from products`))[0].n);
  ok(!!(await refused(createShop(db, { ...base, store: { ...base.store, name: " " } }))), "shop name is required");
  ok(!!(await refused(createShop(db, { ...base, store: { ...base.store, city: "" } }))), "city is required");
  ok(!!(await refused(createShop(db, { ...base, products: [] }))), "at least one product");
  ok(!!(await refused(createShop(db, { ...base, products: [{ ...base.products[0], sell: 0 }] }))), "selling price must be more than zero");
  ok(!!(await refused(createShop(db, { ...base, products: [{ ...base.products[0], buy: 0 }] }))), "buying price must be more than zero");
  ok(!!(await refused(createShop(db, { ...base, products: [{ ...base.products[0], qty: -1 }] }))), "stock cannot be negative");
  ok(!!(await refused(createShop(db, { ...base, cash: { drawer: -1, bank: 0 } }))), "opening cash cannot be negative");
  ok(!!(await refused(createShop(db, { ...base, products: [base.products[0], base.products[0]] }))), "the same product twice is refused");
  ok((await getStore())?.name === "Test Kirana" && (await names()) === 2, "after all those refusals the existing shop is untouched");

  console.log("starting over");
  await createShop(db, { ...base, store: { name: "Second Shop", city: "Agra" }, products: [base.products[0]], suppliers: [], fixedCosts: [] });
  ok((await getStore())?.name === "Second Shop" && (await names()) === 1, "a new shop replaces the old one completely");
  ok(Number((await q<{ n: string }>(sql`select count(*) n from suppliers`))[0].n) === 0 && Number((await q<{ n: string }>(sql`select count(*) n from obligations`))[0].n) === 0, "old suppliers and bills are gone");

  console.log("adding a product later (inventory)");
  const haldi = await addProduct(db, { name: "Haldi 100g", category: "Staples", unit: "packet", purchasePricePaise: 1500, sellingPricePaise: 2000, openingQty: 20 });
  const [row] = await db.select().from(schema.products).where(sql`id = ${haldi.id}`);
  ok(row.minStock === 6, "no reorder level given → 30% of opening stock (6)");
  ok(!!(await refused(addProduct(db, { name: "haldi 100g", category: "Staples", unit: "packet", purchasePricePaise: 1, sellingPricePaise: 2 }))), "duplicate names are refused, ignoring case");

  console.log(failed ? `\n${failed} FAILED` : "\nAll passed");
  await closeDb();
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

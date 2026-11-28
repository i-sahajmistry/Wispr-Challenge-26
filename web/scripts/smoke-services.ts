// Runs the PRD demo script through the service layer inside a transaction, checks the
// results and the books, then rolls everything back so the demo data is untouched.
//   npx tsx scripts/smoke-services.ts   (stop `npm run dev` first when using local PGlite)
import { eq, ilike } from "drizzle-orm";
import { closeDb, getHandle, schema } from "../src/lib/db";
import { runChecks } from "../src/lib/db/check";
import { formatINR } from "../src/lib/money";
import { addCustomer, getCustomerBalance, recordCredit, recordPayment } from "../src/lib/services/customers";
import { ServiceError } from "../src/lib/services/errors";
import { addStock } from "../src/lib/services/inventory";
import { recordSale } from "../src/lib/services/sales";

class Rollback extends Error {}
let failures = 0;
const expect = (label: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "✓" : "✗"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
};
async function expectError(label: string, code: ServiceError["code"], run: () => Promise<unknown>) {
  try {
    await run();
    expect(label, false, "no error thrown");
  } catch (e) {
    expect(label, e instanceof ServiceError && e.code === code, e instanceof Error ? e.message : String(e));
  }
}

async function main() {
  const { db } = await getHandle({ autoSeed: false });
  try {
    await db.transaction(async (tx) => {
      // 1. "Add Ramesh as a customer."
      const ramesh = await addCustomer(tx, { name: "Ramesh" });
      expect("Add customer", !!ramesh.id, ramesh.name);

      // 2. "Add 20 kg rice to inventory."
      const [rice] = await tx.select().from(schema.products).where(ilike(schema.products.name, "Chawal%"));
      const before = rice.quantity;
      const after = await addStock(tx, { productId: rice.id, quantity: 20 });
      expect("Add 20 kg rice", after === before + 20, `${before} → ${after} kg`);

      // 3. "Ramesh bought 2 kg rice for cash."
      const sale = await recordSale(tx, { customerId: ramesh.id, items: [{ productId: rice.id, quantity: 2 }], paymentMethod: "cash" });
      expect("Cash sale of 2 kg rice", sale.totalPaise === 2 * rice.sellingPricePaise && sale.outstandingPaise === 0, formatINR(sale.totalPaise));
      expect("Stock deducted", sale.remainingStock[rice.id] === after - 2, `${sale.remainingStock[rice.id]} kg left`);
      expect("Cash sale adds no udhar", (await getCustomerBalance(tx, ramesh.id)) === 0);

      // 4. "Ramesh took 500 rupees worth of groceries on credit."
      const credit = await recordCredit(tx, { customerId: ramesh.id, amountPaise: 50000 });
      expect("₹500 udhar", credit.balancePaise === 50000, formatINR(credit.balancePaise));

      // 5. "Ramesh paid 200 rupees."
      const payment = await recordPayment(tx, { customerId: ramesh.id, amountPaise: 20000, method: "cash" });
      expect("₹200 repayment", payment.balancePaise === 30000, `${formatINR(payment.balancePaise)} left`);

      // 6. "How much does Ramesh owe me?"
      expect("Balance from the ledger", (await getCustomerBalance(tx, ramesh.id)) === 30000, "₹300");

      // Rules from the PRD
      await expectError("Refuse paying more than owed", "overpayment", () => recordPayment(tx, { customerId: ramesh.id, amountPaise: 100000, method: "upi" }));
      const advance = await recordPayment(tx, { customerId: ramesh.id, amountPaise: 50000, method: "upi", allowAdvance: true });
      expect("Advance allowed when confirmed", advance.balancePaise === -20000, formatINR(advance.balancePaise));
      await expectError("Refuse selling more than in stock", "insufficient_stock", () =>
        recordSale(tx, { items: [{ productId: rice.id, quantity: 10_000 }], paymentMethod: "cash" }),
      );
      const [unchanged] = await tx.select({ q: schema.products.quantity }).from(schema.products).where(eq(schema.products.id, rice.id));
      expect("Failed sale left stock unchanged", unchanged.q === after - 2, `${unchanged.q} kg`);
      await expectError("Refuse udhar without a customer", "invalid", () =>
        recordSale(tx, { items: [{ productId: rice.id, quantity: 1 }], paymentMethod: "credit" }),
      );

      // Mixed payment: part paid, rest on udhar
      const mixed = await recordSale(tx, { customerId: ramesh.id, items: [{ productId: rice.id, quantity: 1.5 }], paymentMethod: "mixed", paidPaise: 5000 });
      expect("Mixed payment puts the rest on udhar", mixed.outstandingPaise === mixed.totalPaise - 5000, `${formatINR(mixed.totalPaise)} bill, ${formatINR(mixed.outstandingPaise)} on udhar`);

      const checks = await runChecks(tx);
      const broken = checks.filter((c) => !c.ok && !c.name.includes("below zero")); // the advance above is intentional
      expect("Books still reconcile", broken.length === 0, broken.map((b) => b.name).join("; "));
      throw new Rollback();
    });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
  const [{ n }] = await db.select({ n: schema.customers.id }).from(schema.customers).where(eq(schema.customers.name, "Ramesh")).then((r) => [{ n: r.length }]);
  expect("Rolled back (no Ramesh left in demo data)", n === 0);
  await closeDb();
  if (failures) {
    console.error(`\n${failures} check(s) failed`);
    process.exit(1);
  }
  console.log("\nAll service checks passed.");
}

main().catch(async (e) => {
  console.error(e);
  await closeDb().catch(() => {});
  process.exit(1);
});

// The assistant asks for every detail the forms ask for, against a throwaway database (never touches
// web/.data): quantity, selling price, payment type, customer mobile, expense details.
//   npm run assistantdrafts:check
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.PGLITE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "drafts-check-"));
let failed = 0;
const ok = (c: boolean, m: string, got?: unknown) => { console.log(c ? "  ok  " : "  FAIL", m, c ? "" : JSON.stringify(got)); if (!c) failed++; };

async function main() {
  const { getHandle, schema } = await import("../src/lib/db");
  const { createShop } = await import("../src/lib/services/onboarding");
  const { addCustomer } = await import("../src/lib/services/customers");
  const { draftEntry } = await import("../src/lib/assistant/entries");
  const { loadCatalog } = await import("../src/lib/assistant/resolve");
  const { sql } = await import("drizzle-orm");
  const { db } = await getHandle({ autoSeed: false });

  await createShop(db, {
    store: { name: "Test Store", city: "Kanpur" }, suppliers: [],
    products: [
      { name: "Maggi", category: "Snacks", unit: "packet", buy: 12, sell: 0, qty: 40, min: 5 },
      { name: "Rice", category: "Staples", unit: "kg", buy: 40, sell: 0, qty: 100, min: 10 },
    ],
    cash: { drawer: 1000, bank: 0 }, fixedCosts: [],
  });
  await db.update(schema.products).set({ sellingPricePaise: 5000 }).where(sql`name = 'Rice'`);
  await addCustomer(db, { name: "Sunita Verma" }); // an existing customer with no mobile number
  await addCustomer(db, { name: "Mohan Lal", phone: "9811122233" });
  const catalog = await loadCatalog();

  const base = { language: "english" as const, products: [] as string[], customer: null as string | null, period: null, date: null, compare_to: null, items: [] as unknown[], amount_rupees: null, paid_rupees: null, payment_method: null, supplier: null, phone: null, stock_change: null, scenario: null, percent: null, new_name: null, min_stock: null, entry_kind: null, days_ago: null, due_in_days: null, expense_category: null, note: null, payments: [] };
  const item = (name: string, quantity: number | null, extra = {}) => ({ name, quantity, unit: null, price_rupees: null, cost_rupees: null, total_rupees: null, ...extra });
  const run = (i: Record<string, unknown> & { intent: string }, text = "") => draftEntry({ ...base, ...i } as never, catalog, text);
  const replyOf = (d: Awaited<ReturnType<typeof run>>) => ("reply" in d ? d.reply : d.preview);

  console.log("record a sale with nothing said");
  let d = await run({ intent: "record_sale" });
  ok("reply" in d && /In stock/.test(d.reply.reply) && (d.reply.options?.length ?? 0) === 2, "suggests what is in stock", d);
  console.log("quantity");
  d = await run({ intent: "record_sale", items: [item("Rice", null)] });
  ok("reply" in d && /How much Rice/.test(d.reply.reply) && (d.reply.options?.length ?? 0) >= 3, "asks how much, with quick choices", d);
  console.log("selling price (unset on Maggi)");
  d = await run({ intent: "record_sale", items: [item("Maggi", 2)] });
  ok("reply" in d && /no selling price yet/.test(d.reply.reply) && (d.reply.options ?? []).some((o) => /₹\d+ \(\d+% margin\)/.test(o.label)), "asks the price and suggests margins over the buying price", d);
  ok("reply" in d && (d.reply.options ?? []).every((o) => /sold 2 Maggi at \d+ rupees each/.test(o.say)), "price buttons carry the whole sale", d);
  console.log("payment type");
  d = await run({ intent: "record_sale", items: [item("Rice", 2)] });
  ok("reply" in d && /cash, UPI or credit/.test(d.reply.reply) && d.reply.options?.length === 3, "asks cash / UPI / credit instead of assuming cash", d);
  d = await run({ intent: "record_sale", items: [item("Rice", 2)], payment_method: "cash" });
  ok("action" in d && d.action.type === "sale", "cash given → bill preview");
  d = await run({ intent: "record_sale", items: [item("Maggi", 2, { price_rupees: 15 })], payment_method: "upi" });
  ok("action" in d && d.action.type === "sale" && d.action.items[0].unitPricePaise === 1500, "price given for an unpriced product is used", d);
  console.log("credit needs a customer with a mobile number");
  d = await run({ intent: "record_sale", items: [item("Rice", 1)], payment_method: "credit", customer: "Ravi" });
  ok("reply" in d && /new customer.*mobile number/.test(d.reply.reply), "new customer on credit → asks the number", d);
  d = await run({ intent: "record_sale", items: [item("Rice", 1)], payment_method: "credit", customer: "Ravi", phone: "12345" });
  ok("reply" in d && /10-digit/.test(d.reply.reply), "bad number is refused", d);
  d = await run({ intent: "record_sale", items: [item("Rice", 1)], payment_method: "credit", customer: "Ravi", phone: "98765 43210" });
  ok("action" in d && d.action.type === "sale" && (d.action.newCustomerPhone ?? "").replace(/\D/g, "").endsWith("9876543210"), "good number is kept on the action", d);
  d = await run({ intent: "record_sale", items: [item("Rice", 1)], payment_method: "credit", customer: "Sunita" });
  ok("reply" in d && /no mobile number on file/.test(d.reply.reply), "existing customer without a number → asks", d);
  d = await run({ intent: "record_sale", items: [item("Rice", 1)], payment_method: "credit", customer: "Mohan" });
  ok("action" in d && d.action.type === "sale", "existing customer with a number → straight to preview", d);
  d = await run({ intent: "record_credit", customer: "Sunita", amount_rupees: 300 });
  ok("reply" in d && /mobile number/.test(d.reply.reply), "udhaar amount for a customer without a number → asks");
  console.log("add customer");
  d = await run({ intent: "add_customer", customer: "Asha" });
  ok("reply" in d && /mobile number/.test(d.reply.reply), "name only → asks for the number", d);
  d = await run({ intent: "add_customer", customer: "Asha", phone: "9876501234" });
  ok("action" in d && d.action.type === "customer" && (d.action.phone ?? "").replace(/\D/g, "").endsWith("9876501234"), "name + number → preview");
  console.log("expenses");
  d = await run({ intent: "record_expense" });
  ok("reply" in d && /What was this expense for/.test(d.reply.reply) && d.reply.options?.length === 8, "asks the category with all choices", d);
  d = await run({ intent: "record_expense", expense_category: "rent" });
  ok("reply" in d && /How much/.test(d.reply.reply), "asks the amount");
  d = await run({ intent: "record_expense", expense_category: "rent", amount_rupees: 12000 });
  ok("reply" in d && /cash or by UPI/.test(d.reply.reply) && d.reply.options?.length === 2, "asks how it was paid");
  d = await run({ intent: "record_expense", expense_category: "rent", amount_rupees: 12000, payment_method: "upi", note: "November" });
  ok("action" in d && d.action.type === "expense" && d.action.amountPaise === 1200000 && d.action.method === "upi", "complete expense → preview", replyOf(d));

  // Saving must finish: a read made outside the saving transaction once waited on it forever (the expense reply).
  console.log("saving what was drafted (each save must finish)");
  const { savePending, decidePending } = await import("../src/lib/assistant/entries");
  const within = <T,>(p: Promise<T>, ms = 15_000) => Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`hung for ${ms / 1000}s`)), ms))]);
  const saveIt = async (draft: Awaited<ReturnType<typeof run>>) => {
    if (!("action" in draft)) throw new Error("not a draft");
    return within(decidePending(await savePending(draft.action), "confirm", "english"));
  };
  const total = async (table: string) => Number(((await db.execute(sql.raw(`select count(*) n from ${table}`))) as unknown as { rows: { n: string }[] }).rows[0].n);
  try {
    const spent = await saveIt(d);
    ok(spent.status === "confirmed" && /Rent expense of ₹12,000 saved/.test(spent.reply), "expense saves and says how much this month", spent.reply);
    ok((await total("expenses")) === 1, "one expense row written");
    const repairs = await saveIt(await run({ intent: "record_expense", expense_category: "maintenance", amount_rupees: 800, payment_method: "cash", note: "repair" }));
    ok(repairs.status === "confirmed" && /Repairs expense of ₹800 saved/.test(repairs.reply), "a repairs expense saves", repairs.reply);
    const bill = await saveIt(await run({ intent: "record_sale", items: [item("Rice", 2)], customer: "Mohan Lal", payment_method: "credit" }));
    ok(bill.status === "confirmed" && /credit is now ₹100/.test(bill.reply), "a credit sale saves and shows the new balance", bill.reply);
    const paid = await saveIt(await run({ intent: "record_payment", customer: "Mohan Lal", amount_rupees: 40, payment_method: "cash" }));
    ok(paid.status === "confirmed", "a repayment saves", paid.reply);
    ok((await total("expenses")) === 2 && (await total("sales")) === 1, "rows match what was confirmed");
  } catch (e) {
    ok(false, "saving finished", e instanceof Error ? e.message : e);
  }

  // Bulk: several customers settle in one message. All saved together, all taken back together.
  console.log("several customers paying back at once");
  const owing = async (name: string) => Number(((await db.execute(sql`select coalesce(sum(l.amount_paise),0) b from customer_ledger l join customers c on c.id = l.customer_id where c.name = ${name}`)) as unknown as { rows: { b: string }[] }).rows[0].b);
  const sun = (await db.select().from(schema.customers).where(sql`name = 'Sunita Verma'`))[0];
  const moh = (await db.select().from(schema.customers).where(sql`name = 'Mohan Lal'`))[0];
  const { recordCredit } = await import("../src/lib/services/customers");
  await recordCredit(db, { customerId: sun.id, amountPaise: 50000 });
  await recordCredit(db, { customerId: moh.id, amountPaise: 30000 });
  const bulk = (payments: { customer: string; amount_rupees: number | null; payment_method?: "cash" | "upi" | null }[], text: string) =>
    draftEntry({ ...base, intent: "record_payment", payments: payments.map((p) => ({ payment_method: null, ...p })) } as never, catalog, text);
  const noAmount = await bulk([{ customer: "Sunita Verma", amount_rupees: null }, { customer: "Mohan Lal", amount_rupees: 100 }], "Sunita aur Mohan ne diye");
  ok("reply" in noAmount && /How much did Sunita Verma pay/.test(noAmount.reply.reply), "no amount and no 'paid everything' words: asks instead of settling", replyOf(noAmount));
  const ghost = await bulk([{ customer: "Sunita Verma", amount_rupees: 100 }, { customer: "Zzyzx", amount_rupees: 50 }], "Sunita ne 100 aur Zzyzx ne 50 diye");
  ok("reply" in ghost && /No account found/.test(ghost.reply.reply), "an unknown name stops the whole entry", replyOf(ghost));
  const [sunBefore, mohBefore] = [await owing("Sunita Verma"), await owing("Mohan Lal")];
  const draft2 = await bulk([{ customer: "Sunita Verma", amount_rupees: 200 }, { customer: "Mohan Lal", amount_rupees: null }], "Sunita ne 200 aur Mohan ne poora udhaar chuka diya");
  ok("action" in draft2 && draft2.action.type === "payments" && draft2.action.lines.length === 2 && draft2.action.lines[0].amountPaise === 20000 && draft2.action.lines[1].amountPaise === mohBefore, "one preview for both: ₹200, and Mohan's whole balance", replyOf(draft2));
  const rows = ("preview" in draft2 ? draft2.preview.card?.rows : []) ?? [];
  ok(rows.length === 3 && /cleared/.test(rows[1].value) && /Total/.test(rows[2].label), "the card lists each customer, who is cleared, and the total", rows);
  const settled = await saveIt(draft2);
  ok(settled.status === "confirmed" && /received from 2 customers/.test(settled.reply), "both save together", settled.reply);
  ok((await owing("Sunita Verma")) === sunBefore - 20000 && (await owing("Mohan Lal")) === 0, "Sunita's balance drops by ₹200; Mohan is cleared");
  ok(!!settled.undo, "one undo covers both");
  const back = await within(decidePending(settled.undo!.id, "confirm", "english"));
  ok(back.status === "confirmed" && (await owing("Sunita Verma")) === sunBefore && (await owing("Mohan Lal")) === mohBefore, "taking them back restores both balances", back.reply);
  const advance = await bulk([{ customer: "Sunita Verma", amount_rupees: sunBefore / 100 + 100 }, { customer: "Mohan Lal", amount_rupees: 100 }], `Sunita ne ${sunBefore / 100 + 100} aur Mohan ne 100 diye`);
  ok("action" in advance && advance.action.type === "payments" && advance.action.lines[0].allowAdvance && /advance/.test(replyOf(advance).reply), "paying more than owed is flagged as advance", replyOf(advance));

  // The owner's own withdrawals, and "one more thing" said in the same breath.
  console.log("withdrawal and follow-ups");
  const drawer = async () => Number(((await db.execute(sql`select coalesce(sum(amount_paise),0) v from cash_entries where account = 'cash'`)) as unknown as { rows: { v: string }[] }).rows[0].v);
  const none = await run({ intent: "record_withdrawal" });
  ok("reply" in none && /How much did you take out/.test(none.reply.reply), "no amount: asks how much");
  const w = await run({ intent: "record_withdrawal", amount_rupees: 500, payment_method: "cash" });
  ok("action" in w && w.action.type === "withdrawal" && w.action.account === "cash" && w.action.amountPaise === 50000, "₹500 from the drawer → a preview", replyOf(w));
  const wb = await run({ intent: "record_withdrawal", amount_rupees: 700, payment_method: "upi" });
  ok("action" in wb && wb.action.type === "withdrawal" && wb.action.account === "bank", "UPI means the bank account");
  const drawerBefore = await drawer();
  const taken = await saveIt(w);
  ok(taken.status === "confirmed" && /taken out/.test(taken.reply) && (await drawer()) === drawerBefore - 50000, "saving lowers the drawer by exactly ₹500", taken.reply);
  if (!("action" in w)) throw new Error("no draft");
  const chained = await within(decidePending(await savePending({ ...w.action, then: "Mohan Lal ne 300 diye" }), "confirm", "english"));
  ok(/Next: "Mohan Lal ne 300 diye"/.test(chained.reply) && !!chained.options?.some((o) => o.say === "Mohan Lal ne 300 diye"), "the second entry said in the same breath is offered once the first is saved", chained.reply);

  console.log(failed ? `\n${failed} FAILED` : "\nALL PASSED");
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

import { and, asc, eq, sql } from "drizzle-orm";
import { schema, type Executor } from "@/lib/db";
import { ServiceError, assertPositivePaise } from "@/lib/services/errors";
import { recordExpense } from "@/lib/services/expenses";
import { addMonths } from "@/lib/time";

// Money that isn't a sale: paying suppliers, fixed costs, and moves in and out of the drawer
// and bank (opening balance, owner withdrawals, deposits).

const { purchases, supplierPayments, suppliers, obligations, cashEntries } = schema;

/** What is still owed on each of a supplier's deliveries, oldest first. */
export async function openBills(ex: Executor, supplierId: string) {
  const rows = await ex
    .select({
      id: purchases.id,
      dueOn: purchases.dueOn,
      // Table names spelled out: inside a one-table select Drizzle writes bare column names, and a
      // bare "id" in the subquery would mean the payment's id, so no payment would ever count.
      owed: sql<number>`"purchases"."total_paise" - "purchases"."paid_paise" - coalesce((select sum(sp.amount_paise) from supplier_payments sp where sp.purchase_id = "purchases"."id"), 0)`.mapWith(Number),
    })
    .from(purchases)
    .where(eq(purchases.supplierId, supplierId))
    .orderBy(asc(purchases.createdAt));
  return rows.filter((r) => r.owed > 0);
}

/**
 * A payment to a supplier. Without a specific bill it settles the oldest bills first, so due
 * dates stay right; anything beyond what is owed is kept as an advance.
 */
export async function recordSupplierPayment(
  ex: Executor,
  input: { supplierId: string; amountPaise: number; method?: "cash" | "upi"; purchaseId?: string; note?: string; source?: "voice" | "manual"; at?: Date },
) {
  assertPositivePaise(input.amountPaise);
  return ex.transaction(async (tx) => {
    const [supplier] = await tx.select({ id: suppliers.id }).from(suppliers).where(eq(suppliers.id, input.supplierId));
    if (!supplier) throw new ServiceError("not_found", "Supplier not found.");
    const bills = input.purchaseId ? (await openBills(tx, supplier.id)).filter((b) => b.id === input.purchaseId) : await openBills(tx, supplier.id);
    const common = { supplierId: supplier.id, method: input.method ?? "upi", note: input.note ?? null, source: input.source ?? "manual", ...(input.at ? { createdAt: input.at } : {}) } as const;
    let left = input.amountPaise;
    const rows: (typeof supplierPayments.$inferInsert)[] = [];
    for (const bill of bills) {
      if (left <= 0) break;
      const part = Math.min(left, bill.owed);
      rows.push({ ...common, purchaseId: bill.id, amountPaise: part });
      left -= part;
    }
    if (left > 0) rows.push({ ...common, purchaseId: null, amountPaise: left });
    const [first] = await tx.insert(supplierPayments).values(rows).returning({ id: supplierPayments.id });
    const stillOwed = (await openBills(tx, supplier.id)).reduce((s, b) => s + b.owed, 0);
    // One payment may be stored as several rows (one per bill); any of them finds the rest.
    return { paymentId: first.id, paidPaise: input.amountPaise, advancePaise: left, stillOwedPaise: stillOwed };
  });
}

/** Money put into or taken out of the drawer or bank that isn't a sale or a cost. */
export async function recordCashEntry(
  ex: Executor,
  input: { account: "cash" | "bank"; kind: "opening" | "owner_withdrawal" | "deposit" | "loan_in" | "other"; amountPaise: number; note?: string; source?: "voice" | "manual"; at?: Date },
) {
  if (!Number.isInteger(input.amountPaise) || input.amountPaise === 0) throw new ServiceError("invalid", "Amount must not be zero.");
  const [row] = await ex
    .insert(cashEntries)
    .values({ account: input.account, kind: input.kind, amountPaise: input.amountPaise, note: input.note ?? null, source: input.source ?? "manual", ...(input.at ? { createdAt: input.at } : {}) })
    .returning();
  return row;
}

/** Cash taken from the drawer to the bank (or back): two entries that net to zero. */
export async function recordTransfer(ex: Executor, input: { from: "cash" | "bank"; amountPaise: number; note?: string; at?: Date }) {
  assertPositivePaise(input.amountPaise);
  const to = input.from === "cash" ? "bank" : "cash";
  const at = input.at ? { createdAt: input.at } : {};
  await ex.insert(cashEntries).values([
    { account: input.from, kind: "deposit", amountPaise: -input.amountPaise, note: input.note ?? null, ...at },
    { account: to, kind: "deposit", amountPaise: input.amountPaise, note: input.note ?? null, ...at },
  ]);
}

const EXPENSE_CATEGORY = { rent: "rent", salary: "salary", electricity: "electricity", loan: "other", other: "other" } as const;

/** Pay a fixed cost: it becomes an expense, and a monthly one moves to next month's due date. */
export async function payObligation(ex: Executor, input: { obligationId: string; amountPaise?: number; method?: "cash" | "upi"; source?: "voice" | "manual"; at?: Date }) {
  return ex.transaction(async (tx) => {
    const [o] = await tx.select().from(obligations).where(and(eq(obligations.id, input.obligationId), eq(obligations.active, true))).for("update");
    if (!o) throw new ServiceError("not_found", "This payment isn't on the list.");
    const amountPaise = input.amountPaise ?? o.amountPaise;
    const expense = await recordExpense(tx, { category: EXPENSE_CATEGORY[o.kind], amountPaise, description: o.title, method: input.method ?? "upi", source: input.source, at: input.at });
    const next = o.recurrence === "monthly" ? { nextDueOn: addMonths(o.nextDueOn, 1) } : { active: false };
    await tx.update(obligations).set(next).where(eq(obligations.id, o.id));
    return { expense, nextDueOn: o.recurrence === "monthly" ? addMonths(o.nextDueOn, 1) : null };
  });
}

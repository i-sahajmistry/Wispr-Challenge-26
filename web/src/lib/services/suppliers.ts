import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { schema, type Executor } from "@/lib/db";
import { roundQty } from "@/lib/money";
import { openBills } from "@/lib/services/cash";
import { ServiceError } from "@/lib/services/errors";
import { clockNow } from "@/lib/time";

// The supplier's side of the khata: what the shop owes on deliveries, money paid ahead
// (advance), and taking back a payment or a delivery entered by mistake.

const { purchases, supplierPayments, suppliers, inventoryMovements, products } = schema;

/** Owed on open deliveries, and money paid ahead that no delivery has used yet. */
export async function supplierBalance(ex: Executor, supplierId: string) {
  const bills = await openBills(ex, supplierId);
  const [adv] = await ex
    .select({ total: sql<number>`coalesce(sum(${supplierPayments.amountPaise}), 0)`.mapWith(Number) })
    .from(supplierPayments)
    .where(and(eq(supplierPayments.supplierId, supplierId), isNull(supplierPayments.purchaseId)));
  return { owedPaise: bills.reduce((s, b) => s + b.owed, 0), advancePaise: adv.total, bills };
}

/**
 * Uses money paid ahead against a delivery, oldest advance first. A payment row bigger than
 * the bill is split, both parts keeping the payment's own time, so it still reads as one payment.
 */
export async function applyAdvance(tx: Executor, supplierId: string, purchaseId: string) {
  const [bill] = (await openBills(tx, supplierId)).filter((b) => b.id === purchaseId);
  let owed = bill?.owed ?? 0;
  if (owed <= 0) return 0;
  const advances = await tx
    .select()
    .from(supplierPayments)
    .where(and(eq(supplierPayments.supplierId, supplierId), isNull(supplierPayments.purchaseId)))
    .orderBy(asc(supplierPayments.createdAt))
    .for("update");
  let used = 0;
  for (const a of advances) {
    if (owed <= 0) break;
    if (a.amountPaise <= owed) {
      await tx.update(supplierPayments).set({ purchaseId }).where(eq(supplierPayments.id, a.id));
      owed -= a.amountPaise;
      used += a.amountPaise;
    } else {
      await tx.update(supplierPayments).set({ amountPaise: a.amountPaise - owed }).where(eq(supplierPayments.id, a.id));
      await tx.insert(supplierPayments).values({ supplierId: a.supplierId, method: a.method, note: a.note, source: a.source, createdAt: a.createdAt, purchaseId, amountPaise: owed });
      used += owed;
      owed = 0;
    }
  }
  return used;
}

/**
 * Takes back a payment to a supplier. One payment can be stored as several rows (one per bill
 * it settled), all with the same time; they are removed together.
 */
export async function removeSupplierPayment(ex: Executor, paymentId: string) {
  return ex.transaction(async (tx) => {
    const [row] = await tx.select().from(supplierPayments).where(eq(supplierPayments.id, paymentId)).for("update");
    if (!row) throw new ServiceError("not_found", "This payment was not found. It may already be removed.");
    const removed = await tx
      .delete(supplierPayments)
      .where(and(eq(supplierPayments.supplierId, row.supplierId), eq(supplierPayments.createdAt, row.createdAt), eq(supplierPayments.method, row.method)))
      .returning({ amount: supplierPayments.amountPaise });
    const amountPaise = removed.reduce((s, r) => s + r.amount, 0);
    return { supplierId: row.supplierId, amountPaise, ...(await supplierBalance(tx, row.supplierId)) };
  });
}

/**
 * Cancels a delivery entered by mistake: its stock comes off again and its bill goes. Payments
 * already made against it stay, as advance for the next delivery. Refused when some of the goods
 * were already sold, since then the stock count, not the delivery, needs fixing.
 */
export async function cancelPurchase(ex: Executor, purchaseId: string) {
  return ex.transaction(async (tx) => {
    const [purchase] = await tx.select().from(purchases).where(eq(purchases.id, purchaseId)).for("update");
    if (!purchase) throw new ServiceError("not_found", "This delivery was not found. It may already be cancelled.");
    const moves = await tx
      .select({ productId: inventoryMovements.productId, change: inventoryMovements.changeQty, name: products.name, quantity: products.quantity, unit: products.unit })
      .from(inventoryMovements)
      .innerJoin(products, eq(products.id, inventoryMovements.productId))
      .where(and(eq(inventoryMovements.reason, "purchase"), eq(inventoryMovements.referenceId, purchaseId)));
    for (const m of moves) {
      if (roundQty(m.quantity - m.change) < 0) {
        throw new ServiceError("invalid", `${m.name}: only ${m.quantity} ${m.unit} left of the ${m.change} that came, so some is already sold. Correct the stock count instead.`);
      }
    }
    for (const m of moves) {
      await tx.update(products).set({ quantity: sql`${products.quantity} - ${m.change}`, updatedAt: clockNow() }).where(eq(products.id, m.productId));
    }
    await tx.delete(inventoryMovements).where(and(eq(inventoryMovements.reason, "purchase"), eq(inventoryMovements.referenceId, purchaseId)));
    const kept = await tx.update(supplierPayments).set({ purchaseId: null }).where(eq(supplierPayments.purchaseId, purchaseId)).returning({ amount: supplierPayments.amountPaise });
    await tx.delete(purchases).where(eq(purchases.id, purchaseId));
    const [supplier] = await tx.select({ name: suppliers.name }).from(suppliers).where(eq(suppliers.id, purchase.supplierId));
    return {
      supplierId: purchase.supplierId,
      supplierName: supplier?.name ?? "",
      totalPaise: purchase.totalPaise,
      items: moves.length,
      advancePaise: kept.reduce((s, k) => s + k.amount, 0),
    };
  });
}

/** Moves when an open delivery's bill is due ("10 din baad dunga"). */
export async function setBillDueDate(ex: Executor, purchaseId: string, dueOn: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueOn)) throw new ServiceError("invalid", "Pick a valid date.");
  const [row] = await ex
    .update(purchases)
    .set({ dueOn })
    .where(and(eq(purchases.id, purchaseId), sql`${purchases.paidPaise} < ${purchases.totalPaise}`))
    .returning({ supplierId: purchases.supplierId });
  if (!row) throw new ServiceError("not_found", "This bill was not found, or it was paid in full at delivery.");
  return row;
}

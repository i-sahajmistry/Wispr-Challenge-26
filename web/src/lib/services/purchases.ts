import { eq, inArray } from "drizzle-orm";
import { schema, type Executor } from "@/lib/db";
import { lineTotalPaise, roundQty } from "@/lib/money";
import { ServiceError, assertPositiveQty } from "@/lib/services/errors";
import { moveStock } from "@/lib/services/inventory";
import { applyAdvance } from "@/lib/services/suppliers";
import { addDays, istDate, clockNow } from "@/lib/time";

const { purchases, purchaseItems, products, suppliers } = schema;

export type PurchaseInput = {
  supplierId: string;
  items: { productId: string; quantity: number; unitCostPaise?: number }[];
  /** Paid to the supplier now. Defaults to the supplier's terms: nothing for a supplier who gives
   *  credit (the bill is due after their credit days), everything for one who doesn't. */
  paidPaise?: number;
  /** How the part paid now was paid. */
  method?: "cash" | "upi";
  /** Days until the unpaid part is due, when the owner said ("10 din baad denge"); else the supplier's terms. */
  dueInDays?: number;
  /** Save a new buying price on the product when the bill's price differs. */
  updateCost?: boolean;
  at?: Date;
};

/**
 * Goods received from a supplier, in one transaction: the purchase, its items, the stock
 * additions and (optionally) the product's new buying price.
 */
export async function recordPurchase(ex: Executor, input: PurchaseInput) {
  if (input.items.length === 0) throw new ServiceError("invalid", "Add at least one item.");
  input.items.forEach((i) => assertPositiveQty(i.quantity));
  return ex.transaction(async (tx) => {
    const [supplier] = await tx.select({ id: suppliers.id, creditDays: suppliers.creditDays }).from(suppliers).where(eq(suppliers.id, input.supplierId));
    if (!supplier) throw new ServiceError("not_found", "Supplier not found.");
    const ids = [...new Set(input.items.map((i) => i.productId))];
    const rows = await tx.select().from(products).where(inArray(products.id, ids)).for("update");
    const byId = new Map(rows.map((p) => [p.id, p]));
    const lines = input.items.map((i) => {
      const product = byId.get(i.productId);
      if (!product) throw new ServiceError("not_found", "A product on this delivery was not found.");
      const unitCostPaise = i.unitCostPaise ?? product.purchasePricePaise;
      const quantity = roundQty(i.quantity);
      return { product, quantity, unitCostPaise, totalPaise: lineTotalPaise(quantity, unitCostPaise) };
    });
    const totalPaise = lines.reduce((s, l) => s + l.totalPaise, 0);
    const paidPaise = Math.min(Math.max(input.paidPaise ?? (supplier.creditDays > 0 ? 0 : totalPaise), 0), totalPaise);
    const days = input.dueInDays != null && input.dueInDays >= 0 ? Math.round(input.dueInDays) : supplier.creditDays;
    const dueOn = paidPaise < totalPaise ? addDays(istDate(input.at ?? clockNow()), days) : null;
    const at = input.at ? { createdAt: input.at } : {};
    const [purchase] = await tx
      .insert(purchases)
      .values({ supplierId: supplier.id, totalPaise, paidPaise, method: input.method ?? "cash", dueOn, ...at })
      .returning();
    await tx.insert(purchaseItems).values(
      lines.map((l) => ({ purchaseId: purchase.id, productId: l.product.id, quantity: l.quantity, unitCostPaise: l.unitCostPaise, totalPaise: l.totalPaise })),
    );
    const remaining: Record<string, number> = {};
    for (const l of lines) {
      remaining[l.product.id] = await moveStock(tx, { productId: l.product.id, change: l.quantity, reason: "purchase", referenceId: purchase.id, at: input.at });
      if (input.updateCost && l.unitCostPaise !== l.product.purchasePricePaise) {
        await tx.update(products).set({ purchasePricePaise: l.unitCostPaise }).where(eq(products.id, l.product.id));
      }
    }
    // Money already paid ahead to this supplier covers the new bill first.
    const advanceUsedPaise = paidPaise < totalPaise ? await applyAdvance(tx, supplier.id, purchase.id) : 0;
    return { purchase, totalPaise, paidPaise, advanceUsedPaise, remainingStock: remaining };
  });
}

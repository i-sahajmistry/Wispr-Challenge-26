import { eq, inArray } from "drizzle-orm";
import { schema, type Executor } from "@/lib/db";
import { lineTotalPaise, roundQty } from "@/lib/money";
import { getCustomerBalance } from "@/lib/services/customers";
import { ServiceError, assertPositiveQty } from "@/lib/services/errors";
import { moveStock } from "@/lib/services/inventory";

const { sales, saleItems, products, customers, customerLedger } = schema;

export type SaleInput = {
  customerId?: string | null;
  items: { productId: string; quantity: number; unitPricePaise?: number }[];
  paymentMethod: "cash" | "upi" | "credit" | "mixed";
  /** Only for "mixed" (part paid now, rest on udhar). Cash/UPI are fully paid; credit is unpaid. */
  paidPaise?: number;
  source?: "voice" | "manual";
  at?: Date;
};

/** Pure bill calculation, shared by the preview card and the save, so they always agree. */
export function priceBill(
  items: { quantity: number; unitPricePaise: number }[],
  paymentMethod: SaleInput["paymentMethod"],
  paidPaise?: number,
) {
  const lines = items.map((i) => ({ ...i, totalPaise: lineTotalPaise(i.quantity, i.unitPricePaise) }));
  const totalPaise = lines.reduce((s, l) => s + l.totalPaise, 0);
  const paid =
    paymentMethod === "credit" ? 0 : paymentMethod === "mixed" ? Math.min(Math.max(paidPaise ?? 0, 0), totalPaise) : totalPaise;
  return { lines, totalPaise, paidPaise: paid, outstandingPaise: totalPaise - paid };
}

/**
 * Records a bill in one transaction: the sale, its items (with cost snapshots), the stock
 * deductions and, for anything unpaid, a udhar ledger entry. All of it or none of it.
 */
export async function recordSale(ex: Executor, input: SaleInput) {
  if (input.items.length === 0) throw new ServiceError("invalid", "Add at least one item to the bill.");
  input.items.forEach((i) => assertPositiveQty(i.quantity));

  return ex.transaction(async (tx) => {
    const ids = [...new Set(input.items.map((i) => i.productId))];
    const rows = await tx.select().from(products).where(inArray(products.id, ids)).for("update");
    const byId = new Map(rows.map((p) => [p.id, p]));
    const items = input.items.map((i) => {
      const product = byId.get(i.productId);
      if (!product) throw new ServiceError("not_found", "A product on this bill was not found.");
      if (!product.isActive) throw new ServiceError("inactive", `${product.name} is no longer sold.`);
      return { product, quantity: roundQty(i.quantity), unitPricePaise: i.unitPricePaise ?? product.sellingPricePaise };
    });

    const bill = priceBill(items, input.paymentMethod, input.paidPaise);
    const customerId = input.customerId ?? null;
    if (bill.outstandingPaise > 0) {
      if (!customerId) throw new ServiceError("invalid", "Udhar needs a customer name. Who is buying?");
      const [c] = await tx.select({ id: customers.id }).from(customers).where(eq(customers.id, customerId));
      if (!c) throw new ServiceError("not_found", "Customer not found.");
    }

    const at = input.at ? { createdAt: input.at } : {};
    const [sale] = await tx
      .insert(sales)
      .values({
        customerId,
        totalPaise: bill.totalPaise,
        paidPaise: bill.paidPaise,
        paymentMethod: input.paymentMethod,
        source: input.source ?? "manual",
        ...at,
      })
      .returning();
    await tx.insert(saleItems).values(
      items.map((i, n) => ({
        saleId: sale.id,
        productId: i.product.id,
        quantity: i.quantity,
        unitPricePaise: i.unitPricePaise,
        totalPaise: bill.lines[n].totalPaise,
        costPricePaise: i.product.purchasePricePaise,
      })),
    );
    const remaining: Record<string, number> = {};
    for (const i of items) {
      remaining[i.product.id] = await moveStock(tx, {
        productId: i.product.id,
        change: -i.quantity,
        reason: "sale",
        referenceId: sale.id,
        at: input.at,
      });
    }
    let balancePaise: number | null = null;
    if (bill.outstandingPaise > 0 && customerId) {
      await tx.insert(customerLedger).values({
        customerId,
        type: "credit_sale",
        amountPaise: bill.outstandingPaise,
        referenceId: sale.id,
        description: `Bill of ${items.length} item${items.length === 1 ? "" : "s"} on credit`,
        ...at,
      });
      balancePaise = await getCustomerBalance(tx, customerId);
    }
    return { sale, totalPaise: bill.totalPaise, outstandingPaise: bill.outstandingPaise, remainingStock: remaining, balancePaise };
  });
}

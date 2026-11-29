import { and, eq, inArray, sql } from "drizzle-orm";
import { schema, type Executor } from "@/lib/db";
import { lineTotalPaise, roundQty } from "@/lib/money";
import { normalizeMobile } from "@/lib/phone";
import { addCustomer, getCustomerBalance } from "@/lib/services/customers";
import { ServiceError, assertPositiveQty } from "@/lib/services/errors";
import { moveStock } from "@/lib/services/inventory";
import { clockNow } from "@/lib/time";

const { sales, saleItems, products, customers, customerLedger, inventoryMovements } = schema;

export type SaleInput = {
  customerId?: string | null;
  items: { productId: string; quantity: number; unitPricePaise?: number }[];
  paymentMethod: "cash" | "upi" | "credit" | "mixed";
  /** Only for "mixed" (part paid now, rest on credit). Cash/UPI are fully paid; credit is unpaid. */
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
 * deductions and, for anything unpaid, a credit ledger entry. All of it or none of it.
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
      if (!product.isActive) throw new ServiceError("inactive", "{name} is no longer sold.", { name: product.name });
      // A product with no selling price yet must be priced on its first sale; that price is then saved.
      const unpriced = product.sellingPricePaise === 0;
      if (unpriced && !(i.unitPricePaise && i.unitPricePaise > 0)) throw new ServiceError("invalid", "Enter the selling price of {name}.", { name: product.name });
      return { product, unpriced, quantity: roundQty(i.quantity), unitPricePaise: i.unitPricePaise ?? product.sellingPricePaise };
    });
    for (const i of items) {
      if (!i.unpriced) continue;
      await tx.update(products).set({ sellingPricePaise: i.unitPricePaise }).where(eq(products.id, i.product.id));
      i.unpriced = false; // later lines of the same product are one-off overrides
    }

    const bill = priceBill(items, input.paymentMethod, input.paidPaise);
    const customerId = input.customerId ?? null;
    if (bill.outstandingPaise > 0) {
      if (!customerId) throw new ServiceError("invalid", "Credit needs a customer. Who is buying?");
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

export type CounterSaleInput = Omit<SaleInput, "customerId"> & {
  /** An existing customer... */
  customerId?: string | null;
  /** ...or a new one: name and mobile are both required for anything left on credit. */
  newCustomer?: { name: string; phone: string };
  /** A mobile number for an existing customer who has none on file yet. */
  customerPhone?: string;
};

/**
 * The counter's "save bill": a cash/UPI sale needs no customer; anything on credit needs the
 * customer's name AND mobile number (new or existing), so there is always someone to call for the money.
 * Customer, phone and sale are saved in one transaction.
 */
export async function recordCounterSale(ex: Executor, input: CounterSaleInput) {
  // "Part credit" always leaves someone owing, so it needs the same customer details as full credit.
  const onCredit = input.paymentMethod === "credit" || input.paymentMethod === "mixed";
  return ex.transaction(async (tx) => {
    let customerId = input.customerId ?? null;
    if (onCredit) {
      if (input.newCustomer) {
        const name = input.newCustomer.name.trim();
        const phone = normalizeMobile(input.newCustomer.phone);
        if (!name) throw new ServiceError("invalid", "Enter the customer's name for a credit sale.");
        if (!phone) throw new ServiceError("invalid", "Enter a valid 10-digit mobile number for a credit sale.");
        customerId = (await addCustomer(tx, { name, phone })).id;
      } else {
        if (!customerId) throw new ServiceError("invalid", "Choose a customer for credit sales.");
        const [c] = await tx.select({ id: customers.id, phone: customers.phone }).from(customers).where(eq(customers.id, customerId));
        if (!c) throw new ServiceError("not_found", "Customer not found.");
        if (!c.phone) {
          const phone = normalizeMobile(input.customerPhone);
          if (!phone) throw new ServiceError("invalid", "This customer has no mobile number yet. Enter a valid 10-digit mobile number.");
          await tx.update(customers).set({ phone }).where(eq(customers.id, customerId));
        }
      }
    }
    return recordSale(tx, { ...input, customerId });
  });
}

/**
 * Undoes a bill entered by mistake, as if it was never made: its items go back on the shelf,
 * any udhar it added leaves the customer's khata, and the money it brought in leaves the books.
 */
export async function cancelSale(ex: Executor, saleId: string) {
  return ex.transaction(async (tx) => {
    const [sale] = await tx.select().from(sales).where(eq(sales.id, saleId)).for("update");
    if (!sale) throw new ServiceError("not_found", "This bill was not found. It may already be cancelled.");
    const before = sale.customerId ? await getCustomerBalance(tx, sale.customerId) : 0;
    const moves = await tx
      .select({ productId: inventoryMovements.productId, change: inventoryMovements.changeQty })
      .from(inventoryMovements)
      .where(and(eq(inventoryMovements.reason, "sale"), eq(inventoryMovements.referenceId, saleId)));
    for (const m of moves) {
      await tx
        .update(products)
        .set({ quantity: sql`${products.quantity} - ${m.change}`, updatedAt: clockNow() })
        .where(eq(products.id, m.productId));
    }
    await tx.delete(inventoryMovements).where(and(eq(inventoryMovements.reason, "sale"), eq(inventoryMovements.referenceId, saleId)));
    await tx.delete(customerLedger).where(and(eq(customerLedger.type, "credit_sale"), eq(customerLedger.referenceId, saleId)));
    await tx.delete(sales).where(eq(sales.id, saleId));
    if (sale.customerId && (await getCustomerBalance(tx, sale.customerId)) < Math.min(0, before)) {
      throw new ServiceError("invalid", "The customer has paid since this bill, so cancelling it would leave them in advance. Remove that payment first if it was also wrong.");
    }
    return { totalPaise: sale.totalPaise, customerId: sale.customerId, items: moves.length };
  });
}

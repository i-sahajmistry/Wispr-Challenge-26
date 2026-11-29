import { and, eq, ne, sql } from "drizzle-orm";
import { schema, type Executor, type Tx } from "@/lib/db";
import { roundQty } from "@/lib/money";
import { ServiceError, assertPositivePaise, assertPositiveQty } from "@/lib/services/errors";
import { clockNow } from "@/lib/time";

const { products, inventoryMovements } = schema;
type Unit = (typeof schema.unitEnum.enumValues)[number];

export type NewProduct = {
  name: string;
  category: string;
  unit: Unit;
  purchasePricePaise: number;
  sellingPricePaise: number;
  openingQty?: number;
  minStock?: number;
  aliases?: string[];
  supplierId?: string | null;
  packSize?: number;
  shelfLifeDays?: number | null;
  essential?: boolean;
  /** Onboarding only: the selling price (0) is set later, on the first sale. */
  allowUnpriced?: boolean;
};

/** Two active products with the same name would make voice entries ambiguous. */
async function assertNameFree(ex: Executor, name: string, exceptId?: string) {
  const [clash] = await ex
    .select({ id: products.id })
    .from(products)
    .where(and(eq(products.isActive, true), sql`lower(${products.name}) = lower(${name})`, exceptId ? ne(products.id, exceptId) : undefined));
  if (clash) throw new ServiceError("invalid", `${name} is already in your stock list.`);
}

const cleanAliases = (aliases: string[] | undefined) =>
  Array.from(new Set((aliases ?? []).map((a) => a.trim()).filter(Boolean))).slice(0, 20);

export async function addProduct(ex: Executor, input: NewProduct) {
  const name = input.name.trim();
  if (!name) throw new ServiceError("invalid", "Product name is required.");
  await assertNameFree(ex, name);
  if (!(input.allowUnpriced && input.sellingPricePaise === 0)) assertPositivePaise(input.sellingPricePaise, "Selling price");
  assertPositivePaise(input.purchasePricePaise, "Purchase price");
  const openingQty = roundQty(input.openingQty ?? 0);
  if (openingQty < 0) throw new ServiceError("invalid", "Opening stock cannot be negative.");

  return ex.transaction(async (tx) => {
    const [product] = await tx
      .insert(products)
      .values({
        name,
        category: input.category,
        unit: input.unit,
        purchasePricePaise: input.purchasePricePaise,
        sellingPricePaise: input.sellingPricePaise,
        // ponytail: no reorder level given -> 30% of opening stock; the owner can change it later.
        minStock: input.minStock || roundQty(openingQty * 0.3),
        aliases: cleanAliases(input.aliases),
        supplierId: input.supplierId ?? null,
        packSize: input.packSize ?? 1,
        shelfLifeDays: input.shelfLifeDays ?? null,
        essential: input.essential ?? false,
      })
      .returning();
    if (openingQty > 0) await moveStock(tx, { productId: product.id, change: openingQty, reason: "opening" });
    return { ...product, quantity: openingQty };
  });
}

/**
 * The only way stock changes: writes a movement and updates the cached quantity together.
 * Call inside a transaction. Refuses to go below zero.
 */
export async function moveStock(
  tx: Tx,
  m: { productId: string; change: number; reason: "opening" | "sale" | "purchase" | "adjustment"; referenceId?: string; note?: string; at?: Date },
) {
  const change = roundQty(m.change);
  const [row] = await tx
    .update(products)
    .set({ quantity: sql`${products.quantity} + ${change}`, updatedAt: m.at ?? clockNow() })
    .where(eq(products.id, m.productId))
    .returning({ quantity: products.quantity, name: products.name, unit: products.unit });
  if (!row) throw new ServiceError("not_found", "Product not found.");
  if (row.quantity < 0) {
    throw new ServiceError("insufficient_stock", "Only {available} {unit} of {name} in stock.", {
      available: roundQty(row.quantity - change),
      unit: row.unit,
      name: row.name,
    });
  }
  await tx.insert(inventoryMovements).values({
    productId: m.productId,
    changeQty: change,
    reason: m.reason,
    referenceId: m.referenceId,
    note: m.note,
    ...(m.at ? { createdAt: m.at } : {}),
  });
  return roundQty(row.quantity);
}

/** "Add 10 kg sugar to stock" (stock received outside a recorded purchase). */
export async function addStock(ex: Executor, input: { productId: string; quantity: number; note?: string }) {
  assertPositiveQty(input.quantity);
  return ex.transaction((tx) =>
    moveStock(tx, { productId: input.productId, change: input.quantity, reason: "adjustment", note: input.note ?? "Stock added" }),
  );
}

/** "Reduce milk by 2 litres" (damage, own use, counting correction). */
export async function reduceStock(ex: Executor, input: { productId: string; quantity: number; note?: string }) {
  assertPositiveQty(input.quantity);
  return ex.transaction((tx) =>
    moveStock(tx, { productId: input.productId, change: -input.quantity, reason: "adjustment", note: input.note ?? "Stock reduced" }),
  );
}

/** "Maggi is actually 10": set stock to a counted quantity (writes the difference as an adjustment). */
export async function setStock(ex: Executor, input: { productId: string; quantity: number; note?: string }) {
  const target = roundQty(input.quantity);
  if (!Number.isFinite(target) || target < 0) throw new ServiceError("invalid", "Stock cannot be negative.");
  return ex.transaction(async (tx) => {
    const [row] = await tx.select({ quantity: products.quantity }).from(products).where(eq(products.id, input.productId)).for("update");
    if (!row) throw new ServiceError("not_found", "Product not found.");
    const change = roundQty(target - row.quantity);
    if (change === 0) return target;
    return moveStock(tx, { productId: input.productId, change, reason: "adjustment", note: input.note ?? "Stock counted" });
  });
}

export type ProductChanges = {
  name?: string;
  category?: string;
  aliases?: string[];
  purchasePricePaise?: number;
  sellingPricePaise?: number;
  minStock?: number;
};

/**
 * Edits a product's details. Price changes apply to new bills only: each past bill keeps the
 * price and cost it was made at, so earlier profit doesn't change.
 */
export async function updateProduct(ex: Executor, productId: string, changes: ProductChanges) {
  const set: Partial<typeof products.$inferInsert> = { updatedAt: clockNow() };
  if (changes.name !== undefined) {
    const name = changes.name.trim();
    if (!name) throw new ServiceError("invalid", "Product name is required.");
    await assertNameFree(ex, name, productId);
    set.name = name;
  }
  if (changes.category !== undefined) set.category = changes.category.trim() || "Other";
  if (changes.aliases !== undefined) set.aliases = cleanAliases(changes.aliases);
  if (changes.sellingPricePaise !== undefined) {
    assertPositivePaise(changes.sellingPricePaise, "Selling price");
    set.sellingPricePaise = changes.sellingPricePaise;
  }
  if (changes.purchasePricePaise !== undefined) {
    assertPositivePaise(changes.purchasePricePaise, "Buying price");
    set.purchasePricePaise = changes.purchasePricePaise;
  }
  if (changes.minStock !== undefined) {
    const min = roundQty(changes.minStock);
    if (!Number.isFinite(min) || min < 0) throw new ServiceError("invalid", "Reorder level cannot be negative.");
    set.minStock = min;
  }
  const [row] = await ex.update(products).set(set).where(and(eq(products.id, productId), eq(products.isActive, true))).returning();
  if (!row) throw new ServiceError("not_found", "Product not found.");
  return row;
}

/**
 * Stops selling a product. It leaves the stock list and voice entries, but stays in old bills
 * and reports, so nothing already recorded changes.
 */
export async function removeProduct(ex: Executor, productId: string) {
  const [row] = await ex
    .update(products)
    .set({ isActive: false, updatedAt: clockNow() })
    .where(and(eq(products.id, productId), eq(products.isActive, true)))
    .returning({ name: products.name });
  if (!row) throw new ServiceError("not_found", "Product not found.");
  return row;
}

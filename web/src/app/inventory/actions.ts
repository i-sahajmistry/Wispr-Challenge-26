"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { addProduct, removeProduct, setStock, updateProduct } from "@/lib/services/inventory";
import { ServiceError } from "@/lib/services/errors";

// Typed changes to the stock list, for when speaking isn't convenient.

export type ActionResult = { ok: true; message: string } | { ok: false; error: string };

const rupees = z.coerce.number().finite().positive().max(1_000_000);
const qty = z.coerce.number().finite().min(0).max(100_000);
const words = z.string().trim().max(80);
const aliasList = z
  .string()
  .max(400)
  .transform((s) => s.split(",").map((a) => a.trim()).filter(Boolean));

const ProductFields = z.object({
  name: words.min(1, "Product name is required."),
  category: words,
  aliases: aliasList,
  sellingPrice: rupees,
  buyingPrice: rupees,
  minStock: qty,
});

const NewProductFields = ProductFields.extend({
  unit: z.enum(schema.unitEnum.enumValues),
  stock: qty,
});

const toPaise = (r: number) => Math.round(r * 100);
const id = z.string().uuid();

async function run(work: () => Promise<string>): Promise<ActionResult> {
  try {
    const message = await work();
    revalidatePath("/", "layout");
    return { ok: true, message };
  } catch (error) {
    if (error instanceof ServiceError) return { ok: false, error: error.message };
    if (error instanceof z.ZodError) return { ok: false, error: error.issues[0]?.message ?? "Please check the details." };
    console.error("stock change failed:", error instanceof Error ? error.message : error);
    return { ok: false, error: "Could not save. Please try again." };
  }
}

const fields = (form: FormData) => Object.fromEntries(form.entries());

export async function createProduct(form: FormData): Promise<ActionResult> {
  return run(async () => {
    const f = NewProductFields.parse(fields(form));
    const db = await getDb();
    const p = await addProduct(db, {
      name: f.name,
      category: f.category || "Other",
      unit: f.unit,
      aliases: f.aliases,
      sellingPricePaise: toPaise(f.sellingPrice),
      purchasePricePaise: toPaise(f.buyingPrice),
      minStock: f.minStock,
      openingQty: f.stock,
    });
    return `${p.name} added.`;
  });
}

export async function editProduct(productId: string, form: FormData): Promise<ActionResult> {
  return run(async () => {
    const pid = id.parse(productId);
    const f = ProductFields.extend({ stock: qty }).parse(fields(form));
    const db = await getDb();
    const p = await db.transaction(async (tx) => {
      const row = await updateProduct(tx, pid, {
        name: f.name,
        category: f.category,
        aliases: f.aliases,
        sellingPricePaise: toPaise(f.sellingPrice),
        purchasePricePaise: toPaise(f.buyingPrice),
        minStock: f.minStock,
      });
      // A changed count is written as a stock correction, like "Maggi asal mein 30 hai".
      await setStock(tx, { productId: pid, quantity: f.stock, note: "Stock counted (typed)" });
      return row;
    });
    return `${p.name} saved.`;
  });
}

export async function deleteProduct(productId: string): Promise<ActionResult> {
  return run(async () => {
    const db = await getDb();
    const p = await removeProduct(db, id.parse(productId));
    return `${p.name} removed from your stock list.`;
  });
}

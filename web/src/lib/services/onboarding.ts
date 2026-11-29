import { z } from "zod";
import { schema, type DB } from "@/lib/db";
import { wipeDatabase } from "@/lib/db/seed";
import { rupeesToPaise } from "@/lib/money";
import { ServiceError } from "@/lib/services/errors";
import { addProduct } from "@/lib/services/inventory";
import { addMonths, istDate } from "@/lib/time";

type Unit = (typeof schema.unitEnum.enumValues)[number];
type Kind = (typeof schema.obligationKindEnum.enumValues)[number];

/** What the setup screen may send (validated again on the server before anything is saved). */
const money = z.number().finite().min(0).max(10_000_000);
const text = (max: number) => z.string().trim().max(max);

export const onboardSchema = z.object({
  store: z.object({ name: text(80).min(1, "Enter the shop name."), city: text(60).min(1, "Enter the city."), phone: text(20).optional() }),
  suppliers: z.array(z.object({ key: text(20), name: text(80), phone: text(20).optional(), creditDays: z.number().int().min(0).max(120) })).max(30),
  products: z
    .array(
      z.object({
        name: text(80).min(1),
        category: text(40).min(1),
        unit: z.enum(["kg", "litre", "packet", "piece", "bottle", "dozen"]),
        buy: money,
        sell: money,
        qty: money,
        min: money,
        supplierKey: text(20).optional(),
        packSize: z.number().positive().max(10_000).optional(),
        shelfLifeDays: z.number().int().positive().max(3650).nullable().optional(),
        essential: z.boolean().optional(),
        aliases: z.array(text(40)).max(20).optional(),
      }),
    )
    .min(1, "Pick at least one product for your shop.")
    .max(500),
  cash: z.object({ drawer: money, bank: money }),
  fixedCosts: z
    .array(z.object({ kind: z.enum(["rent", "salary", "electricity", "loan", "other"]), title: text(60), amount: money, day: z.number().int().min(1).max(31), dueOn: z.string().optional() }))
    .max(20),
});

/** Everything needed to open a shop; prices and amounts are in rupees (the form's language). */
export type OnboardInput = {
  store: { name: string; city: string; phone?: string };
  suppliers: { key: string; name: string; phone?: string; creditDays: number }[];
  products: {
    name: string;
    category: string;
    unit: Unit;
    buy: number;
    sell: number;
    qty: number;
    min: number;
    supplierKey?: string;
    packSize?: number;
    shelfLifeDays?: number | null;
    essential?: boolean;
    aliases?: string[];
  }[];
  cash: { drawer: number; bank: number };
  fixedCosts: { kind: Kind; title: string; amount: number; day: number; dueOn?: string }[];
};

/** Next date (YYYY-MM-DD) on or after today that falls on `day` of a month (clamped to 28). */
export function nextDueDate(day: number, today = istDate()): string {
  const d = String(Math.min(Math.max(Math.floor(day) || 1, 1), 28)).padStart(2, "0");
  const here = `${today.slice(0, 7)}-${d}`;
  return here >= today ? here : addMonths(here, 1);
}

/**
 * Replaces whatever is in the database with a brand-new shop: store, suppliers, catalogue with
 * opening stock, opening drawer/bank balances and monthly fixed costs. Starts with no sales, so
 * the books are empty until the owner records the first bill.
 */
export async function createShop(db: DB, input: OnboardInput) {
  const name = input.store.name.trim();
  if (!name) throw new ServiceError("invalid", "Shop name is required.");
  if (!input.store.city.trim()) throw new ServiceError("invalid", "City is required.");
  if (input.products.length === 0) throw new ServiceError("invalid", "Pick at least one product for your shop.");
  for (const p of input.products) {
    if (!(p.buy > 0) || !(p.sell > 0)) throw new ServiceError("invalid", `${p.name}: buying and selling price must be more than zero.`);
    if (p.qty < 0 || p.min < 0) throw new ServiceError("invalid", `${p.name}: stock cannot be negative.`);
  }
  if (input.cash.drawer < 0 || input.cash.bank < 0) throw new ServiceError("invalid", "Opening cash cannot be negative.");

  // One transaction: if anything below fails, the old data is still there (TRUNCATE is transactional).
  return db.transaction(async (tx) => {
    await wipeDatabase(tx);
    await tx.insert(schema.stores).values({ name, city: input.store.city.trim(), phone: input.store.phone?.trim() || null });

    const supplierIds = new Map<string, string>();
    for (const s of input.suppliers.filter((s) => s.name.trim())) {
      const [row] = await tx
        .insert(schema.suppliers)
        .values({ name: s.name.trim(), phone: s.phone?.trim() || null, creditDays: Math.max(0, Math.floor(s.creditDays) || 0) })
        .returning({ id: schema.suppliers.id });
      supplierIds.set(s.key, row.id);
    }

    for (const p of input.products) {
      await addProduct(tx, {
        name: p.name,
        category: p.category,
        unit: p.unit,
        purchasePricePaise: rupeesToPaise(p.buy),
        sellingPricePaise: rupeesToPaise(p.sell),
        openingQty: p.qty,
        minStock: p.min,
        supplierId: (p.supplierKey && supplierIds.get(p.supplierKey)) || null,
        packSize: p.packSize && p.packSize > 0 ? p.packSize : 1,
        shelfLifeDays: p.shelfLifeDays ?? null,
        essential: p.essential ?? false,
        aliases: p.aliases ?? [],
      });
    }

    const opening = [
      { account: "cash" as const, amount: input.cash.drawer, note: "Opening cash in the drawer" },
      { account: "bank" as const, amount: input.cash.bank, note: "Opening bank / UPI balance" },
    ].filter((c) => c.amount > 0);
    if (opening.length) {
      await tx.insert(schema.cashEntries).values(
        opening.map((c) => ({ account: c.account, kind: "opening" as const, amountPaise: rupeesToPaise(c.amount), note: c.note })),
      );
    }

    const costs = input.fixedCosts.filter((c) => c.amount > 0 && c.title.trim());
    if (costs.length) {
      await tx.insert(schema.obligations).values(
        costs.map((c) => ({ kind: c.kind, title: c.title.trim(), amountPaise: rupeesToPaise(c.amount), nextDueOn: c.dueOn && /^\d{4}-\d{2}-\d{2}$/.test(c.dueOn) && c.dueOn >= istDate() && Number(c.dueOn.slice(8)) <= 28 ? c.dueOn : nextDueDate(c.day), recurrence: "monthly" as const })),
      );
    }
    return { products: input.products.length, suppliers: supplierIds.size };
  });
}

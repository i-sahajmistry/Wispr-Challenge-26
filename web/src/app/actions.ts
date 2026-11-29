"use server";

// Every write the screens make goes through here: one server action per user task, each a thin
// wrapper over the tested services in lib/services (which run in one transaction and refuse bad
// input). Errors a person can fix come back as { ok: false, error }, never as a crash page.
import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/lib/db";
import { resetDatabase } from "@/lib/db/seed";
import { LOCALE_COOKIE, isLocale, type Locale } from "@/lib/i18n/core";
import { getI18n } from "@/lib/i18n/server";
import { rupeesToPaise } from "@/lib/money";
import { addCustomer, recordPayment } from "@/lib/services/customers";
import { payObligation, recordCashEntry, recordSupplierPayment, recordTransfer } from "@/lib/services/cash";
import { recordExpense } from "@/lib/services/expenses";
import { ServiceError } from "@/lib/services/errors";
import { addProduct, setStock } from "@/lib/services/inventory";
import { createShop, type OnboardInput } from "@/lib/services/onboarding";
import { recordPurchase } from "@/lib/services/purchases";
import { recordCounterSale } from "@/lib/services/sales";
import { normalizeMobile } from "@/lib/phone";
import { clockNow } from "@/lib/time";

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

async function run<T extends object>(fn: (db: Awaited<ReturnType<typeof getDb>>) => Promise<T>): Promise<Result<T>> {
  try {
    const data = await fn(await getDb());
    revalidatePath("/", "layout"); // every page reads the same books
    return { ok: true, ...data };
  } catch (error) {
    const { t } = await getI18n();
    const vars = Object.fromEntries(Object.entries(error instanceof ServiceError ? error.details : {}).filter(([, v]) => typeof v === "string" || typeof v === "number")) as Record<string, string | number>;
    if (error instanceof ServiceError) return { ok: false, error: t(error.template, vars) };
    console.error("action failed:", error);
    return { ok: false, error: t("Something went wrong. Nothing was saved, please try again.") };
  }
}

const paise = (rupees: number) => rupeesToPaise(Number(rupees) || 0);

/** A counter sale: the POS screen. */
export async function sellAction(input: {
  items: { productId: string; quantity: number; /** Needed for a product with no selling price yet; it is then saved as its price. */ unitPriceRupees?: number }[];
  method: "cash" | "upi" | "credit" | "mixed";
  customerId?: string | null;
  /** A customer made up at the counter (credit sales need both name and mobile). */
  newCustomer?: { name: string; phone: string };
  /** Mobile for an existing customer who has none yet. */
  customerPhone?: string;
  paidRupees?: number;
}) {
  return run(async (db) => {
    const r = await recordCounterSale(db, {
      items: input.items.map((i) => ({ productId: i.productId, quantity: i.quantity, unitPricePaise: i.unitPriceRupees ? paise(i.unitPriceRupees) : undefined })),
      paymentMethod: input.method,
      customerId: input.customerId || null,
      newCustomer: input.newCustomer,
      customerPhone: input.customerPhone,
      paidPaise: input.paidRupees === undefined ? undefined : paise(input.paidRupees),
    });
    return { saleId: r.sale.id, totalPaise: r.totalPaise, outstandingPaise: r.outstandingPaise };
  });
}

export async function addProductAction(input: {
  name: string;
  category: string;
  unit: (typeof schema.unitEnum.enumValues)[number];
  buyRupees: number;
  sellRupees: number;
  qty: number;
  minStock?: number;
  supplierId?: string | null;
}) {
  return run(async (db) => {
    const p = await addProduct(db, {
      name: input.name,
      category: input.category.trim() || "Other",
      unit: input.unit,
      purchasePricePaise: paise(input.buyRupees),
      sellingPricePaise: paise(input.sellRupees),
      openingQty: input.qty,
      minStock: input.minStock,
      supplierId: input.supplierId || null,
    });
    return { productId: p.id };
  });
}

/** Goods arrived: books a purchase (so the supplier's bill and due date are tracked) when the product has a supplier. */
export async function receiveStockAction(input: { productId: string; quantity: number; buyRupees?: number; paidRupees?: number }) {
  return run(async (db) => {
    const [p] = await db.select({ supplierId: schema.products.supplierId, cost: schema.products.purchasePricePaise }).from(schema.products).where(eq(schema.products.id, input.productId));
    if (!p) throw new ServiceError("not_found", "Product not found.");
    if (!p.supplierId) throw new ServiceError("invalid", "Choose a supplier for this product first, so the bill can be tracked.");
    const unitCostPaise = input.buyRupees ? paise(input.buyRupees) : undefined;
    const r = await recordPurchase(db, {
      supplierId: p.supplierId,
      items: [{ productId: input.productId, quantity: input.quantity, unitCostPaise }],
      paidPaise: input.paidRupees === undefined ? undefined : paise(input.paidRupees),
      updateCost: unitCostPaise !== undefined,
    });
    return { totalPaise: r.totalPaise, paidPaise: r.paidPaise };
  });
}

/** Physical count: stock becomes exactly this number, the difference is logged as an adjustment. */
export async function countStockAction(input: { productId: string; quantity: number }) {
  return run(async (db) => ({ quantity: await setStock(db, { productId: input.productId, quantity: input.quantity, note: "Stock counted" }) }));
}

export async function setPriceAction(input: { productId: string; sellRupees: number; buyRupees: number }) {
  return run(async (db) => {
    if (!(input.sellRupees > 0) || !(input.buyRupees > 0)) throw new ServiceError("invalid", "Prices must be more than zero.");
    await db
      .update(schema.products)
      .set({ sellingPricePaise: paise(input.sellRupees), purchasePricePaise: paise(input.buyRupees), updatedAt: clockNow() })
      .where(eq(schema.products.id, input.productId));
    return {};
  });
}

export async function addCustomerAction(input: { name: string; phone?: string }) {
  return run(async (db) => {
    const phone = normalizeMobile(input.phone);
    if (!phone) throw new ServiceError("invalid", "Enter a valid 10-digit mobile number.");
    return { customerId: (await addCustomer(db, { name: input.name, phone })).id };
  });
}

export async function collectPaymentAction(input: { customerId: string; rupees: number; method: "cash" | "upi"; allowAdvance?: boolean }) {
  return run(async (db) => {
    const r = await recordPayment(db, { customerId: input.customerId, amountPaise: paise(input.rupees), method: input.method, allowAdvance: input.allowAdvance });
    return { balancePaise: r.balancePaise };
  });
}

/**
 * End of day: the owner counts the galla. A difference from the books is written down as an
 * adjustment (so tomorrow starts true), then optional cash to the bank and to the owner's pocket.
 */
export async function closeDayAction(input: { expectedPaise: number; countedRupees: number; depositRupees: number; withdrawRupees: number }) {
  return run(async (db) => {
    const diff = paise(input.countedRupees) - input.expectedPaise;
    await db.transaction(async (tx) => {
      if (diff !== 0) await recordCashEntry(tx, { account: "cash", kind: "other", amountPaise: diff, note: diff > 0 ? "Day close: cash over" : "Day close: cash short" });
      if (input.depositRupees > 0) await recordTransfer(tx, { from: "cash", amountPaise: paise(input.depositRupees), note: "Day close: deposited to bank" });
      if (input.withdrawRupees > 0) await recordCashEntry(tx, { account: "cash", kind: "owner_withdrawal", amountPaise: -paise(input.withdrawRupees), note: "Day close: owner took" });
    });
    return { diffPaise: diff };
  });
}

/** Onboarding: replaces the current books with a brand-new shop (asked for explicitly in the UI). */
export async function onboardAction(input: OnboardInput) {
  return run(async (db) => createShop(db, input));
}

/** Back to the realistic demo shop (Gupta Store). */
export async function loadDemoAction() {
  return run(async (db) => {
    const r = await resetDatabase(db);
    return { sales: r.sales };
  });
}

/** Language switch: remembered for a year in a cookie, read by every screen on the server. */
export async function setLocaleAction(locale: Locale) {
  if (!isLocale(locale)) return;
  (await cookies()).set(LOCALE_COOKIE, locale, { path: "/", maxAge: 31_536_000, sameSite: "lax" });
  revalidatePath("/", "layout");
}

export async function addExpenseAction(input: { category: (typeof schema.expenseCategoryEnum.enumValues)[number]; rupees: number; method: "cash" | "upi"; note?: string }) {
  return run(async (db) => {
    const e = await recordExpense(db, { category: input.category, amountPaise: paise(input.rupees), method: input.method, description: input.note?.trim() || undefined });
    return { expenseId: e.id };
  });
}

/** Pay a fixed monthly cost (rent, salary, electricity…): it becomes an expense and moves to next month. */
export async function payObligationAction(input: { obligationId: string; method: "cash" | "upi" }) {
  return run(async (db) => {
    const r = await payObligation(db, { obligationId: input.obligationId, method: input.method });
    return { nextDueOn: r.nextDueOn };
  });
}

/** Pay a supplier (settles their oldest bills first). */
export async function paySupplierAction(input: { supplierId: string; rupees: number; method: "cash" | "upi" }) {
  return run(async (db) => {
    const r = await recordSupplierPayment(db, { supplierId: input.supplierId, amountPaise: paise(input.rupees), method: input.method });
    return { stillOwedPaise: r.stillOwedPaise };
  });
}

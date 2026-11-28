"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { formatINR } from "@/lib/money";
import { assertCanPay } from "@/lib/payCheck";
import { recordSupplierPayment } from "@/lib/services/cash";
import { ServiceError } from "@/lib/services/errors";
import { cancelPurchase, removeSupplierPayment, setBillDueDate, supplierBalance } from "@/lib/services/suppliers";
import { istDate, istDayStart } from "@/lib/time";

// Typed supplier entries: a payment (today or earlier, or ahead as advance), moving a bill's due
// date, and taking back a payment or delivery entered by mistake.

export type ActionResult = { ok: true; message: string } | { ok: false; error: string };

const id = z.string().uuid();
const amount = z.coerce.number().finite().positive("Amount must be more than zero.").max(10_000_000);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a valid date.");
const toPaise = (r: number) => Math.round(r * 100);

async function run(work: () => Promise<string>): Promise<ActionResult> {
  try {
    const message = await work();
    revalidatePath("/", "layout");
    return { ok: true, message };
  } catch (error) {
    if (error instanceof ServiceError) return { ok: false, error: error.message };
    if (error instanceof z.ZodError) return { ok: false, error: error.issues[0]?.message ?? "Please check the details." };
    console.error("supplier change failed:", error instanceof Error ? error.message : error);
    return { ok: false, error: "Could not save. Please try again." };
  }
}

/** When a payment was made: now for today, else midday of the day picked. */
function paidAt(on: string | undefined): Date | undefined {
  if (!on || on === istDate(new Date())) return undefined;
  if (on > istDate(new Date())) throw new ServiceError("invalid", "The payment date can't be in the future.");
  return new Date(istDayStart(on).getTime() + 12 * 3_600_000);
}

export async function paySupplier(supplierId: string, form: FormData): Promise<ActionResult> {
  return run(async () => {
    const f = z
      .object({ amount, method: z.enum(["cash", "upi"]), on: day.optional(), advance: z.literal("on").optional() })
      .parse(Object.fromEntries(form.entries()));
    const sid = id.parse(supplierId);
    const amountPaise = toPaise(f.amount);
    const at = paidAt(f.on);
    const db = await getDb();
    const { owedPaise } = await supplierBalance(db, sid);
    if (amountPaise > owedPaise && f.advance !== "on") {
      throw new ServiceError("invalid", owedPaise > 0 ? `Only ${formatINR(owedPaise)} is owed. Tick "advance" to pay the rest ahead.` : `Nothing is owed right now. Tick "advance" to pay ahead.`);
    }
    await assertCanPay(amountPaise, f.method, at);
    const r = await recordSupplierPayment(db, { supplierId: sid, amountPaise, method: f.method, source: "manual", at });
    return `${formatINR(amountPaise)} payment saved.${r.advancePaise ? ` ${formatINR(r.advancePaise)} kept as advance.` : ""} ${r.stillOwedPaise > 0 ? `${formatINR(r.stillOwedPaise)} still owed.` : "Nothing owed now."}`;
  });
}

export async function changeDueDate(purchaseId: string, form: FormData): Promise<ActionResult> {
  return run(async () => {
    const f = z.object({ dueOn: day }).parse(Object.fromEntries(form.entries()));
    const db = await getDb();
    await setBillDueDate(db, id.parse(purchaseId), f.dueOn);
    return "Due date changed.";
  });
}

export async function removeSupplierEntry(kind: "payment" | "delivery", entryId: string): Promise<ActionResult> {
  return run(async () => {
    const db = await getDb();
    if (kind === "payment") {
      const r = await removeSupplierPayment(db, id.parse(entryId));
      return `${formatINR(r.amountPaise)} payment removed. ${r.owedPaise > 0 ? `${formatINR(r.owedPaise)} owed now.` : "Nothing owed."}`;
    }
    const r = await cancelPurchase(db, id.parse(entryId));
    return `Delivery of ${formatINR(r.totalPaise)} cancelled; ${r.items} item${r.items === 1 ? "" : "s"} taken off stock.${r.advancePaise ? ` ${formatINR(r.advancePaise)} already paid on it is kept as advance.` : ""}`;
  });
}

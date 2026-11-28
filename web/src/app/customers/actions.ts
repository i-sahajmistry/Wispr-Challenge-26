"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { formatINR } from "@/lib/money";
import { recordCredit, recordPayment, removeLedgerEntry } from "@/lib/services/customers";
import { ServiceError } from "@/lib/services/errors";

// Typed khata entries, and removing one entered by mistake.

export type ActionResult = { ok: true; message: string } | { ok: false; error: string };

const id = z.string().uuid();
const amount = z.coerce.number().finite().positive("Amount must be more than zero.").max(10_000_000);
const toPaise = (r: number) => Math.round(r * 100);

async function run(work: () => Promise<string>): Promise<ActionResult> {
  try {
    const message = await work();
    revalidatePath("/", "layout");
    return { ok: true, message };
  } catch (error) {
    if (error instanceof ServiceError) return { ok: false, error: error.message };
    if (error instanceof z.ZodError) return { ok: false, error: error.issues[0]?.message ?? "Please check the amount." };
    console.error("khata change failed:", error instanceof Error ? error.message : error);
    return { ok: false, error: "Could not save. Please try again." };
  }
}

export async function addPayment(customerId: string, form: FormData): Promise<ActionResult> {
  return run(async () => {
    const f = z
      .object({ amount, method: z.enum(["cash", "upi"]), advance: z.literal("on").optional() })
      .parse(Object.fromEntries(form.entries()));
    const db = await getDb();
    const r = await recordPayment(db, { customerId: id.parse(customerId), amountPaise: toPaise(f.amount), method: f.method, allowAdvance: f.advance === "on" });
    return `${formatINR(toPaise(f.amount))} payment saved. ${r.balancePaise > 0 ? `${formatINR(r.balancePaise)} baaki.` : "Sab chukta."}`;
  });
}

export async function addCredit(customerId: string, form: FormData): Promise<ActionResult> {
  return run(async () => {
    const f = z.object({ amount, note: z.string().trim().max(120).optional() }).parse(Object.fromEntries(form.entries()));
    const db = await getDb();
    const r = await recordCredit(db, { customerId: id.parse(customerId), amountPaise: toPaise(f.amount), note: f.note || undefined, source: "manual" });
    return `${formatINR(toPaise(f.amount))} udhaar likha. Ab ${formatINR(r.balancePaise)} baaki.`;
  });
}

export async function removeEntry(entryId: string): Promise<ActionResult> {
  return run(async () => {
    const db = await getDb();
    const r = await removeLedgerEntry(db, id.parse(entryId));
    const what = r.kind === "bill" ? `Bill cancelled${r.items ? `, ${r.items} item${r.items === 1 ? "" : "s"} back in stock` : ""}` : r.kind === "payment" ? "Payment removed" : "Entry removed";
    return `${what}. Ab ${formatINR(Math.max(r.balancePaise, 0))} baaki.`;
  });
}

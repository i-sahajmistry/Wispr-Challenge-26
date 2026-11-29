"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { resetDatabase } from "@/lib/db/seed";
import { ServiceError } from "@/lib/services/errors";
import { createShop, onboardSchema } from "@/lib/services/onboarding";

export type SetupResult = { ok: true } | { ok: false; error: string };

async function run(work: () => Promise<unknown>): Promise<SetupResult> {
  try {
    await work();
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (error) {
    if (error instanceof ServiceError) return { ok: false, error: error.message };
    if (error instanceof z.ZodError) return { ok: false, error: error.issues[0]?.message ?? "Please check the details." };
    console.error("setup failed:", error instanceof Error ? error.message : error);
    return { ok: false, error: "Could not open the shop. Please try again." };
  }
}

/** Opens a brand-new shop. Replaces whatever is in the books now (the screen asks first). */
export async function openShop(input: unknown): Promise<SetupResult> {
  return run(async () => createShop(await getDb(), onboardSchema.parse(input)));
}

/** Loads the demo shop (Gupta Kirana Store, three months of history). */
export async function loadDemoShop(): Promise<SetupResult> {
  return run(async () => resetDatabase(await getDb()));
}

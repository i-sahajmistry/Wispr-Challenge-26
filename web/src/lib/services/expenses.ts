import { eq } from "drizzle-orm";
import { schema, type Executor } from "@/lib/db";
import { assertPositivePaise, ServiceError } from "@/lib/services/errors";

type Category = (typeof schema.expenseCategoryEnum.enumValues)[number];

export async function recordExpense(
  ex: Executor,
  input: { category: Category; amountPaise: number; description?: string; method?: "cash" | "upi"; source?: "voice" | "manual"; at?: Date },
) {
  assertPositivePaise(input.amountPaise);
  const [expense] = await ex
    .insert(schema.expenses)
    .values({
      category: input.category,
      amountPaise: input.amountPaise,
      description: input.description ?? null,
      method: input.method ?? "cash",
      source: input.source ?? "manual",
      ...(input.at ? { createdAt: input.at } : {}),
    })
    .returning();
  return expense;
}

/** Takes back an expense entered by mistake (the "Undo" button after a voice entry). */
export async function removeExpense(ex: Executor, id: string) {
  const [gone] = await ex.delete(schema.expenses).where(eq(schema.expenses.id, id)).returning();
  if (!gone) throw new ServiceError("not_found", "This expense was not found. It may already be removed.");
  return gone;
}

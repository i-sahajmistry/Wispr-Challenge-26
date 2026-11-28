import { schema, type Executor } from "@/lib/db";
import { assertPositivePaise } from "@/lib/services/errors";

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

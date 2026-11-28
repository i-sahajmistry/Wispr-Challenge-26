import { eq, sql } from "drizzle-orm";
import { schema, type Executor } from "@/lib/db";
import { formatINR } from "@/lib/money";
import { ServiceError, assertPositivePaise } from "@/lib/services/errors";

const { customers, customerLedger, sales } = schema;

export async function addCustomer(ex: Executor, input: { name: string; phone?: string | null; aliases?: string[]; notes?: string | null }) {
  const name = input.name.trim();
  if (!name) throw new ServiceError("invalid", "Customer name is required.");
  const [customer] = await ex
    .insert(customers)
    .values({ name, phone: input.phone ?? null, aliases: input.aliases ?? [], notes: input.notes ?? null })
    .returning();
  return customer;
}

/** Outstanding udhar in paise: the sum of the customer's ledger (positive = they owe the shop). */
export async function getCustomerBalance(ex: Executor, customerId: string): Promise<number> {
  const [row] = await ex
    .select({ balance: sql<string>`coalesce(sum(${customerLedger.amountPaise}), 0)` })
    .from(customerLedger)
    .where(eq(customerLedger.customerId, customerId));
  return Number(row.balance);
}

async function requireCustomer(ex: Executor, customerId: string) {
  const [customer] = await ex.select().from(customers).where(eq(customers.id, customerId));
  if (!customer) throw new ServiceError("not_found", "Customer not found.");
  return customer;
}

/**
 * Lump-sum udhar without item details ("Ramesh ne 500 ka samaan udhaar liya"): a sale with
 * no items, unpaid, plus a ledger entry. It counts as revenue; money collected stays unchanged.
 */
export async function recordCredit(
  ex: Executor,
  input: { customerId: string; amountPaise: number; note?: string; source?: "voice" | "manual"; at?: Date },
) {
  assertPositivePaise(input.amountPaise);
  return ex.transaction(async (tx) => {
    const customer = await requireCustomer(tx, input.customerId);
    const at = input.at ? { createdAt: input.at } : {};
    const [sale] = await tx
      .insert(sales)
      .values({
        customerId: customer.id,
        totalPaise: input.amountPaise,
        paidPaise: 0,
        paymentMethod: "credit",
        hasItems: false,
        note: input.note ?? "Goods on credit",
        source: input.source ?? "manual",
        ...at,
      })
      .returning();
    await tx.insert(customerLedger).values({
      customerId: customer.id,
      type: "credit_sale",
      amountPaise: input.amountPaise,
      referenceId: sale.id,
      description: input.note ?? "Goods on credit",
      ...at,
    });
    return { sale, balancePaise: await getCustomerBalance(tx, customer.id) };
  });
}

/**
 * A customer pays back udhar. Refuses to take more than they owe unless allowAdvance is set
 * (the user explicitly confirmed an advance), per PRD workflow 4.
 */
export async function recordPayment(
  ex: Executor,
  input: { customerId: string; amountPaise: number; method: "cash" | "upi"; allowAdvance?: boolean; note?: string; at?: Date },
) {
  assertPositivePaise(input.amountPaise);
  return ex.transaction(async (tx) => {
    const customer = await requireCustomer(tx, input.customerId);
    const balance = await getCustomerBalance(tx, customer.id);
    if (input.amountPaise > balance && !input.allowAdvance) {
      throw new ServiceError(
        "overpayment",
        `${customer.name} owes only ${formatINR(Math.max(balance, 0))}. Record ${formatINR(input.amountPaise)} as an advance?`,
        { balancePaise: balance },
      );
    }
    const [entry] = await tx
      .insert(customerLedger)
      .values({
        customerId: customer.id,
        type: "repayment",
        amountPaise: -input.amountPaise,
        method: input.method,
        description: input.note ?? (input.method === "upi" ? "Payment received (UPI)" : "Payment received (cash)"),
        ...(input.at ? { createdAt: input.at } : {}),
      })
      .returning();
    return { entry, balancePaise: balance - input.amountPaise };
  });
}

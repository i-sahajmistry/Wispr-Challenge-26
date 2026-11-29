import { sql } from "drizzle-orm";
import { bigint, boolean, date, index, integer, jsonb, numeric, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { clockNow } from "../time";

// Dukaan CFO database (single demo store). Conventions:
// - Money is integer paise (bigint, number mode: exact up to ₹90 trillion).
// - Quantities are numeric(12,3) in the product's unit (kg, litre, packet, piece...).
// - Times are timestamptz (UTC); "today" etc. are computed in Asia/Kolkata.
// - Balances are derived: stock = sum(inventory_movements), udhar = sum(customer_ledger).
//   products.quantity is a cache updated in the same transaction as each movement.
// - Money sits in two places: the cash drawer ("cash") and the bank ("bank", where UPI lands).
//   Their balances are derived from every flow: sales paid, repayments, expenses, supplier
//   payments and cash_entries (opening balance, owner withdrawals, deposits).

const money = (name: string) => bigint(name, { mode: "number" });
const qty = (name: string) => numeric(name, { precision: 12, scale: 3, mode: "number" });
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow().$defaultFn(clockNow);
const id = () => uuid("id").primaryKey().defaultRandom();

export const unitEnum = pgEnum("unit", ["kg", "litre", "packet", "piece", "bottle", "dozen"]);
export const paymentMethodEnum = pgEnum("payment_method", ["cash", "upi", "credit", "mixed"]);
export const sourceEnum = pgEnum("source", ["voice", "manual", "seed"]);
export const movementReasonEnum = pgEnum("movement_reason", ["opening", "sale", "purchase", "adjustment"]);
export const ledgerTypeEnum = pgEnum("ledger_type", ["credit_sale", "repayment", "adjustment"]);
export const expenseCategoryEnum = pgEnum("expense_category", [
  "rent",
  "electricity",
  "salary",
  "transport",
  "delivery",
  "packaging",
  "maintenance",
  "other",
]);
export const reminderTypeEnum = pgEnum("reminder_type", ["customer_payment", "supplier_payment", "stock", "general"]);
export const reminderStatusEnum = pgEnum("reminder_status", ["open", "done"]);
export const actionStatusEnum = pgEnum("action_status", ["pending", "confirmed", "cancelled"]);
/** How money moved: "cash" is the drawer, "upi" is the bank (UPI, bank transfer). */
export const moneyMethodEnum = pgEnum("money_method", ["cash", "upi"]);
export const accountEnum = pgEnum("account", ["cash", "bank"]);
export const cashEntryKindEnum = pgEnum("cash_entry_kind", ["opening", "owner_withdrawal", "deposit", "loan_in", "other"]);
export const obligationKindEnum = pgEnum("obligation_kind", ["rent", "salary", "electricity", "loan", "other"]);
export const recurrenceEnum = pgEnum("recurrence", ["monthly", "once"]);

export const stores = pgTable("stores", {
  id: id(),
  name: text("name").notNull(),
  city: text("city").notNull(),
  phone: text("phone"),
  preferredLanguage: text("preferred_language").notNull().default("hi-IN"),
  createdAt: createdAt(),
});

export const suppliers = pgTable("suppliers", {
  id: id(),
  name: text("name").notNull(),
  phone: text("phone"),
  address: text("address"),
  /** Days after delivery the bill is due (0 = pay on delivery). */
  creditDays: integer("credit_days").notNull().default(0),
  /** Weekdays the supplier delivers, 0 = Sunday … 6 = Saturday. */
  visitDays: integer("visit_days").array().notNull().default(sql`'{0,1,2,3,4,5,6}'::integer[]`),
  createdAt: createdAt(),
});

export const products = pgTable(
  "products",
  {
    id: id(),
    name: text("name").notNull(),
    // Other names people say: Hindi, Hinglish, brand-less ("cheeni", "चीनी", "sugar").
    aliases: text("aliases").array().notNull().default(sql`'{}'::text[]`),
    category: text("category").notNull(),
    unit: unitEnum("unit").notNull(),
    purchasePricePaise: money("purchase_price_paise").notNull(),
    sellingPricePaise: money("selling_price_paise").notNull(),
    quantity: qty("quantity").notNull().default(0),
    minStock: qty("min_stock").notNull().default(0),
    supplierId: uuid("supplier_id").references(() => suppliers.id),
    /** Ordering unit in the product's unit: a 25 kg bag, a carton of 12. */
    packSize: qty("pack_size").notNull().default(1),
    /** Days it stays sellable after delivery; null = keeps for months. */
    shelfLifeDays: integer("shelf_life_days"),
    /** Running out loses customers, not just one sale (milk, atta, rice). */
    essential: boolean("essential").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$defaultFn(clockNow),
  },
  (t) => [index("products_name_idx").on(t.name)],
);

export const customers = pgTable("customers", {
  id: id(),
  name: text("name").notNull(),
  aliases: text("aliases").array().notNull().default(sql`'{}'::text[]`),
  phone: text("phone"),
  notes: text("notes"),
  createdAt: createdAt(),
});

export const sales = pgTable(
  "sales",
  {
    id: id(),
    customerId: uuid("customer_id").references(() => customers.id),
    totalPaise: money("total_paise").notNull(),
    paidPaise: money("paid_paise").notNull(),
    paymentMethod: paymentMethodEnum("payment_method").notNull(),
    // A lump-sum udhar ("Ramesh ne 500 ka samaan udhaar liya") has no items.
    hasItems: boolean("has_items").notNull().default(true),
    note: text("note"),
    source: sourceEnum("source").notNull().default("manual"),
    createdAt: createdAt(),
  },
  (t) => [index("sales_created_idx").on(t.createdAt), index("sales_customer_idx").on(t.customerId)],
);

export const saleItems = pgTable(
  "sale_items",
  {
    id: id(),
    saleId: uuid("sale_id")
      .notNull()
      .references(() => sales.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id),
    quantity: qty("quantity").notNull(),
    unitPricePaise: money("unit_price_paise").notNull(),
    totalPaise: money("total_paise").notNull(),
    // Purchase price at the time of sale, so gross profit survives price changes.
    costPricePaise: money("cost_price_paise").notNull(),
  },
  (t) => [index("sale_items_sale_idx").on(t.saleId), index("sale_items_product_idx").on(t.productId)],
);

export const inventoryMovements = pgTable(
  "inventory_movements",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id),
    changeQty: qty("change_qty").notNull(),
    reason: movementReasonEnum("reason").notNull(),
    referenceId: uuid("reference_id"),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [index("movements_product_idx").on(t.productId)],
);

export const customerLedger = pgTable(
  "customer_ledger",
  {
    id: id(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    type: ledgerTypeEnum("type").notNull(),
    // Positive: customer owes more (credit sale). Negative: customer paid (repayment).
    amountPaise: money("amount_paise").notNull(),
    // How a repayment was paid (cash / upi), so it counts in money collected.
    method: paymentMethodEnum("method"),
    referenceId: uuid("reference_id"),
    description: text("description").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("ledger_customer_idx").on(t.customerId, t.createdAt)],
);

export const expenses = pgTable(
  "expenses",
  {
    id: id(),
    category: expenseCategoryEnum("category").notNull(),
    amountPaise: money("amount_paise").notNull(),
    description: text("description"),
    method: moneyMethodEnum("method").notNull().default("cash"),
    source: sourceEnum("source").notNull().default("manual"),
    createdAt: createdAt(),
  },
  (t) => [index("expenses_created_idx").on(t.createdAt)],
);

export const purchases = pgTable(
  "purchases",
  {
    id: id(),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id),
    totalPaise: money("total_paise").notNull(),
    /** Paid at delivery; the rest is owed until supplier_payments cover it. */
    paidPaise: money("paid_paise").notNull(),
    method: moneyMethodEnum("method").notNull().default("cash"),
    /** When the unpaid part is due (delivery date + the supplier's credit days). */
    dueOn: date("due_on", { mode: "string" }),
    createdAt: createdAt(),
  },
  (t) => [index("purchases_supplier_idx").on(t.supplierId)],
);

export const purchaseItems = pgTable("purchase_items", {
  id: id(),
  purchaseId: uuid("purchase_id")
    .notNull()
    .references(() => purchases.id, { onDelete: "cascade" }),
  productId: uuid("product_id")
    .notNull()
    .references(() => products.id),
  quantity: qty("quantity").notNull(),
  unitCostPaise: money("unit_cost_paise").notNull(),
  totalPaise: money("total_paise").notNull(),
});

export const supplierPayments = pgTable(
  "supplier_payments",
  {
    id: id(),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id),
    /** The delivery this pays for, when known. */
    purchaseId: uuid("purchase_id").references(() => purchases.id),
    amountPaise: money("amount_paise").notNull(),
    method: moneyMethodEnum("method").notNull().default("upi"),
    note: text("note"),
    source: sourceEnum("source").notNull().default("manual"),
    createdAt: createdAt(),
  },
  (t) => [index("supplier_payments_supplier_idx").on(t.supplierId)],
);

/** Fixed payments the shop must make: rent, salary, electricity, loan instalments. */
export const obligations = pgTable("obligations", {
  id: id(),
  kind: obligationKindEnum("kind").notNull(),
  title: text("title").notNull(),
  amountPaise: money("amount_paise").notNull(),
  /** The next date it falls due. Paying a monthly one moves this a month ahead. */
  nextDueOn: date("next_due_on", { mode: "string" }).notNull(),
  recurrence: recurrenceEnum("recurrence").notNull().default("monthly"),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

/** Money moves that are not sales or costs: opening balance, owner withdrawals, deposits. */
export const cashEntries = pgTable(
  "cash_entries",
  {
    id: id(),
    account: accountEnum("account").notNull(),
    kind: cashEntryKindEnum("kind").notNull(),
    /** Positive adds to the account, negative takes from it. */
    amountPaise: money("amount_paise").notNull(),
    note: text("note"),
    source: sourceEnum("source").notNull().default("manual"),
    createdAt: createdAt(),
  },
  (t) => [index("cash_entries_created_idx").on(t.createdAt)],
);

export const reminders = pgTable("reminders", {
  id: id(),
  title: text("title").notNull(),
  description: text("description"),
  type: reminderTypeEnum("type").notNull().default("general"),
  dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
  status: reminderStatusEnum("status").notNull().default("open"),
  createdAt: createdAt(),
});

// The assistant's proposed change, waiting for the user's Confirm. Executing it marks it
// confirmed, so a double tap or a retried request cannot record the same sale twice.
export const pendingActions = pgTable("pending_actions", {
  id: id(),
  intent: text("intent").notNull(),
  payload: jsonb("payload").notNull(),
  status: actionStatusEnum("status").notNull().default("pending"),
  resultId: uuid("result_id"),
  createdAt: createdAt(),
  executedAt: timestamp("executed_at", { withTimezone: true }),
});

export const messages = pgTable("messages", {
  id: id(),
  role: text("role").notNull(), // "user" | "assistant"
  text: text("text").notNull(),
  intent: text("intent"),
  createdAt: createdAt(),
});

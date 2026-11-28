CREATE TYPE "public"."account" AS ENUM('cash', 'bank');--> statement-breakpoint
CREATE TYPE "public"."cash_entry_kind" AS ENUM('opening', 'owner_withdrawal', 'deposit', 'loan_in', 'other');--> statement-breakpoint
CREATE TYPE "public"."money_method" AS ENUM('cash', 'upi');--> statement-breakpoint
CREATE TYPE "public"."obligation_kind" AS ENUM('rent', 'salary', 'electricity', 'loan', 'other');--> statement-breakpoint
CREATE TYPE "public"."recurrence" AS ENUM('monthly', 'once');--> statement-breakpoint
CREATE TABLE "cash_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account" "account" NOT NULL,
	"kind" "cash_entry_kind" NOT NULL,
	"amount_paise" bigint NOT NULL,
	"note" text,
	"source" "source" DEFAULT 'manual' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "obligations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "obligation_kind" NOT NULL,
	"title" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"next_due_on" date NOT NULL,
	"recurrence" "recurrence" DEFAULT 'monthly' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supplier_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"supplier_id" uuid NOT NULL,
	"purchase_id" uuid,
	"amount_paise" bigint NOT NULL,
	"method" "money_method" DEFAULT 'upi' NOT NULL,
	"note" text,
	"source" "source" DEFAULT 'manual' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "method" "money_method" DEFAULT 'cash' NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "pack_size" numeric(12, 3) DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "shelf_life_days" integer;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "essential" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "purchases" ADD COLUMN "method" "money_method" DEFAULT 'cash' NOT NULL;--> statement-breakpoint
ALTER TABLE "purchases" ADD COLUMN "due_on" date;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "credit_days" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "visit_days" integer[] DEFAULT '{0,1,2,3,4,5,6}'::integer[] NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_purchase_id_purchases_id_fk" FOREIGN KEY ("purchase_id") REFERENCES "public"."purchases"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cash_entries_created_idx" ON "cash_entries" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "supplier_payments_supplier_idx" ON "supplier_payments" USING btree ("supplier_id");
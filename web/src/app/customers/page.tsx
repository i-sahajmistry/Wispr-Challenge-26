import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { UsersIcon, WalletIcon } from "@/components/ui/icons";
import { PageTitle, Skeleton, StatCard } from "@/components/ui/kit";
import { getI18n } from "@/lib/i18n/server";
import { formatINR } from "@/lib/format";
import { getCustomers } from "@/lib/queries";
import CustomerList from "./CustomerList";
import { AddCustomer } from "./CustomerForms";
import { clockNow } from "@/lib/time";

export const metadata: Metadata = { title: "Customer Udhar · Dukaan CFO" };

export default function CustomersPage() {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <Suspense
        fallback={
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Skeleton className="h-32" />
              <Skeleton className="h-32" />
            </div>
            <Skeleton className="h-96" />
          </>
        }
      >
        <Customers />
      </Suspense>
    </main>
  );
}

async function Customers() {
  await connection();
  const [{ t }, customers] = await Promise.all([getI18n(), getCustomers()]);
  const owing = customers.filter((c) => c.balancePaise > 0);
  const total = owing.reduce((s, c) => s + c.balancePaise, 0);
  return (
    <>
      <PageTitle title={t("Customer Credit")} subtitle={t("Who owes how much, and since when.")} />
      <section aria-label={t("Credit summary")} className="grid grid-cols-2 gap-3 sm:gap-4 [&>:last-child:nth-child(odd)]:col-span-2 sm:[&>:last-child:nth-child(odd)]:col-span-1 sm:grid-cols-2">
        <StatCard icon={<WalletIcon size={30} />} tone="amber" label={t("Total Credit to Collect")} value={formatINR(total)} note={t("from {n} customers", { n: owing.length })} />
        <StatCard icon={<UsersIcon size={30} />} tone="blue" label={t("Regular Customers")} value={String(customers.length)} note={t("in your ledger")} />
      </section>
      <AddCustomer />
      <CustomerList customers={customers} now={clockNow().toISOString()} />
    </>
  );
}

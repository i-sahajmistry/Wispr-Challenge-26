import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { UsersIcon, WalletIcon } from "@/components/ui/icons";
import { PageTitle, Skeleton, StatCard } from "@/components/ui/kit";
import { formatINR } from "@/lib/format";
import { getCustomers } from "@/lib/queries";
import CustomerList from "./CustomerList";

export const metadata: Metadata = { title: "Customer Udhar · KaamSaathi" };

export default function CustomersPage() {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <PageTitle title="Customer Udhar" subtitle="Kisne kitna dena hai, aur kab se." />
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
  const customers = await getCustomers();
  const owing = customers.filter((c) => c.balancePaise > 0);
  const total = owing.reduce((s, c) => s + c.balancePaise, 0);
  return (
    <>
      <section aria-label="Udhar summary" className="grid gap-4 sm:grid-cols-2">
        <StatCard icon={<WalletIcon size={30} />} tone="amber" label="Total Udhar to Collect" value={formatINR(total)} note={`from ${owing.length} customers`} />
        <StatCard icon={<UsersIcon size={30} />} tone="blue" label="Regular Customers" value={String(customers.length)} note="in your khata" />
      </section>
      <CustomerList customers={customers} now={new Date().toISOString()} />
    </>
  );
}

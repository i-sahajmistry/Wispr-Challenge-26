import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { AlertIcon, BoxIcon, WalletIcon } from "@/components/ui/icons";
import { PageTitle, Skeleton, StatCard } from "@/components/ui/kit";
import { formatINR } from "@/lib/format";
import { getInventory } from "@/lib/queries";
import InventoryList from "./InventoryList";

export const metadata: Metadata = { title: "Stock · KaamSaathi" };

export default function InventoryPage({ searchParams }: PageProps<"/inventory">) {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <PageTitle title="Stock" subtitle="Dukaan mein kya hai, aur kya mangwana hai." />
      <Suspense
        fallback={
          <>
            <div className="grid gap-4 sm:grid-cols-3">
              <Skeleton className="h-32" />
              <Skeleton className="h-32" />
              <Skeleton className="h-32" />
            </div>
            <Skeleton className="h-96" />
          </>
        }
      >
        <Inventory searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Inventory({ searchParams }: { searchParams: PageProps<"/inventory">["searchParams"] }) {
  await connection();
  const [items, params] = await Promise.all([getInventory(), searchParams]);
  const low = items.filter((p) => p.quantity < p.minStock);
  const valuePaise = items.reduce((s, p) => s + Math.round(p.quantity * p.purchasePricePaise), 0);
  return (
    <>
      <section aria-label="Stock summary" className="grid gap-4 sm:grid-cols-3">
        <StatCard icon={<BoxIcon size={30} />} tone="blue" label="Products" value={String(items.length)} note="items you sell" />
        <StatCard icon={<WalletIcon size={30} />} label="Stock Value" value={formatINR(valuePaise)} note="at buying price" />
        <StatCard
          icon={<AlertIcon size={30} />}
          tone={low.length ? "red" : "green"}
          label="Low Stock"
          value={String(low.length)}
          note={low.length ? "need ordering" : "All stocked up"}
        />
      </section>
      <InventoryList items={items} initialFilter={params.filter === "low" ? "low" : "all"} />
    </>
  );
}

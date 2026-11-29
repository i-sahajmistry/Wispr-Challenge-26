import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { PageTitle, Skeleton } from "@/components/ui/kit";
import { getI18n } from "@/lib/i18n/server";
import { getCustomers, getInventory } from "@/lib/queries";
import Pos from "./Pos";

export const metadata: Metadata = { title: "Sell · Dukaan CFO" };

export default function SellPage() {
  return (
    <main className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <Suspense fallback={<Skeleton className="h-[32rem]" />}>
        <Counter />
      </Suspense>
    </main>
  );
}

async function Counter() {
  await connection();
  const [{ t }, products, customers] = await Promise.all([getI18n(), getInventory(), getCustomers()]);
  return (
    <>
      <PageTitle title={t("New bill")} subtitle={t("Tap products, choose how the customer pays, then save.")} />
      <Pos products={products} customers={customers} />
    </>
  );
}

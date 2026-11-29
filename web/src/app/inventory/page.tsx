import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import Link from "next/link";
import { AlertIcon, BoxIcon, ClockIcon, WalletIcon } from "@/components/ui/icons";
import { PageTitle, Skeleton, StatCard } from "@/components/ui/kit";
import { getI18n } from "@/lib/i18n/server";
import { formatRs } from "@/lib/format";
import { stockHealth } from "@/lib/inventory";
import { getInventory, getSuppliers } from "@/lib/queries";
import { getStarters } from "@/app/setup/starters";
import InventoryList from "./InventoryList";
import { clockNow } from "@/lib/time";

export const metadata: Metadata = { title: "Inventory · Dukaan CFO" };

export default function InventoryPage({ searchParams }: PageProps<"/inventory">) {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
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
  const [{ t }, items, suppliers, params] = await Promise.all([getI18n(), getInventory(), getSuppliers(), searchParams]);
  const now = clockNow();
  const health = items.map((p) => ({ p, h: stockHealth(p, now.getTime()) }));
  const valuePaise = items.reduce((s, p) => s + Math.round(p.quantity * p.purchasePricePaise), 0);
  const reorder = health.filter(({ h }) => h.state === "low" || h.state === "out");
  const out = health.filter(({ h }) => h.state === "out");
  const dead = health.filter(({ h }) => h.state === "dead");
  const slow = health.filter(({ h }) => h.state === "slow");
  const filter = (["low", "out", "dead", "slow"] as const).find((f) => f === params.filter) ?? "all";
  return (
    <>
      <PageTitle title={t("Inventory")} subtitle={t("What is on the shelf, what is running short and what is not selling.")} />
      <section aria-label={t("Inventory summary")} className="grid grid-cols-2 gap-3 sm:gap-4 [&>:last-child:nth-child(odd)]:col-span-2 sm:[&>:last-child:nth-child(odd)]:col-span-1 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard icon={<BoxIcon size={30} />} tone="blue" label={t("Inventory value")} value={formatRs(valuePaise)} note={t("{n} products, at buying price", { n: items.length })} />
        <StatCard
          href="/inventory?filter=low"
          icon={<AlertIcon size={30} />}
          tone={reorder.length ? "red" : "green"}
          label={t("Needs reordering")}
          value={String(reorder.length)}
          note={reorder.length ? t("{out} out of stock · about {amount} to restock", { out: out.length, amount: formatRs(reorder.reduce((s, x) => s + x.h.reorderPaise, 0)) }) : t("All stocked up")}
        />
        <StatCard
          href="/inventory?filter=dead"
          icon={<WalletIcon size={30} />}
          tone={dead.length ? "amber" : "green"}
          label={t("Dead stock")}
          value={formatRs(dead.reduce((s, x) => s + x.h.lockedPaise, 0))}
          note={dead.length ? t("{n} items with no sale in 30+ days", { n: dead.length }) : t("Nothing is stuck")}
        />
        <StatCard
          href="/inventory?filter=slow"
          icon={<ClockIcon size={30} />}
          tone={slow.length ? "amber" : "green"}
          label={t("Slow moving")}
          value={formatRs(slow.reduce((s, x) => s + x.h.lockedPaise, 0))}
          note={slow.length ? t("{n} items with 90+ days of stock", { n: slow.length }) : t("Stock is turning over well")}
        />
      </section>
      {(reorder.length > 0 || dead.length > 0) && (
        <p className="flex flex-wrap gap-x-6 gap-y-1 text-base">
          {reorder.length > 0 && <Link href="/plan" className="font-semibold text-brand-dark hover:underline">{t("See what to buy with your budget →")}</Link>}
          {dead.length > 0 && <Link href="/reports" className="font-semibold text-brand-dark hover:underline">{t("See how stuck stock affects your profit and cash →")}</Link>}
        </p>
      )}
      <InventoryList items={items} suppliers={suppliers} starters={getStarters()} initialFilter={filter} now={now.toISOString()} />
    </>
  );
}

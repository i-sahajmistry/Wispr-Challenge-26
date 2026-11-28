import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { AlertIcon, ArrowRightIcon, TruckIcon, WalletIcon } from "@/components/ui/icons";
import { Badge, Card, PageTitle, Skeleton, StatCard } from "@/components/ui/kit";
import { formatDate, formatINR } from "@/lib/format";
import { getSuppliers } from "@/lib/queries";
import { istDate } from "@/lib/time";

export const metadata: Metadata = { title: "Suppliers · Dukaan CFO" };

const onDay = (d: string) => formatDate(new Date(`${d}T12:00:00+05:30`));

export default function SuppliersPage() {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <PageTitle title="Suppliers" subtitle="Kisko kitna dena hai, kab tak. Payment likhiye ya galat entry hataiye." />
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
        <Suppliers />
      </Suspense>
    </main>
  );
}

async function Suppliers() {
  await connection();
  const suppliers = await getSuppliers();
  const today = istDate();
  const owed = suppliers.reduce((s, x) => s + x.owedPaise, 0);
  const overdue = suppliers.reduce((s, x) => s + x.overduePaise, 0);
  const advance = suppliers.reduce((s, x) => s + x.advancePaise, 0);
  return (
    <>
      <section aria-label="Supplier summary" className="grid gap-4 sm:grid-cols-3">
        <StatCard icon={<WalletIcon size={30} />} tone="amber" label="To pay suppliers" value={formatINR(owed)} note={`${suppliers.filter((s) => s.owedPaise > 0).length} suppliers`} />
        <StatCard icon={<AlertIcon size={30} />} tone={overdue > 0 ? "red" : "green"} label="Overdue" value={formatINR(overdue)} note={overdue > 0 ? "date nikal gayi" : "sab time par"} />
        <StatCard icon={<TruckIcon size={30} />} tone="blue" label="Paid ahead" value={formatINR(advance)} note="advance, next delivery mein katega" />
      </section>
      <Card>
        <ul className="flex flex-col divide-y divide-line">
          {suppliers.map((s) => (
            <li key={s.id}>
              <Link href={`/suppliers/${s.id}`} className="flex min-h-16 items-center gap-4 py-3 hover:bg-page">
                <span aria-hidden="true" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-info-soft text-xl font-bold text-sky-800">
                  {s.name.charAt(0)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-lg font-semibold">{s.name}</span>
                  <span className="block text-sm text-muted">
                    {s.creditDays > 0 ? `${s.creditDays} din ka udhaar deta hai` : "Delivery par payment"}
                    {s.nextDueOn ? ` · next due ${onDay(s.nextDueOn)}` : ""}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className={`num block text-lg font-bold ${s.owedPaise > 0 ? "text-warn" : "text-brand-dark"}`}>{s.owedPaise > 0 ? formatINR(s.owedPaise) : "Clear"}</span>
                  {s.overduePaise > 0 && <Badge tone="red">{formatINR(s.overduePaise)} overdue</Badge>}
                  {s.advancePaise > 0 && <Badge tone="green">{formatINR(s.advancePaise)} advance</Badge>}
                  {s.nextDueOn && s.nextDueOn < today && s.overduePaise === 0 && <Badge tone="amber">due</Badge>}
                </span>
                <ArrowRightIcon size={20} className="shrink-0 text-faint" />
              </Link>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}

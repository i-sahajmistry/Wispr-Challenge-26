import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { PhoneIcon, ReceiptIcon, WalletIcon } from "@/components/ui/icons";
import { Badge, Card, EmptyState, Skeleton, StatCard } from "@/components/ui/kit";
import { formatDate, formatINR, formatTime } from "@/lib/format";
import { getCustomerLedger } from "@/lib/queries";
import { KhataEntryForm, RemoveEntryButton } from "./KhataTools";

export default function CustomerPage({ params }: PageProps<"/customers/[id]">) {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <Suspense
        fallback={
          <>
            <Skeleton className="h-16 w-2/3" />
            <div className="grid gap-4 sm:grid-cols-3">
              <Skeleton className="h-32" />
              <Skeleton className="h-32" />
              <Skeleton className="h-32" />
            </div>
            <Skeleton className="h-96" />
          </>
        }
      >
        <Khata params={params} />
      </Suspense>
    </main>
  );
}

async function Khata({ params }: { params: PageProps<"/customers/[id]">["params"] }) {
  await connection();
  const { id } = await params;
  const data = /^[0-9a-f-]{36}$/i.test(id) ? await getCustomerLedger(id) : null;
  if (!data) notFound();
  const { customer, ledger, balancePaise } = data;
  const newestFirst = [...ledger].reverse();

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <span aria-hidden="true" className="flex h-16 w-16 items-center justify-center rounded-full bg-brand-soft text-2xl font-bold text-brand-dark">
            {customer.name.charAt(0)}
          </span>
          <div>
            <h1 className="text-[28px] font-bold leading-tight sm:text-[32px]">{customer.name}</h1>
            {customer.notes && <p className="text-muted">{customer.notes}</p>}
          </div>
        </div>
        {customer.phone && (
          <a
            href={`tel:${customer.phone.replace(/\s/g, "")}`}
            className="flex min-h-12 items-center gap-2 rounded-xl border border-line bg-card px-4 text-base font-semibold hover:border-brand"
          >
            <PhoneIcon size={22} />
            Call {customer.phone}
          </a>
        )}
      </div>

      <section aria-label="Account summary" className="grid gap-4 sm:grid-cols-3">
        <StatCard
          icon={<WalletIcon size={30} />}
          tone={balancePaise > 0 ? "amber" : "green"}
          label={balancePaise > 0 ? "Udhar to Collect" : "Balance"}
          value={formatINR(Math.max(balancePaise, 0))}
          note={balancePaise > 0 ? "baaki hai" : balancePaise < 0 ? `${formatINR(-balancePaise)} advance` : "Sab chukta 🎉"}
        />
        <StatCard icon={<ReceiptIcon size={30} />} tone="blue" label="Total Udhar Taken" value={formatINR(data.totalUdharPaise)} note={`${formatINR(data.totalPaidPaise)} paid back`} />
        <StatCard icon={<ReceiptIcon size={30} />} tone="gray" label="Bills" value={String(data.bills)} note={`${formatINR(data.spentPaise)} spent in all`} />
      </section>

      <Card>
        <h2 className="mb-3 text-xl font-bold">Type karke likho</h2>
        <KhataEntryForm customerId={customer.id} name={customer.name} />
      </Card>

      <Card>
        <h2 className="mb-1 text-xl font-bold">Khata</h2>
        <p className="mb-3 text-base text-muted">Galat entry? 🗑 dabakar hata dijiye.</p>
        {newestFirst.length === 0 ? (
          <EmptyState title={`${customer.name} ne abhi tak koi udhar nahi liya.`} />
        ) : (
          <>
          {/* Phones: one row per entry. */}
          <ul className="flex flex-col divide-y divide-line md:hidden">
            {newestFirst.map((l) => (
              <li key={l.id} className="flex flex-wrap items-start gap-x-2 gap-y-2 py-3">
                <div className="min-w-0 flex-1">
                  {l.saleId && l.hasItems ? (
                    <Link href={`/sales/${l.saleId}`} className="font-medium text-brand-dark hover:underline">
                      {l.description}
                    </Link>
                  ) : (
                    <p className="font-medium">{l.description}</p>
                  )}
                  <p className="num text-sm text-faint">
                    {formatDate(l.at)}, {formatTime(l.at)}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className={`num font-bold ${l.debitPaise ? "text-warn" : "text-brand-dark"}`}>
                    {l.debitPaise ? `+${formatINR(l.debitPaise)}` : `−${formatINR(l.creditPaise)}`}
                  </p>
                  <p className="num text-sm text-muted">Bal. {formatINR(l.balancePaise)}</p>
                </div>
                <RemoveEntryButton entryId={l.id} isBill={l.type === "credit_sale" && l.hasItems} label={l.description} />
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[560px] text-left">
              <thead>
                <tr className="border-b border-line text-base text-muted">
                  <th className="py-3 pr-4 font-semibold">Date</th>
                  <th className="py-3 pr-4 font-semibold">Details</th>
                  <th className="py-3 pr-4 text-right font-semibold">Udhar</th>
                  <th className="py-3 pr-4 text-right font-semibold">Paid</th>
                  <th className="py-3 pr-4 text-right font-semibold">Balance</th>
                  <th className="py-3 font-semibold">
                    <span className="sr-only">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {newestFirst.map((l) => (
                  <tr key={l.id} className="border-b border-line last:border-0">
                    <td className="py-3 pr-4 align-top">
                      <p className="num font-medium">{formatDate(l.at)}</p>
                      <p className="text-sm text-faint">{formatTime(l.at)}</p>
                    </td>
                    <td className="py-3 pr-4 align-top">
                      {l.saleId && l.hasItems ? (
                        <Link href={`/sales/${l.saleId}`} className="font-medium text-brand-dark hover:underline">
                          {l.description}
                        </Link>
                      ) : (
                        <span className="font-medium">{l.description}</span>
                      )}
                    </td>
                    <td className="num py-3 pr-4 text-right align-top font-semibold text-warn">{l.debitPaise ? formatINR(l.debitPaise) : ""}</td>
                    <td className="num py-3 pr-4 text-right align-top font-semibold text-brand-dark">{l.creditPaise ? formatINR(l.creditPaise) : ""}</td>
                    <td className="num py-3 pr-4 text-right align-top font-bold">
                      {l.balancePaise === 0 ? <Badge tone="green">Clear</Badge> : formatINR(l.balancePaise)}
                    </td>
                    <td className="w-56 py-1 text-right align-top">
                      <RemoveEntryButton entryId={l.id} isBill={l.type === "credit_sale" && l.hasItems} label={l.description} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </Card>
    </>
  );
}

import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Badge, Card, Skeleton } from "@/components/ui/kit";
import { formatDate, formatINR, formatQty, formatTime, PAYMENT_LABEL } from "@/lib/format";
import { getBill } from "@/lib/queries";
import { istDate } from "@/lib/time";

export default function BillPage({ params }: PageProps<"/sales/[id]">) {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <Suspense fallback={<Skeleton className="h-[480px]" />}>
        <Bill params={params} />
      </Suspense>
    </main>
  );
}

async function Bill({ params }: { params: PageProps<"/sales/[id]">["params"] }) {
  await connection();
  const bill = await getBill((await params).id);
  if (!bill) notFound();
  const due = bill.totalPaise - bill.paidPaise;
  const day = istDate(new Date(bill.at));

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-bold leading-tight sm:text-[32px]">Bill</h1>
          <p className="text-lg text-muted">
            {formatDate(bill.at)}, {formatTime(bill.at)}
          </p>
        </div>
        <Link href={`/sales?day=${day}`} className="flex min-h-12 items-center rounded-xl border border-line bg-card px-4 text-base font-semibold hover:border-brand">
          All bills that day
        </Link>
      </div>

      <Card>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-base text-muted">Customer</p>
            {bill.customerId ? (
              <Link href={`/customers/${bill.customerId}`} className="text-xl font-bold text-brand-dark hover:underline">
                {bill.customer}
              </Link>
            ) : (
              <p className="text-xl font-bold">Walk-in customer</p>
            )}
          </div>
          <Badge tone={bill.method === "credit" || bill.method === "mixed" ? "amber" : bill.method === "upi" ? "blue" : "gray"}>{PAYMENT_LABEL[bill.method]}</Badge>
        </div>

        {bill.items.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[420px] text-left">
              <thead>
                <tr className="border-b border-line text-base text-muted">
                  <th className="py-3 pr-4 font-semibold">Item</th>
                  <th className="py-3 pr-4 text-right font-semibold">Qty</th>
                  <th className="py-3 pr-4 text-right font-semibold">Rate</th>
                  <th className="py-3 text-right font-semibold">Amount</th>
                </tr>
              </thead>
              <tbody>
                {bill.items.map((i) => (
                  <tr key={i.name} className="border-b border-line">
                    <td className="py-3 pr-4 font-medium">{i.name}</td>
                    <td className="num py-3 pr-4 text-right">{formatQty(i.quantity, i.unit)}</td>
                    <td className="num py-3 pr-4 text-right text-muted">{formatINR(i.unitPricePaise)}</td>
                    <td className="num py-3 text-right font-semibold">{formatINR(i.totalPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="rounded-xl bg-page p-4 text-muted">{bill.note ?? "Udhar recorded without an item list."}</p>
        )}

        <dl className="mt-4 flex flex-col gap-2 text-lg">
          <div className="flex justify-between">
            <dt className="font-bold">Total</dt>
            <dd className="num text-2xl font-bold">{formatINR(bill.totalPaise)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted">Paid</dt>
            <dd className="num font-semibold text-brand-dark">{formatINR(bill.paidPaise)}</dd>
          </div>
          {due > 0 && (
            <div className="flex justify-between">
              <dt className="text-muted">Added to udhar</dt>
              <dd className="num font-semibold text-warn">{formatINR(due)}</dd>
            </div>
          )}
        </dl>
      </Card>
    </>
  );
}

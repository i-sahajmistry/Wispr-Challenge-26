import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { PhoneIcon, ReceiptIcon, WalletIcon } from "@/components/ui/icons";
import { Badge, Card, EmptyState, Skeleton, StatCard } from "@/components/ui/kit";
import { formatDate, formatINR, formatTime } from "@/lib/format";
import { getI18n } from "@/lib/i18n/server";
import { getCustomerLedger } from "@/lib/queries";
import { CollectPayment } from "../CustomerForms";
import { dbText } from "../dbText";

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
  const { t, locale } = await getI18n();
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
            <h1 className="text-2xl font-bold leading-tight sm:text-[32px]">{customer.name}</h1>
            {customer.notes && <p className="text-muted">{customer.notes}</p>}
          </div>
        </div>
        {customer.phone && (
          <a
            href={`tel:${customer.phone.replace(/\s/g, "")}`}
            className="flex min-h-12 items-center gap-2 rounded-xl border border-line bg-card px-4 text-base font-semibold hover:border-brand"
          >
            <PhoneIcon size={22} />
            {t("Call {phone}", { phone: customer.phone })}
          </a>
        )}
      </div>

      <section aria-label={t("Account summary")} className="grid grid-cols-2 gap-3 sm:gap-4 [&>:last-child:nth-child(odd)]:col-span-2 sm:[&>:last-child:nth-child(odd)]:col-span-1 sm:grid-cols-3">
        <StatCard
          icon={<WalletIcon size={30} />}
          tone={balancePaise > 0 ? "amber" : "green"}
          label={balancePaise > 0 ? t("Credit to Collect") : t("Balance")}
          value={formatINR(Math.max(balancePaise, 0))}
          note={balancePaise > 0 ? t("still to be paid") : balancePaise < 0 ? t("{amount} advance", { amount: formatINR(-balancePaise) }) : t("All settled 🎉")}
        />
        <StatCard icon={<ReceiptIcon size={30} />} tone="blue" label={t("Total Credit Taken")} value={formatINR(data.totalUdharPaise)} note={t("{amount} paid back", { amount: formatINR(data.totalPaidPaise) })} />
        <StatCard icon={<ReceiptIcon size={30} />} tone="gray" label={t("Bills")} value={String(data.bills)} note={t("{amount} spent in all", { amount: formatINR(data.spentPaise) })} />
      </section>

      <CollectPayment customerId={customer.id} balancePaise={balancePaise} />

      <Card>
        <h2 className="mb-3 text-xl font-bold">{t("Ledger")}</h2>
        {newestFirst.length === 0 ? (
          <EmptyState title={t("{name} has not taken any credit yet.", { name: customer.name })} />
        ) : (
          <>
          {/* Phones: one row per entry. */}
          <ul className="flex flex-col divide-y divide-line md:hidden">
            {newestFirst.map((l) => (
              <li key={l.id} className="flex items-start justify-between gap-3 py-3">
                <div className="min-w-0">
                  {l.saleId && l.hasItems ? (
                    <Link href={`/sales/${l.saleId}`} className="font-medium text-brand-dark hover:underline">
                      {dbText(t, l.description)}
                    </Link>
                  ) : (
                    <p className="font-medium">{dbText(t, l.description)}</p>
                  )}
                  <p className="num text-sm text-faint">
                    {formatDate(l.at, locale)}, {formatTime(l.at, locale)}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className={`num font-bold ${l.debitPaise ? "text-warn" : "text-brand-dark"}`}>
                    {l.debitPaise ? `+${formatINR(l.debitPaise)}` : `−${formatINR(l.creditPaise)}`}
                  </p>
                  <p className="num text-sm text-muted">{t("Bal. {amount}", { amount: formatINR(l.balancePaise) })}</p>
                </div>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[560px] text-left">
              <thead>
                <tr className="border-b border-line text-base text-muted">
                  <th className="py-3 pr-4 font-semibold">{t("Date")}</th>
                  <th className="py-3 pr-4 font-semibold">{t("Details")}</th>
                  <th className="py-3 pr-4 text-right font-semibold">{t("Credit")}</th>
                  <th className="py-3 pr-4 text-right font-semibold">{t("Paid")}</th>
                  <th className="py-3 text-right font-semibold">{t("Balance")}</th>
                </tr>
              </thead>
              <tbody>
                {newestFirst.map((l) => (
                  <tr key={l.id} className="border-b border-line last:border-0">
                    <td className="py-3 pr-4 align-top">
                      <p className="num font-medium">{formatDate(l.at, locale)}</p>
                      <p className="text-sm text-faint">{formatTime(l.at, locale)}</p>
                    </td>
                    <td className="py-3 pr-4 align-top">
                      {l.saleId && l.hasItems ? (
                        <Link href={`/sales/${l.saleId}`} className="font-medium text-brand-dark hover:underline">
                          {dbText(t, l.description)}
                        </Link>
                      ) : (
                        <span className="font-medium">{dbText(t, l.description)}</span>
                      )}
                    </td>
                    <td className="num py-3 pr-4 text-right align-top font-semibold text-warn">{l.debitPaise ? formatINR(l.debitPaise) : ""}</td>
                    <td className="num py-3 pr-4 text-right align-top font-semibold text-brand-dark">{l.creditPaise ? formatINR(l.creditPaise) : ""}</td>
                    <td className="num py-3 text-right align-top font-bold">
                      {l.balancePaise === 0 ? <Badge tone="green">{t("Clear")}</Badge> : formatINR(l.balancePaise)}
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

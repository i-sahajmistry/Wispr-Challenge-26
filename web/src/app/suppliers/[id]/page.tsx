import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { AlertIcon, PhoneIcon, TruckIcon, WalletIcon } from "@/components/ui/icons";
import { Badge, Card, EmptyState, Skeleton, StatCard } from "@/components/ui/kit";
import { formatDate, formatINR, formatTime } from "@/lib/format";
import { getSupplierAccount, type SupplierEntry } from "@/lib/queries";
import { istDate } from "@/lib/time";
import { DueDateButton, RemoveSupplierEntry, SupplierPaymentForm } from "./SupplierTools";

const onDay = (d: string) => formatDate(new Date(`${d}T12:00:00+05:30`));
const how = (m: string) => (m === "upi" ? "UPI" : "cash");

export default function SupplierPage({ params }: PageProps<"/suppliers/[id]">) {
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
        <Account params={params} />
      </Suspense>
    </main>
  );
}

function describe(e: SupplierEntry, today: string) {
  if (e.kind === "payment") {
    return {
      title: `Payment diya (${how(e.method)})${e.note ? `: ${e.note}` : ""}`,
      sub: e.advancePaise > 0 ? `${formatINR(e.advancePaise)} advance mein` : null,
      amount: `−${formatINR(e.amountPaise)}`,
      tone: "text-brand-dark",
    };
  }
  const paidAll = e.owedPaise === 0;
  const late = !paidAll && e.dueOn != null && e.dueOn < today;
  return {
    title: `Maal aaya: ${e.items} item${e.items === 1 ? "" : "s"}`,
    sub: paidAll
      ? e.paidNowPaise >= e.totalPaise
        ? `Delivery par ${how(e.method)} mein poora diya`
        : "Poora chuk gaya"
      : `${formatINR(e.owedPaise)} baaki${e.dueOn ? `, ${late ? "date thi" : "dena hai"} ${onDay(e.dueOn)}` : ""}`,
    amount: `+${formatINR(e.totalPaise)}`,
    tone: late ? "text-danger" : "text-warn",
  };
}

async function Account({ params }: { params: PageProps<"/suppliers/[id]">["params"] }) {
  await connection();
  const { id } = await params;
  const data = /^[0-9a-f-]{36}$/i.test(id) ? await getSupplierAccount(id) : null;
  if (!data) notFound();
  const { supplier, entries } = data;
  const today = istDate();

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <span aria-hidden="true" className="flex h-16 w-16 items-center justify-center rounded-full bg-info-soft text-2xl font-bold text-sky-800">
            {supplier.name.charAt(0)}
          </span>
          <div>
            <h1 className="text-[28px] font-bold leading-tight sm:text-[32px]">{supplier.name}</h1>
            <p className="text-muted">{supplier.creditDays > 0 ? `${supplier.creditDays} din ka udhaar deta hai` : "Delivery par payment"}</p>
          </div>
        </div>
        {supplier.phone && (
          <a href={`tel:${supplier.phone.replace(/\s/g, "")}`} className="flex min-h-12 items-center gap-2 rounded-xl border border-line bg-card px-4 text-base font-semibold hover:border-brand">
            <PhoneIcon size={22} />
            Call {supplier.phone}
          </a>
        )}
      </div>

      <section aria-label="Account summary" className="grid gap-4 sm:grid-cols-3">
        <StatCard
          icon={<WalletIcon size={30} />}
          tone={data.owedPaise > 0 ? "amber" : "green"}
          label="To pay"
          value={formatINR(data.owedPaise)}
          note={data.nextDueOn ? `next due ${onDay(data.nextDueOn)}` : "Sab chukta 🎉"}
        />
        <StatCard icon={<AlertIcon size={30} />} tone={data.overduePaise > 0 ? "red" : "green"} label="Overdue" value={formatINR(data.overduePaise)} note={data.overduePaise > 0 ? "jaldi dijiye" : "sab time par"} />
        <StatCard icon={<TruckIcon size={30} />} tone="blue" label="Advance" value={formatINR(data.advancePaise)} note="agle maal mein katega" />
      </section>

      <Card>
        <h2 className="mb-1 text-xl font-bold">Payment likho</h2>
        <p className="mb-3 text-base text-muted">Pehle diya tha? Date badal dijiye. Ya boliye: “Sharma ko kal 5,000 UPI se diye”.</p>
        <SupplierPaymentForm supplierId={supplier.id} owedPaise={data.owedPaise} today={today} />
      </Card>

      <Card>
        <h2 className="mb-1 text-xl font-bold">Hisaab</h2>
        <p className="mb-3 text-base text-muted">Galat entry? 🗑 dabakar hata dijiye. Baad mein dena hai? “Date badlo” dabaiye.</p>
        {entries.length === 0 ? (
          <EmptyState title={`${supplier.name} se abhi tak kuch nahi aaya.`} />
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {entries.map((e) => {
              const d = describe(e, today);
              return (
                <li key={`${e.kind}-${e.id}`} className="flex flex-wrap items-start gap-x-2 gap-y-2 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{d.title}</p>
                    {d.sub && <p className="text-sm text-muted">{d.sub}</p>}
                    <p className="num text-sm text-faint">
                      {formatDate(e.at)}, {formatTime(e.at)}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className={`num font-bold ${d.tone}`}>{d.amount}</p>
                    {e.kind === "delivery" && e.owedPaise === 0 && <Badge tone="green">Paid</Badge>}
                  </div>
                  <RemoveSupplierEntry kind={e.kind} entryId={e.id} label={d.title} />
                  {e.kind === "delivery" && e.owedPaise > 0 && <DueDateButton purchaseId={e.id} dueOn={e.dueOn} today={today} />}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </>
  );
}

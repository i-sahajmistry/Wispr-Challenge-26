"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { addCustomerAction, collectPaymentAction } from "@/app/actions";
import { PlusIcon } from "@/components/ui/icons";
import { Card } from "@/components/ui/kit";
import { formatINR } from "@/lib/format";
import { useI18n } from "@/lib/i18n/client";

const field = "min-h-12 w-full rounded-xl border border-line bg-card px-3 text-lg outline-none focus:border-brand focus:ring-2 focus:ring-brand-soft";
const primary = "min-h-12 rounded-xl bg-brand px-5 text-base font-bold text-white enabled:hover:bg-brand-dark disabled:opacity-40";

export function AddCustomer() {
  const { t } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: "", phone: "" });
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  return (
    <Card>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-12 w-full items-center gap-3 text-left text-xl font-bold">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft text-brand-dark">
          <PlusIcon size={22} />
        </span>
        {t("Add a customer")}
      </button>
      {open && (
        <form
          className="mt-4 grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const r = await addCustomerAction(f);
              if (!r.ok) return setError(r.error);
              router.push(`/customers/${r.customerId}`);
            });
          }}
        >
          <label className="flex flex-col gap-1 font-semibold">{t("Name")}<input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className={field} /></label>
          <label className="flex flex-col gap-1 font-semibold">{t("Mobile number")}<input required type="tel" inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} className={field} /></label>
          <button disabled={pending} className={primary}>{pending ? t("Saving…") : t("Add customer")}</button>
          {error && <p role="alert" className="rounded-xl bg-danger-soft p-3 font-medium text-danger sm:col-span-3">{error}</p>}
        </form>
      )}
    </Card>
  );
}

/** "Paise mile": the customer pays some or all of their udhar. */
export function CollectPayment({ customerId, balancePaise }: { customerId: string; balancePaise: number }) {
  const { t } = useI18n();
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<"cash" | "upi">("cash");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const submit = (allowAdvance = false) =>
    start(async () => {
      const r = await collectPaymentAction({ customerId, rupees: Number(amount), method, allowAdvance });
      if (r.ok) {
        setMsg({ ok: true, text: t("Received. Balance now {amount}.", { amount: formatINR(Math.max(r.balancePaise, 0)) }) });
        setAmount("");
      } else setMsg({ ok: false, text: r.error });
    });
  return (
    <Card>
      <h2 className="mb-3 text-xl font-bold">{t("Received money? Record a payment")}</h2>
      <form
        className="grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label className="flex flex-col gap-1 font-semibold">
          {t("Amount received (₹)")}
          <input required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={t("up to {amount}", { amount: formatINR(balancePaise) })} className={field} />
        </label>
        <div role="group" aria-label={t("Paid by")} className="flex gap-2">
          {(["cash", "upi"] as const).map((m) => (
            <button key={m} type="button" aria-pressed={method === m} onClick={() => setMethod(m)} className={`min-h-12 flex-1 rounded-xl border px-5 font-semibold ${method === m ? "border-brand bg-brand text-white" : "border-line"}`}>
              {m === "cash" ? t("Cash") : t("UPI")}
            </button>
          ))}
        </div>
        <button disabled={pending} className={primary}>{pending ? t("Saving…") : t("Save payment")}</button>
      </form>
      {msg && (
        <div role={msg.ok ? "status" : "alert"} className={`mt-3 flex flex-wrap items-center gap-3 rounded-xl p-3 font-medium ${msg.ok ? "bg-brand-soft text-brand-dark" : "bg-danger-soft text-danger"}`}>
          <span className="flex-1">{msg.text}</span>
          {!msg.ok && Math.round(Number(amount) * 100) > balancePaise && (
            <button type="button" onClick={() => submit(true)} className="min-h-11 rounded-lg border border-danger px-3 font-semibold">
              {t("Yes, keep as advance")}
            </button>
          )}
        </div>
      )}
    </Card>
  );
}

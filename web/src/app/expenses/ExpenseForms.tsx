"use client";

import { useState, useTransition } from "react";
import { addExpenseAction, payObligationAction, paySupplierAction, type Result } from "@/app/actions";
import { Card } from "@/components/ui/kit";
import { formatINR } from "@/lib/format";
import { useI18n } from "@/lib/i18n/client";

const field = "min-h-12 w-full rounded-xl border border-line bg-card px-3 text-lg outline-none focus:border-brand focus:ring-2 focus:ring-brand-soft";
const primary = "min-h-12 rounded-xl bg-brand px-5 text-base font-bold text-white enabled:hover:bg-brand-dark disabled:opacity-40";
export const CATEGORIES = ["rent", "electricity", "salary", "transport", "delivery", "packaging", "maintenance", "other"] as const;
// i18n keys: t("rent") … are the expense category names; Hindi entries live in hi/v2.ts

function useAct() {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<Result<object>>, okText: string, after?: () => void) =>
    start(async () => {
      const r = await fn();
      setMsg(r.ok ? { ok: true, text: okText } : { ok: false, text: r.error });
      if (r.ok) after?.();
    });
  const note = msg && (
    <p role={msg.ok ? "status" : "alert"} className={`rounded-xl p-3 text-base font-medium ${msg.ok ? "bg-brand-soft text-brand-dark" : "bg-danger-soft text-danger"}`}>{msg.text}</p>
  );
  return { run, pending, note };
}

export function MethodToggle({ value, onChange }: { value: "cash" | "upi"; onChange: (m: "cash" | "upi") => void }) {
  const { t } = useI18n();
  return (
    <div role="group" aria-label={t("Paid from")} className="flex gap-2">
      {(["cash", "upi"] as const).map((m) => (
        <button key={m} type="button" aria-pressed={value === m} onClick={() => onChange(m)} className={`min-h-12 flex-1 rounded-xl border px-4 font-semibold ${value === m ? "border-brand bg-brand text-white" : "border-line bg-card hover:border-brand"}`}>
          {m === "cash" ? t("Cash drawer") : t("Bank / UPI")}
        </button>
      ))}
    </div>
  );
}

export function AddExpense() {
  const { t } = useI18n();
  const [f, setF] = useState({ category: "other" as (typeof CATEGORIES)[number], amount: "", note: "", method: "cash" as "cash" | "upi" });
  const { run, pending, note } = useAct();
  return (
    <Card>
      <h2 className="mb-4 text-xl font-bold">{t("Record an expense")}</h2>
      <form
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1.5fr_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => addExpenseAction({ category: f.category, rupees: Number(f.amount), method: f.method, note: f.note }), t("Expense saved."), () => setF({ ...f, amount: "", note: "" }));
        }}
      >
        <label className="flex flex-col gap-1 font-semibold">
          {t("Type")}
          <select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value as (typeof CATEGORIES)[number] })} className={`${field} capitalize`}>
            {CATEGORIES.map((c) => <option key={c} value={c}>{t(c)}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 font-semibold">
          {t("Amount (₹)")}
          <input required inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} className={field} />
        </label>
        <label className="flex flex-col gap-1 font-semibold">
          {t("Note (optional)")}
          <input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} className={field} placeholder={t("e.g. tempo fare for goods")} />
        </label>
        <div className="flex flex-col justify-end"><button disabled={pending} className={primary}>{pending ? t("Saving…") : t("Save expense")}</button></div>
        <div className="sm:col-span-2 lg:col-span-4"><MethodToggle value={f.method} onChange={(method) => setF({ ...f, method })} /></div>
        <div className="sm:col-span-2 lg:col-span-4">{note}</div>
      </form>
    </Card>
  );
}

/** "Pay" for a monthly bill or a supplier's outstanding amount. */
export function PayButton({ kind, id, owedPaise }: { kind: "bill" | "supplier"; id: string; owedPaise: number }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState<"cash" | "upi">("upi");
  const [amount, setAmount] = useState(String(Math.round(owedPaise / 100)));
  const { run, pending, note } = useAct();
  if (!open)
    return <button type="button" onClick={() => setOpen(true)} className="min-h-11 rounded-lg border border-line px-4 text-base font-semibold hover:border-brand">{t("Pay")}</button>;
  return (
    <div className="mt-2 flex w-full flex-col gap-3 rounded-xl bg-page p-3">
      {kind === "supplier" && (
        <label className="flex flex-col gap-1 font-semibold">
          {t("Amount (₹)")}
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={field} />
        </label>
      )}
      <MethodToggle value={method} onChange={setMethod} />
      <div className="flex gap-2">
        <button
          type="button"
          disabled={pending}
          className={primary}
          onClick={() =>
            run(
              () => (kind === "bill" ? payObligationAction({ obligationId: id, method }) : paySupplierAction({ supplierId: id, rupees: Number(amount), method })),
              t("Payment of {amount} recorded.", { amount: formatINR(kind === "bill" ? owedPaise : Math.round(Number(amount) * 100)) }),
            )
          }
        >
          {pending ? t("Saving…") : t("Confirm payment")}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="min-h-12 rounded-xl border border-line px-4 font-semibold">{t("Cancel")}</button>
      </div>
      {note}
    </div>
  );
}

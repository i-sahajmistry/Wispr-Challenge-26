"use client";

import { useState, useTransition } from "react";
import { closeDayAction } from "@/app/actions";
import { formatINR } from "@/lib/format";
import { useI18n } from "@/lib/i18n/client";

const field = "min-h-12 w-full rounded-xl border border-line bg-card px-3 text-lg outline-none focus:border-brand focus:ring-2 focus:ring-brand-soft";

/** Count the galla, write down any difference, move cash to the bank, take the owner's share. */
export default function CloseDay({ expectedPaise }: { expectedPaise: number }) {
  const { t } = useI18n();
  const [counted, setCounted] = useState("");
  const [deposit, setDeposit] = useState("");
  const [withdraw, setWithdraw] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const diff = counted === "" ? null : Math.round(Number(counted) * 100) - expectedPaise;
  return (
    <form
      className="grid gap-4 sm:grid-cols-3"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await closeDayAction({ expectedPaise, countedRupees: Number(counted), depositRupees: Number(deposit) || 0, withdrawRupees: Number(withdraw) || 0 });
          setMsg(r.ok ? { ok: true, text: r.diffPaise === 0 ? t("Day closed. The cash drawer matches the books. 🎉") : t("Day closed. A difference of {amount} was written down.", { amount: formatINR(Math.abs(r.diffPaise)) }) } : { ok: false, text: r.error });
          if (r.ok) {
            setCounted("");
            setDeposit("");
            setWithdraw("");
          }
        });
      }}
    >
      <label className="flex flex-col gap-1 font-semibold">
        {t("Counted in the cash drawer (₹)")}
        <input required inputMode="decimal" value={counted} onChange={(e) => setCounted(e.target.value)} className={field} placeholder={t("Books say {amount}", { amount: formatINR(expectedPaise) })} />
        {diff !== null && (
          <span className={`text-base font-medium ${diff === 0 ? "text-brand-dark" : "text-warn"}`}>
            {diff === 0 ? t("Exactly right ✓") : diff > 0 ? t("{amount} more than the books", { amount: formatINR(diff) }) : t("{amount} less than the books", { amount: formatINR(-diff) })}
          </span>
        )}
      </label>
      <label className="flex flex-col gap-1 font-semibold">
        {t("Deposited to bank (₹)")}
        <input inputMode="decimal" value={deposit} onChange={(e) => setDeposit(e.target.value)} className={field} placeholder="0" />
      </label>
      <label className="flex flex-col gap-1 font-semibold">
        {t("Taken home by the owner (₹)")}
        <input inputMode="decimal" value={withdraw} onChange={(e) => setWithdraw(e.target.value)} className={field} placeholder="0" />
      </label>
      <div className="sm:col-span-3">
        <button disabled={pending || counted === ""} className="min-h-14 w-full rounded-xl bg-slate-900 text-lg font-bold text-white enabled:hover:bg-slate-800 disabled:opacity-40 sm:w-auto sm:px-10">
          {pending ? t("Saving…") : t("Close the day")}
        </button>
      </div>
      {msg && (
        <p role={msg.ok ? "status" : "alert"} className={`rounded-xl p-3 text-base font-medium sm:col-span-3 ${msg.ok ? "bg-brand-soft text-brand-dark" : "bg-danger-soft text-danger"}`}>
          {msg.text}
        </p>
      )}
    </form>
  );
}

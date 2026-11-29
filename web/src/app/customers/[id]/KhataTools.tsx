"use client";

import { useState, useTransition } from "react";
import { TrashIcon } from "@/components/ui/icons";
import { addCredit, addPayment, removeEntry, type ActionResult } from "../actions";

const input =
  "min-h-12 w-full rounded-xl border border-line bg-card px-4 text-lg outline-none focus:border-brand focus:ring-2 focus:ring-brand-soft";

function Result({ result }: { result: ActionResult | null }) {
  if (!result) return null;
  return result.ok ? (
    <p role="status" className="rounded-xl bg-brand-soft p-3 text-base font-semibold text-brand-dark">
      ✓ {result.message}
    </p>
  ) : (
    <p role="alert" className="rounded-xl bg-danger-soft p-3 text-base font-medium text-danger">
      {result.error}
    </p>
  );
}

/** Type a payment received or new udhar, for when speaking isn't convenient. */
export function KhataEntryForm({ customerId, name }: { customerId: string; name: string }) {
  const [mode, setMode] = useState<"payment" | "credit">("payment");
  const [result, setResult] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();
  const [key, setKey] = useState(0);

  // onSubmit rather than a form action, so a refused amount stays in the box to fix.
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startTransition(async () => {
      const r = mode === "payment" ? await addPayment(customerId, form) : await addCredit(customerId, form);
      setResult(r);
      // A success note goes after a few seconds, so it can't sit there contradicting a later change.
      if (r.ok) setTimeout(() => setResult((now) => (now === r ? null : now)), 5000);
      if (r.ok) setKey((k) => k + 1); // clear the form
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <div role="radiogroup" aria-label="Entry type" className="flex flex-wrap gap-2">
        {(
          [
            ["payment", `${name.split(" ")[0]} ne paise diye`],
            ["credit", "Naya udhaar likho"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={mode === value}
            onClick={() => {
              setMode(value);
              setResult(null);
            }}
            className={`min-h-12 rounded-full border px-5 text-base font-semibold transition ${
              mode === value ? "border-brand bg-brand text-white" : "border-line bg-card hover:border-brand"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <form key={`${mode}-${key}`} onSubmit={submit} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <label className="flex flex-col gap-1">
          <span className="text-base font-semibold">Amount (₹)</span>
          <input name="amount" type="number" inputMode="decimal" min="1" step="0.01" required className={input} placeholder="e.g. 500" />
        </label>
        {mode === "payment" ? (
          <label className="flex flex-col gap-1">
            <span className="text-base font-semibold">Kaise diye</span>
            <select name="method" defaultValue="cash" className={input}>
              <option value="cash">Cash</option>
              <option value="upi">UPI</option>
            </select>
          </label>
        ) : (
          <label className="flex flex-col gap-1">
            <span className="text-base font-semibold">Note (optional)</span>
            <input name="note" maxLength={120} className={input} placeholder="e.g. Ghar ka saamaan" />
          </label>
        )}
        <button type="submit" disabled={pending} className="min-h-12 rounded-xl bg-brand px-6 text-lg font-bold text-white hover:bg-brand-dark disabled:opacity-60">
          {pending ? "Saving…" : "Save"}
        </button>
        {mode === "payment" && (
          <label className="flex min-h-12 items-center gap-3 text-base sm:col-span-3">
            <input type="checkbox" name="advance" className="h-5 w-5 accent-[var(--color-brand)]" />
            Jitna baaki hai usse zyada ho to advance maan lo
          </label>
        )}
      </form>
      <Result result={result} />
    </div>
  );
}

/** Removes a khata line entered by mistake, after a second tap. Udhar from a bill cancels the bill. */
export function RemoveEntryButton({ entryId, isBill, label }: { entryId: string; isBill: boolean; label: string }) {
  const [asking, setAsking] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();

  if (!asking) {
    return (
      <button
        type="button"
        onClick={() => setAsking(true)}
        aria-label={`Remove: ${label}`}
        className="flex min-h-12 min-w-12 items-center justify-center rounded-xl text-faint hover:bg-danger-soft hover:text-danger"
      >
        <TrashIcon size={20} />
      </button>
    );
  }
  return (
    <div className="flex w-full flex-col gap-2 rounded-xl border border-red-200 bg-danger-soft p-3 text-left">
      <p className="text-base text-danger">
        {isBill ? "Yeh poora bill cancel hoga: saamaan wapas stock mein, udhaar khaate se hatega." : "Yeh entry khaate se hategi."} Pakka?
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={pending}
          onClick={() => startTransition(async () => setResult(await removeEntry(entryId)))}
          className="min-h-12 rounded-xl bg-danger px-4 text-base font-bold text-white disabled:opacity-60"
        >
          {pending ? "Hata rahe hain…" : "Haan, hatao"}
        </button>
        <button type="button" onClick={() => setAsking(false)} className="min-h-12 rounded-xl border border-line bg-card px-4 text-base font-semibold">
          Nahi
        </button>
      </div>
      <Result result={result} />
    </div>
  );
}

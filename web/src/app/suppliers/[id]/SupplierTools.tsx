"use client";

import { useState, useTransition } from "react";
import { PencilIcon, TrashIcon } from "@/components/ui/icons";
import { changeDueDate, paySupplier, removeSupplierEntry, type ActionResult } from "../actions";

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

/** A payment to the supplier: today or an earlier day, and optionally more than is owed (advance). */
export function SupplierPaymentForm({ supplierId, owedPaise, today }: { supplierId: string; owedPaise: number; today: string }) {
  const [result, setResult] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();
  const [key, setKey] = useState(0);

  // onSubmit rather than a form action, so a refused amount stays in the box to fix.
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startTransition(async () => {
      const r = await paySupplier(supplierId, form);
      setResult(r);
      // A success note goes after a few seconds, so it can't sit there contradicting a later change.
      if (r.ok) setTimeout(() => setResult((now) => (now === r ? null : now)), 5000);
      if (r.ok) setKey((k) => k + 1);
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <form key={key} onSubmit={submit} className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
        <label className="flex flex-col gap-1">
          <span className="text-base font-semibold">Amount (₹)</span>
          <input name="amount" type="number" inputMode="decimal" min="1" step="0.01" required className={input} placeholder={owedPaise > 0 ? String(owedPaise / 100) : "e.g. 2000"} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-base font-semibold">Kaise diye</span>
          <select name="method" defaultValue="upi" className={input}>
            <option value="upi">UPI / bank</option>
            <option value="cash">Cash</option>
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-base font-semibold">Kab diye</span>
          <input name="on" type="date" max={today} defaultValue={today} required className={input} />
        </label>
        <button type="submit" disabled={pending} className="min-h-12 rounded-xl bg-brand px-6 text-lg font-bold text-white hover:bg-brand-dark disabled:opacity-60">
          {pending ? "Saving…" : "Save"}
        </button>
        <label className="flex min-h-12 items-center gap-3 text-base sm:col-span-4">
          <input type="checkbox" name="advance" className="h-5 w-5 accent-[var(--color-brand)]" />
          Advance: jitna dena hai usse zyada ho to agle maal ke liye rakh lo
        </label>
      </form>
      <Result result={result} />
    </div>
  );
}

/** Pay later: move an open bill's due date. */
export function DueDateButton({ purchaseId, dueOn, today }: { purchaseId: string; dueOn: string | null; today: string }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="flex min-h-12 items-center gap-1 rounded-xl px-2 text-base font-semibold text-brand-dark hover:underline">
        <PencilIcon size={18} /> Date badlo
      </button>
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        startTransition(async () => {
          const r = await changeDueDate(purchaseId, form);
          setResult(r);
          if (r.ok) setOpen(false);
        });
      }}
      className="flex w-full flex-wrap items-end gap-2"
    >
      <label className="flex flex-col gap-1">
        <span className="text-sm font-semibold">Kab tak dena hai</span>
        <input name="dueOn" type="date" min={today} defaultValue={dueOn ?? today} required className={input} />
      </label>
      <button type="submit" disabled={pending} className="min-h-12 rounded-xl bg-brand px-4 text-base font-bold text-white disabled:opacity-60">
        {pending ? "…" : "Save"}
      </button>
      <button type="button" onClick={() => setOpen(false)} className="min-h-12 rounded-xl border border-line bg-card px-4 text-base font-semibold">
        Nahi
      </button>
      <Result result={result} />
    </form>
  );
}

/** Takes back a payment or delivery entered by mistake, after a second tap. */
export function RemoveSupplierEntry({ kind, entryId, label }: { kind: "payment" | "delivery"; entryId: string; label: string }) {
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
        {kind === "delivery"
          ? "Yeh maal ki entry cancel hogi: saamaan stock se hatega, bill khatam. Is par diya paisa advance ban jayega."
          : "Yeh payment hatega, aur utna paisa phir se dena baaki dikhega."}{" "}
        Pakka?
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={pending}
          onClick={() => startTransition(async () => setResult(await removeSupplierEntry(kind, entryId)))}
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

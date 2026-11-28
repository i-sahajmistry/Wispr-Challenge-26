"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { TrashIcon } from "@/components/ui/icons";
import type { InventoryItem } from "@/lib/queries";
import { createProduct, deleteProduct, editProduct, type ActionResult } from "./actions";

const UNITS = [
  ["kg", "kg"],
  ["litre", "litre"],
  ["packet", "packet"],
  ["piece", "piece"],
  ["bottle", "bottle"],
  ["dozen", "dozen"],
] as const;

const rupees = (paise: number) => String(Math.round(paise) / 100);

function Field(props: { label: string; name: string; hint?: string; children?: React.ReactNode } & React.InputHTMLAttributes<HTMLInputElement>) {
  const { label, name, hint, children, ...input } = props;
  return (
    <label className="flex flex-col gap-1">
      <span className="text-base font-semibold">{label}</span>
      {children ?? (
        <input
          name={name}
          {...input}
          className="min-h-12 w-full rounded-xl border border-line bg-card px-4 text-lg outline-none focus:border-brand focus:ring-2 focus:ring-brand-soft"
        />
      )}
      {hint && <span className="text-sm text-muted">{hint}</span>}
    </label>
  );
}

/**
 * Add a product, or change one: name, other names, prices, stock count, reorder level.
 * `product` null = a new product. Removing asks once more before it happens.
 */
export default function ProductDialog({
  product,
  categories,
  onClose,
  onDone,
}: {
  product: InventoryItem | null;
  categories: string[];
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const finish = (result: ActionResult) => {
    if (!result.ok) return setError(result.error);
    onDone(result.message);
  };

  // onSubmit rather than a form action: React clears a form after its action runs, which
  // would wipe what the owner typed when the save is refused.
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startTransition(async () => {
      setError("");
      finish(product ? await editProduct(product.id, form) : await createProduct(form));
    });
  };

  const remove = () =>
    startTransition(async () => {
      setError("");
      if (product) finish(await deleteProduct(product.id));
    });

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby="product-dialog-title"
      className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-2xl border border-line bg-card p-0 text-ink shadow-xl backdrop:bg-black/40"
    >
      <form onSubmit={submit} className="flex max-h-[85vh] flex-col gap-4 overflow-y-auto p-5 sm:p-6">
        <h2 id="product-dialog-title" className="text-2xl font-bold">
          {product ? `Edit ${product.name}` : "Add a product"}
        </h2>

        <Field label="Name" name="name" required maxLength={80} defaultValue={product?.name} placeholder="e.g. Tata Salt 1kg" />
        <Field
          label="Other names (for voice)"
          name="aliases"
          maxLength={400}
          defaultValue={product?.aliases.join(", ")}
          placeholder="e.g. namak, नमक"
          hint="Comma-separated: what customers or you call it."
        />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Selling price (₹)" name="sellingPrice" type="number" inputMode="decimal" min="0.01" step="0.01" required defaultValue={product ? rupees(product.sellingPricePaise) : undefined} />
          <Field label="Buying price (₹)" name="buyingPrice" type="number" inputMode="decimal" min="0.01" step="0.01" required defaultValue={product ? rupees(product.purchasePricePaise) : undefined} />
          <Field label={product ? `In stock (${product.unit})` : "Stock now"} name="stock" type="number" inputMode="decimal" min="0" step="any" required defaultValue={product ? String(product.quantity) : "0"} />
          <Field label="Reorder at" name="minStock" type="number" inputMode="decimal" min="0" step="any" required defaultValue={product ? String(product.minStock) : "0"} />
        </div>
        {!product && (
          <Field label="Sold by" name="unit">
            <select name="unit" defaultValue="packet" className="min-h-12 rounded-xl border border-line bg-card px-4 text-lg outline-none focus:border-brand">
              {UNITS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Category" name="category" list="product-categories" maxLength={80} defaultValue={product?.category ?? ""} placeholder="e.g. Masale" />
        <datalist id="product-categories">
          {categories.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        {product && <p className="text-sm text-muted">New prices apply to new bills. Old bills keep their prices, so past profit stays the same.</p>}

        {error && (
          <p role="alert" className="rounded-xl bg-danger-soft p-3 text-base font-medium text-danger">
            {error}
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={pending} className="min-h-14 flex-1 rounded-xl bg-brand px-6 text-lg font-bold text-white hover:bg-brand-dark disabled:opacity-60">
            {pending ? "Saving…" : product ? "Save changes" : "Add product"}
          </button>
          <button type="button" onClick={() => ref.current?.close()} className="min-h-14 rounded-xl border border-line bg-card px-5 text-lg font-semibold hover:border-brand">
            Cancel
          </button>
        </div>

        {product &&
          (confirmRemove ? (
            <div className="flex flex-col gap-2 rounded-xl border border-red-200 bg-danger-soft p-4">
              <p className="text-base text-danger">
                Remove {product.name}? It leaves the stock list and voice entries. Old bills and reports keep it.
              </p>
              <div className="flex gap-2">
                <button type="button" disabled={pending} onClick={remove} className="min-h-12 rounded-xl bg-danger px-5 text-base font-bold text-white disabled:opacity-60">
                  Haan, hatao
                </button>
                <button type="button" onClick={() => setConfirmRemove(false)} className="min-h-12 rounded-xl border border-line bg-card px-5 text-base font-semibold">
                  Nahi
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmRemove(true)}
              className="flex min-h-12 items-center gap-2 self-start rounded-xl px-2 text-base font-semibold text-danger hover:underline"
            >
              <TrashIcon size={20} />
              Remove this product
            </button>
          ))}
      </form>
    </dialog>
  );
}

"use client";

import { useMemo, useState } from "react";
import { PencilIcon, PlusIcon, SearchIcon } from "@/components/ui/icons";
import { Badge, Card, EmptyState } from "@/components/ui/kit";
import { formatINR, formatQty } from "@/lib/format";
import type { InventoryItem } from "@/lib/queries";
import ProductDialog from "./ProductDialog";

type Filter = "all" | "low";

function status(p: InventoryItem) {
  if (p.quantity <= 0) return { tone: "red" as const, label: "Out of stock" };
  if (p.quantity <= p.minStock / 3) return { tone: "red" as const, label: "Very low" };
  if (p.quantity < p.minStock) return { tone: "amber" as const, label: "Low" };
  return { tone: "green" as const, label: "In stock" };
}

export default function InventoryList({ items, initialFilter }: { items: InventoryItem[]; initialFilter: Filter }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>(initialFilter);
  const [category, setCategory] = useState("All");
  const [editing, setEditing] = useState<InventoryItem | "new" | null>(null);
  const [flash, setFlash] = useState("");

  const categories = useMemo(() => ["All", ...Array.from(new Set(items.map((p) => p.category)))], [items]);
  const lowCount = items.filter((p) => p.quantity < p.minStock).length;

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items
      .filter((p) => (filter === "low" ? p.quantity < p.minStock : true))
      .filter((p) => (category === "All" ? true : p.category === category))
      .filter((p) => (q ? p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q) : true))
      .sort((a, b) => (filter === "low" ? a.quantity / (a.minStock || 1) - b.quantity / (b.minStock || 1) : 0));
  }, [items, query, filter, category]);

  const editButton = (p: InventoryItem) => (
    <button
      type="button"
      onClick={() => setEditing(p)}
      aria-label={`Edit ${p.name}`}
      className="flex min-h-12 items-center gap-2 rounded-xl border border-line bg-card px-4 text-base font-semibold hover:border-brand"
    >
      <PencilIcon size={20} />
      Edit
    </button>
  );

  return (
    <Card>
      {editing && (
        <ProductDialog
          product={editing === "new" ? null : editing}
          categories={categories.filter((c) => c !== "All")}
          onClose={() => setEditing(null)}
          onDone={(message) => {
            setEditing(null);
            setFlash(message);
          }}
        />
      )}
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-base text-muted">Bolkar ya type karke: naya product, daam, stock ya hatana.</p>
          <button
            type="button"
            onClick={() => {
              setFlash("");
              setEditing("new");
            }}
            className="flex min-h-12 items-center gap-2 rounded-xl bg-brand px-5 text-base font-bold text-white hover:bg-brand-dark"
          >
            <PlusIcon size={22} />
            Add product
          </button>
        </div>
        {flash && (
          <p role="status" className="rounded-xl bg-brand-soft p-3 text-base font-semibold text-brand-dark">
            ✓ {flash}
          </p>
        )}
        <div className="grid gap-4 md:grid-cols-[1fr_auto]">
          <div className="flex flex-col gap-2">
            <label htmlFor="stock-search" className="text-base font-semibold">
              Find a product
            </label>
            <div className="relative">
              <SearchIcon size={22} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
              <input
                id="stock-search"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="e.g. Maggi, atta, oil"
                className="min-h-14 w-full rounded-xl border border-line bg-card pl-12 pr-4 text-lg outline-none focus:border-brand focus:ring-2 focus:ring-brand-soft"
              />
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="stock-category" className="text-base font-semibold">
              Category
            </label>
            <select
              id="stock-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="min-h-14 rounded-xl border border-line bg-card px-4 text-lg outline-none focus:border-brand focus:ring-2 focus:ring-brand-soft"
            >
              {categories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>
        </div>

        <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
          {(
            [
              ["all", `All items (${items.length})`],
              ["low", `Low stock (${lowCount})`],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
              className={`min-h-12 rounded-full border px-5 text-base font-semibold transition ${
                filter === value ? "border-brand bg-brand text-white" : "border-line bg-card hover:border-brand"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {shown.length === 0 ? (
          <EmptyState
            title={filter === "low" && !query ? "Sab kuch stock mein hai. Kuch mangwane ki zaroorat nahi. 👍" : `“${query}” se koi product nahi mila.`}
          />
        ) : (
          <>
            {/* Phones: one card per product. */}
            <ul className="flex flex-col gap-3 md:hidden">
              {shown.map((p) => {
                const s = status(p);
                return (
                  <li key={p.id} className="rounded-xl border border-line p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-semibold">{p.name}</p>
                        <p className="text-base text-muted">{p.category}</p>
                      </div>
                      <Badge tone={s.tone}>{s.label}</Badge>
                    </div>
                    <div className="mt-3 flex items-end justify-between gap-3">
                      <div>
                        <p className="text-sm text-muted">In stock</p>
                        <p className="num text-xl font-bold">{formatQty(p.quantity, p.unit)}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-sm text-muted">Selling price</p>
                        <p className="num text-xl font-bold">
                          {formatINR(p.sellingPricePaise)}
                          <span className="text-base font-medium text-muted"> / {p.unit}</span>
                        </p>
                      </div>
                    </div>
                    <div className="mt-3 flex justify-end">{editButton(p)}</div>
                  </li>
                );
              })}
            </ul>

            {/* Wider screens: a table. */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-line text-base text-muted">
                    <th className="py-3 pr-4 font-semibold">Product</th>
                    <th className="py-3 pr-4 text-right font-semibold">In stock</th>
                    <th className="py-3 pr-4 text-right font-semibold">Reorder at</th>
                    <th className="py-3 pr-4 text-right font-semibold">Buy</th>
                    <th className="py-3 pr-4 text-right font-semibold">Sell</th>
                    <th className="py-3 pr-4 font-semibold">Status</th>
                    <th className="py-3 font-semibold">
                      <span className="sr-only">Edit</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((p) => {
                    const s = status(p);
                    return (
                      <tr key={p.id} className="border-b border-line last:border-0">
                        <td className="py-3 pr-4">
                          <p className="font-semibold">{p.name}</p>
                          <p className="text-base text-muted">
                            {p.category}
                            {p.supplier ? ` · ${p.supplier}` : ""}
                          </p>
                        </td>
                        <td className="num py-3 pr-4 text-right font-bold">{formatQty(p.quantity, p.unit)}</td>
                        <td className="num py-3 pr-4 text-right text-muted">{formatQty(p.minStock, p.unit)}</td>
                        <td className="num py-3 pr-4 text-right text-muted">{formatINR(p.purchasePricePaise)}</td>
                        <td className="num py-3 pr-4 text-right font-semibold">{formatINR(p.sellingPricePaise)}</td>
                        <td className="py-3 pr-4">
                          <Badge tone={s.tone}>{s.label}</Badge>
                        </td>
                        <td className="py-2 text-right">{editButton(p)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

"use client";

import { Fragment, useMemo, useState } from "react";
import { SearchIcon } from "@/components/ui/icons";
import { Badge, Card, EmptyState } from "@/components/ui/kit";
import { formatINR, formatQty, formatShortDate, unitName } from "@/lib/format";
import { useI18n } from "@/lib/i18n/client";
import { stockHealth, type StockState } from "@/lib/inventory";
import type { InventoryItem, SupplierRow } from "@/lib/queries";
import type { Starter } from "@/app/setup/Wizard";
import { AddProduct, ProductPanel } from "./StockTools";

export type Filter = "all" | "low" | "out" | "dead" | "slow";

const STATE: Record<StockState, { tone: "red" | "amber" | "green" | "gray" | "blue"; label: string }> = {
  out: { tone: "red", label: "Out of stock" },
  low: { tone: "amber", label: "Low" },
  dead: { tone: "gray", label: "Dead stock" },
  slow: { tone: "blue", label: "Slow moving" },
  ok: { tone: "green", label: "In stock" },
};


function matches(f: Filter, state: StockState) {
  return f === "all" ? true : f === "low" ? state === "low" || state === "out" : f === state;
}

/** One line saying what to do about this item, with the rupees involved. */
function Action({ p, h }: { p: InventoryItem; h: ReturnType<typeof stockHealth> }) {
  const { t, locale } = useI18n();
  if (h.state === "out" || h.state === "low")
    return <span className="font-medium text-warn">{t("Order {qty} (about {amount})", { qty: formatQty(h.reorderQty, p.unit, locale), amount: formatINR(h.reorderPaise) })}</span>;
  if (h.state === "dead")
    return <span className="text-muted">{t("{amount} tied up, no sale in {n} days. Discount or return it.", { amount: formatINR(h.lockedPaise), n: h.daysSinceSale ?? 30 })}</span>;
  if (h.state === "slow") return <span className="text-muted">{t("{amount} tied up. Do not reorder yet.", { amount: formatINR(h.lockedPaise) })}</span>;
  return <span className="text-faint">–</span>;
}

function Insight({ p, h }: { p: InventoryItem; h: ReturnType<typeof stockHealth> }) {
  if (h.state === "ok") return null;
  return <p className="mt-3 rounded-lg bg-page p-3 text-base"><Action p={p} h={h} /></p>;
}

export default function InventoryList({ items, suppliers, starters, initialFilter, now }: { items: InventoryItem[]; suppliers: SupplierRow[]; starters: Starter[]; initialFilter: Filter; now: string }) {
  const { t, locale } = useI18n();
  const [openId, setOpenId] = useState<string | null>(null);
  const manage = (id: string) => (
    <button type="button" aria-expanded={openId === id} onClick={() => setOpenId(openId === id ? null : id)} className="min-h-11 rounded-lg border border-line px-3 text-base font-semibold hover:border-brand">
      {openId === id ? t("Close") : t("Manage")}
    </button>
  );
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>(initialFilter);
  const [category, setCategory] = useState("All");

  const categories = useMemo(() => ["All", ...Array.from(new Set(items.map((p) => p.category)))], [items]);
  const nowMs = Date.parse(now);
  const rows = useMemo(() => items.map((p) => ({ p, h: stockHealth(p, nowMs) })), [items, nowMs]);
  const count = (f: Filter) => rows.filter(({ h }) => matches(f, h.state)).length;

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows
      .filter(({ h }) => matches(filter, h.state))
      .filter(({ p }) => (category === "All" ? true : p.category === category))
      .filter(({ p }) => (q ? p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q) : true))
      .sort((a, b) => (filter === "dead" || filter === "slow" ? b.h.lockedPaise - a.h.lockedPaise : filter === "all" ? 0 : a.p.quantity / (a.p.minStock || 1) - b.p.quantity / (b.p.minStock || 1)));
  }, [rows, query, filter, category]);

  return (
    <>
    <AddProduct categories={categories.slice(1)} suppliers={suppliers} starters={starters} have={items.map((p) => p.name)} />
    <Card>
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 md:grid-cols-[1fr_auto]">
          <div className="flex flex-col gap-2">
            <label htmlFor="stock-search" className="text-base font-semibold">
              {t("Find a product")}
            </label>
            <div className="relative">
              <SearchIcon size={22} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
              <input
                id="stock-search"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("Product or category name")}
                className="min-h-14 w-full rounded-xl border border-line bg-card pl-12 pr-4 text-lg outline-none focus:border-brand focus:ring-2 focus:ring-brand-soft"
              />
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="stock-category" className="text-base font-semibold">
              {t("Category")}
            </label>
            <select
              id="stock-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="min-h-14 rounded-xl border border-line bg-card px-4 text-lg outline-none focus:border-brand focus:ring-2 focus:ring-brand-soft"
            >
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c === "All" ? t("All") : t(c)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div role="group" aria-label={t("Show")} className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 sm:flex-wrap sm:overflow-visible">
          {(
            [
              ["all", t("All items ({n})", { n: items.length })],
              ["low", t("Needs reordering ({n})", { n: count("low") })],
              ["out", t("Out of stock ({n})", { n: count("out") })],
              ["dead", t("Dead stock ({n})", { n: count("dead") })],
              ["slow", t("Slow moving ({n})", { n: count("slow") })],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
              className={`min-h-12 shrink-0 rounded-full border px-4 text-base font-semibold transition sm:px-5 ${
                filter === value ? "border-brand bg-brand text-white" : "border-line bg-card hover:border-brand"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {shown.length === 0 ? (
          <EmptyState
            title={
              items.length === 0
                ? t("No products yet. Add your first product above.")
                : query
                  ? t("No product matches “{query}”.", { query })
                  : filter === "dead"
                    ? t("No dead stock. Everything on the shelf has sold recently. 👍")
                    : filter === "slow"
                      ? t("Nothing is moving slowly. 👍")
                      : t("Nothing here. 👍")
            }
          />
        ) : (
          <>
            {/* Phones: one card per product. */}
            <ul className="flex flex-col gap-3 md:hidden">
              {shown.map(({ p, h }) => {
                const s = STATE[h.state];
                return (
                  <li key={p.id} className="rounded-xl border border-line p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-semibold">{p.name}</p>
                        <p className="text-base text-muted">{t(p.category)}</p>
                      </div>
                      <Badge tone={s.tone}>{t(s.label)}</Badge>
                    </div>
                    <div className="mt-3 flex items-end justify-between gap-3">
                      <div>
                        <p className="text-sm text-muted">{t("In stock")}</p>
                        <p className="num text-xl font-bold">{formatQty(p.quantity, p.unit, locale)}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-sm text-muted">{t("Selling price")}</p>
                        <p className="num text-xl font-bold">
                          {p.sellingPricePaise > 0 ? formatINR(p.sellingPricePaise) : <span className="text-base font-medium text-muted">{t("Price not set")}</span>}
                          {p.sellingPricePaise > 0 && <span className="text-base font-medium text-muted"> / {unitName(p.unit, false, locale)}</span>}
                        </p>
                      </div>
                    </div>
                    <Insight p={p} h={h} />
                    <div className="mt-3 flex justify-end">{manage(p.id)}</div>
                    {openId === p.id && <div className="mt-3"><ProductPanel p={p} /></div>}
                  </li>
                );
              })}
            </ul>

            {/* Wider screens: a table. */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-line text-base text-muted">
                    <th className="py-3 pr-4 font-semibold">{t("Product")}</th>
                    <th className="py-3 pr-4 text-right font-semibold">{t("In stock")}</th>
                    <th className="py-3 pr-4 text-right font-semibold">{t("Sold per week")}</th>
                    <th className="py-3 pr-4 text-right font-semibold">{t("Lasts")}</th>
                    <th className="py-3 pr-4 font-semibold">{t("Last sold")}</th>
                    <th className="py-3 pr-4 font-semibold">{t("Status")}</th>
                    <th className="py-3 pr-4 font-semibold">{t("Action needed")}</th>
                    <th className="py-3 font-semibold"><span className="sr-only">{t("Actions")}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map(({ p, h }) => {
                    const s = STATE[h.state];
                    return (
                      <Fragment key={p.id}>
                        <tr className="border-b border-line last:border-0">
                          <td className="py-3 pr-4">
                            <p className="font-semibold">{p.name}</p>
                            <p className="text-base text-muted">
                              {t(p.category)}
                              {p.supplier ? ` · ${p.supplier}` : ""} · {p.sellingPricePaise > 0 ? t("Sell {price}", { price: formatINR(p.sellingPricePaise) }) : t("Price not set")}
                            </p>
                          </td>
                          <td className="num py-3 pr-4 text-right font-bold">
                            {formatQty(p.quantity, p.unit, locale)}
                            <span className="block text-sm font-normal text-muted">{t("Reorder at {qty}", { qty: formatQty(p.minStock, p.unit, locale) })}</span>
                          </td>
                          <td className="num py-3 pr-4 text-right">{h.perDay > 0 ? formatQty(h.perDay * 7, p.unit, locale) : "–"}</td>
                          <td className="num py-3 pr-4 text-right">{h.daysCover === null ? "–" : t("{n} days", { n: Math.round(h.daysCover) })}</td>
                          <td className="py-3 pr-4 text-muted">{p.lastSoldAt ? formatShortDate(p.lastSoldAt, locale) : t("Never")}</td>
                          <td className="py-3 pr-4"><Badge tone={s.tone}>{t(s.label)}</Badge></td>
                          <td className="py-3 pr-4 text-base"><Action p={p} h={h} /></td>
                          <td className="py-3 text-right">{manage(p.id)}</td>
                        </tr>
                        {openId === p.id && (
                          <tr className="border-b border-line">
                            <td colSpan={8} className="pb-4"><ProductPanel p={p} /></td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </Card>
    </>
  );
}

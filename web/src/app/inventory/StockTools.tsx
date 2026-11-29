"use client";

import { useState, useTransition } from "react";
import { addProductAction, countStockAction, receiveStockAction, setPriceAction, type Result } from "@/app/actions";
import { PlusIcon } from "@/components/ui/icons";
import { Card } from "@/components/ui/kit";
import { useI18n } from "@/lib/i18n/client";
import { unitName } from "@/lib/format";
import type { InventoryItem, SupplierRow } from "@/lib/queries";
import type { Starter } from "@/app/setup/Wizard";

const field = "min-h-12 w-full rounded-xl border border-line bg-card px-3 text-lg outline-none focus:border-brand focus:ring-2 focus:ring-brand-soft";
const primary = "min-h-12 rounded-xl bg-brand px-5 text-base font-bold text-white enabled:hover:bg-brand-dark disabled:opacity-40";
const UNITS = ["kg", "litre", "packet", "piece", "bottle", "dozen"] as const;

/** Runs a server action, shows its error or a short confirmation. */
function useDo() {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<Result<object>>, okText: string, after?: () => void) =>
    start(async () => {
      const r = await fn();
      setMsg(r.ok ? { ok: true, text: okText } : { ok: false, text: r.error });
      if (r.ok) after?.();
    });
  const note = msg && (
    <p role={msg.ok ? "status" : "alert"} className={`rounded-xl p-3 text-base font-medium ${msg.ok ? "bg-brand-soft text-brand-dark" : "bg-danger-soft text-danger"}`}>
      {msg.text}
    </p>
  );
  return { run, pending, note };
}

export function AddProduct({ categories, suppliers, starters, have }: { categories: string[]; suppliers: SupplierRow[]; starters: Starter[]; have: string[] }) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: "", category: "", unit: "packet" as (typeof UNITS)[number], buy: "", sell: "", qty: "", supplierId: "" });
  const [cat, setCat] = useState("");
  const owned = new Set(have.map((n) => n.toLowerCase()));
  const cats = Array.from(new Set([...starters.map((x) => x.category), ...categories]));
  const picks = starters.filter((x) => x.category === cat && !owned.has(x.name.toLowerCase()));
  const chip = (on: boolean) => `min-h-11 rounded-full border px-4 text-base font-semibold ${on ? "border-brand bg-brand text-white" : "border-line bg-card hover:border-brand"}`;
  const { run, pending, note } = useDo();
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Card>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-12 w-full items-center gap-3 text-left text-xl font-bold">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft text-brand-dark">
          <PlusIcon size={22} />
        </span>
        {t("Add a new product")}
      </button>
      {open && (
        <form
          className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => addProductAction({ name: f.name, category: f.category, unit: f.unit, buyRupees: Number(f.buy), sellRupees: Number(f.sell), qty: Number(f.qty) || 0, supplierId: f.supplierId || null }),
              t("{name} added to your shop.", { name: f.name }),
              () => setF({ ...f, name: "", buy: "", sell: "", qty: "" }),
            );
          }}
        >
          <div className="flex flex-col gap-2 sm:col-span-2 lg:col-span-4">
            <span className="font-semibold">{t("Pick a category")}</span>
            <div className="flex flex-wrap gap-2">
              {cats.map((c) => <button type="button" key={c} aria-pressed={cat === c} onClick={() => { setCat(cat === c ? "" : c); setF({ ...f, category: c }); }} className={chip(cat === c)}>{c}</button>)}
            </div>
            {cat && (
              <div className="flex flex-wrap gap-2">
                {picks.map((x) => <button type="button" key={x.name} aria-pressed={f.name === x.name} onClick={() => setF({ ...f, name: x.name, category: x.category, unit: x.unit, buy: String(x.buy), sell: String(x.sell) })} className={chip(f.name === x.name)}>{x.name}</button>)}
                <span className="self-center text-muted">{picks.length ? t("or type your own below") : t("Type your own product below")}</span>
              </div>
            )}
          </div>
          <label className="flex flex-col gap-1 font-semibold sm:col-span-2">{t("Product name")}<input required value={f.name} onChange={set("name")} className={field} placeholder={t("e.g. Parle-G biscuits")} /></label>
          <label className="flex flex-col gap-1 font-semibold">{t("Category")}
            <input required list="cats" value={f.category} onChange={set("category")} className={field} placeholder={t("Snacks")} />
            <datalist id="cats">{categories.map((c) => <option key={c} value={c} />)}</datalist>
          </label>
          <label className="flex flex-col gap-1 font-semibold">{t("Sold by")}
            <select value={f.unit} onChange={set("unit")} className={field}>{UNITS.map((u) => <option key={u} value={u}>{unitName(u, false, locale)}</option>)}</select>
          </label>
          <label className="flex flex-col gap-1 font-semibold">{t("Buying price (₹)")}<input required inputMode="decimal" value={f.buy} onChange={set("buy")} className={field} /></label>
          <label className="flex flex-col gap-1 font-semibold">{t("Selling price (₹)")}<input required inputMode="decimal" value={f.sell} onChange={set("sell")} className={field} /></label>
          <label className="flex flex-col gap-1 font-semibold">{t("Stock right now")}<input inputMode="decimal" value={f.qty} onChange={set("qty")} className={field} placeholder="0" /></label>
          <label className="flex flex-col gap-1 font-semibold sm:col-span-2">{t("Supplier")}
            <select value={f.supplierId} onChange={set("supplierId")} className={field}>
              <option value="">{t("(none yet)")}</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <div className="flex flex-col justify-end gap-3 sm:col-span-2">
            <button disabled={pending} className={primary}>{pending ? t("Saving…") : t("Add product")}</button>
          </div>
          <div className="sm:col-span-2 lg:col-span-4">{note}</div>
        </form>
      )}
    </Card>
  );
}

/** Everything an owner does to one product: goods arrived, count the shelf, change the price. */
export function ProductPanel({ p }: { p: InventoryItem }) {
  const { t, locale } = useI18n();
  const [recv, setRecv] = useState({ qty: "", cost: "", paid: "" });
  const [count, setCount] = useState("");
  const [price, setPrice] = useState({ buy: String(p.purchasePricePaise / 100), sell: p.sellingPricePaise > 0 ? String(p.sellingPricePaise / 100) : "" });
  const { run, pending, note } = useDo();
  return (
    <div className="grid gap-4 rounded-xl bg-page p-4 lg:grid-cols-3">
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          run(
            () => receiveStockAction({ productId: p.id, quantity: Number(recv.qty), buyRupees: recv.cost ? Number(recv.cost) : undefined, paidRupees: recv.paid ? Number(recv.paid) : undefined }),
            t("Stock added and the supplier's bill is noted."),
            () => setRecv({ qty: "", cost: "", paid: "" }),
          );
        }}
      >
        <h3 className="font-bold">{t("Goods received")}</h3>
        <input required inputMode="decimal" aria-label={t("Quantity received")} placeholder={t("Quantity ({unit})", { unit: unitName(p.unit, false, locale) })} value={recv.qty} onChange={(e) => setRecv({ ...recv, qty: e.target.value })} className={field} />
        <input inputMode="decimal" aria-label={t("Buying price")} placeholder={t("Buying price ₹ (optional)")} value={recv.cost} onChange={(e) => setRecv({ ...recv, cost: e.target.value })} className={field} />
        <input inputMode="decimal" aria-label={t("Paid now")} placeholder={t("Paid now ₹ (blank = supplier terms)")} value={recv.paid} onChange={(e) => setRecv({ ...recv, paid: e.target.value })} className={field} />
        <button disabled={pending} className={primary}>{t("Add stock")}</button>
      </form>
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => countStockAction({ productId: p.id, quantity: Number(count) }), t("Stock corrected."), () => setCount(""));
        }}
      >
        <h3 className="font-bold">{t("Count stock")}</h3>
        <input required inputMode="decimal" aria-label={t("Counted quantity")} placeholder={t("Actually on shelf ({unit})", { unit: unitName(p.unit, false, locale) })} value={count} onChange={(e) => setCount(e.target.value)} className={field} />
        <button disabled={pending} className={primary}>{t("Set stock")}</button>
      </form>
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => setPriceAction({ productId: p.id, buyRupees: Number(price.buy), sellRupees: Number(price.sell) }), t("Prices updated."));
        }}
      >
        <h3 className="font-bold">{t("Change prices")}</h3>
        <input required inputMode="decimal" aria-label={t("New buying price")} value={price.buy} onChange={(e) => setPrice({ ...price, buy: e.target.value })} className={field} />
        <input required inputMode="decimal" aria-label={t("New selling price")} value={price.sell} onChange={(e) => setPrice({ ...price, sell: e.target.value })} className={field} />
        <button disabled={pending} className={primary}>{t("Save prices")}</button>
      </form>
      <div className="lg:col-span-3">{note}</div>
    </div>
  );
}

"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { sellAction } from "@/app/actions";
import { CheckIcon, MinusIcon, PlusIcon, SearchIcon } from "@/components/ui/icons";
import { Card } from "@/components/ui/kit";
import { formatINR, formatQty, PAYMENT_LABEL } from "@/lib/format";
import { useI18n } from "@/lib/i18n/client";
import { lineTotalPaise, rupeesToPaise } from "@/lib/money";
import { normalizeMobile } from "@/lib/phone";
import type { CustomerRow, InventoryItem } from "@/lib/queries";

type Method = "cash" | "upi" | "credit" | "mixed";
const METHODS: Method[] = ["cash", "upi", "credit", "mixed"];
const stepOf = (unit: string) => (unit === "kg" || unit === "litre" ? 0.5 : 1);

export default function Pos({ products, customers }: { products: InventoryItem[]; customers: CustomerRow[] }) {
  const { t, locale } = useI18n();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [cart, setCart] = useState<Record<string, number>>({});
  const [prices, setPrices] = useState<Record<string, string>>({}); // rupees typed for products with no selling price yet
  const [method, setMethod] = useState<Method>("cash");
  const [customerId, setCustomerId] = useState(""); // "" | "new" | an existing customer id
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [fixPhone, setFixPhone] = useState("");
  const [paid, setPaid] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ id: string; total: number; owed: number } | null>(null);
  const [pending, start] = useTransition();

  const categories = useMemo(() => ["All", ...Array.from(new Set(products.map((p) => p.category)))], [products]);
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return products.filter((p) => (category === "All" || p.category === category) && (!q || p.name.toLowerCase().includes(q)));
  }, [products, query, category]);

  const lines = Object.entries(cart)
    .map(([id, qty]) => ({ p: byId.get(id)!, qty }))
    .filter((l) => l.p && l.qty > 0);
  const unitPaise = (p: InventoryItem) => (p.sellingPricePaise > 0 ? p.sellingPricePaise : Number(prices[p.id]) > 0 ? rupeesToPaise(Number(prices[p.id])) : 0);
  const total = lines.reduce((s, l) => s + lineTotalPaise(l.qty, unitPaise(l.p)), 0);
  const needsCustomer = method === "credit" || method === "mixed";
  const selected = customers.find((c) => c.id === customerId);

  const setQty = (id: string, qty: number) => {
    const p = byId.get(id)!;
    const q = Math.max(0, Math.min(Math.round(qty * 1000) / 1000, p.quantity));
    setCart((c) => {
      const next = { ...c };
      if (q > 0) next[id] = q;
      else delete next[id];
      return next;
    });
    setDone(null);
    setError("");
  };

  const save = () =>
    start(async () => {
      setError("");
      const unpriced = lines.find((l) => unitPaise(l.p) === 0);
      if (unpriced) return setError(t("Enter the selling price of {name}.", { name: unpriced.p.name }));
      if (needsCustomer && !customerId) return setError(t("Choose a customer for credit sales."));
      if (needsCustomer && customerId === "new") {
        if (!newName.trim()) return setError(t("Enter the customer's name for a credit sale."));
        if (!normalizeMobile(newPhone)) return setError(t("Enter a valid 10-digit mobile number for a credit sale."));
      }
      if (needsCustomer && customerId !== "new" && selected && !selected.phone && !normalizeMobile(fixPhone)) return setError(t("This customer has no mobile number yet. Enter a valid 10-digit mobile number."));
      const r = await sellAction({
        items: lines.map((l) => ({ productId: l.p.id, quantity: l.qty, unitPriceRupees: l.p.sellingPricePaise > 0 ? undefined : Number(prices[l.p.id]) })),
        method,
        customerId: needsCustomer && customerId !== "new" ? customerId : null,
        newCustomer: needsCustomer && customerId === "new" ? { name: newName, phone: newPhone } : undefined,
        customerPhone: needsCustomer && selected && !selected.phone ? fixPhone : undefined,
        paidRupees: method === "mixed" ? Number(paid) || 0 : undefined,
      });
      if (!r.ok) return setError(r.error);
      setDone({ id: r.saleId, total: r.totalPaise, owed: r.outstandingPaise });
      setCart({});
      setPrices({});
      setPaid("");
      setCustomerId("");
      setNewName("");
      setNewPhone("");
      setFixPhone("");
    });

  const input = "min-h-14 w-full rounded-xl border border-line bg-card px-4 text-lg outline-none focus:border-brand focus:ring-2 focus:ring-brand-soft";

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[1fr_400px]">
      <div className="flex min-w-0 flex-col gap-4">
        {done && (
          <div role="status" className="flex flex-wrap items-center gap-3 rounded-2xl border border-emerald-200 bg-brand-soft p-4 text-brand-dark">
            <CheckIcon size={26} />
            <p className="flex-1 text-lg font-semibold">
              {done.owed > 0
                ? t("Bill saved · {total} ({owed} on credit)", { total: formatINR(done.total), owed: formatINR(done.owed) })
                : t("Bill saved · {total}", { total: formatINR(done.total) })}
            </p>
            <Link href={`/sales/${done.id}`} className="font-semibold underline">
              {t("View bill")}
            </Link>
          </div>
        )}
        <Card className="flex flex-col gap-4">
          <div className="relative">
            <SearchIcon size={22} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
            <input
              type="search"
              aria-label={t("Find a product")}
              placeholder={t("Search products…")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className={`${input} pl-12`}
            />
          </div>
          <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="group" aria-label={t("Category")}>
            {categories.map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={category === c}
                onClick={() => setCategory(c)}
                className={`min-h-11 shrink-0 rounded-full border px-4 text-base font-semibold ${category === c ? "border-brand bg-brand text-white" : "border-line bg-card hover:border-brand"}`}
              >
                {c === "All" ? t("All") : t(c)}
              </button>
            ))}
          </div>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
            {shown.map((p) => {
              const inCart = cart[p.id] ?? 0;
              const out = p.quantity <= 0;
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    disabled={out || inCart >= p.quantity}
                    onClick={() => setQty(p.id, inCart + stepOf(p.unit))}
                    className={`relative flex h-full min-h-28 w-full flex-col justify-between rounded-2xl border p-3 text-left transition enabled:hover:-translate-y-0.5 enabled:hover:border-brand enabled:hover:shadow-md disabled:opacity-50 ${inCart ? "border-brand bg-brand-soft/50" : "border-line bg-card"}`}
                  >
                    {inCart > 0 && <span className="num absolute right-2 top-2 rounded-full bg-brand px-2 text-sm font-bold text-white">{inCart}</span>}
                    <span className="pr-8 font-semibold leading-snug">{p.name}</span>
                    <span>
                      <span className="num block text-lg font-bold">{p.sellingPricePaise > 0 ? formatINR(p.sellingPricePaise) : t("Set price")}</span>
                      <span className={`text-sm ${out ? "font-semibold text-danger" : p.quantity < p.minStock ? "text-warn" : "text-muted"}`}>
                        {out ? t("Out of stock") : t("{qty} left", { qty: formatQty(p.quantity, p.unit, locale) })}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {shown.length === 0 && <p className="py-6 text-center text-muted">{t("No products found. Add a new product in Inventory.")}</p>}
        </Card>
      </div>

      <div id="cart" className="lg:sticky lg:top-6">
        <Card className="flex flex-col gap-4">
          <h2 className="text-xl font-bold">{t("Current bill")}</h2>
          {lines.length === 0 ? (
            <p className="rounded-xl border border-dashed border-line p-6 text-center text-muted">{t("Tap a product to start the bill.")}</p>
          ) : (
            <ul className="divide-y divide-line">
              {lines.map(({ p, qty }) => (
                <li key={p.id} className="flex items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{p.name}</p>
                    {p.sellingPricePaise > 0 ? (
                      <p className="num text-sm text-muted">
                        {formatINR(p.sellingPricePaise)} × {formatQty(qty, p.unit, locale)}
                      </p>
                    ) : (
                      <label className="num flex items-center gap-1 text-sm text-muted">
                        ₹
                        <input
                          aria-label={t("{name} selling price", { name: p.name })}
                          inputMode="decimal"
                          placeholder={t("Set price")}
                          value={prices[p.id] ?? ""}
                          onChange={(e) => setPrices((x) => ({ ...x, [p.id]: e.target.value }))}
                          className="h-9 w-20 rounded-lg border border-line px-2 text-base"
                        />
                        × {formatQty(qty, p.unit, locale)}
                      </label>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <button type="button" aria-label={t("Less {name}", { name: p.name })} onClick={() => setQty(p.id, qty - stepOf(p.unit))} className="flex h-11 w-11 items-center justify-center rounded-full border border-line hover:border-brand">
                      <MinusIcon size={18} />
                    </button>
                    <input
                      aria-label={t("{name} quantity", { name: p.name })}
                      inputMode="decimal"
                      value={qty}
                      onChange={(e) => setQty(p.id, Number(e.target.value) || 0)}
                      className="num h-11 w-14 rounded-lg border border-line text-center font-bold"
                    />
                    <button type="button" aria-label={t("More {name}", { name: p.name })} onClick={() => setQty(p.id, qty + stepOf(p.unit))} className="flex h-11 w-11 items-center justify-center rounded-full border border-line hover:border-brand">
                      <PlusIcon size={18} />
                    </button>
                  </div>
                  <p className="num w-20 text-right font-bold">{formatINR(lineTotalPaise(qty, unitPaise(p)))}</p>
                </li>
              ))}
            </ul>
          )}

          <div role="group" aria-label={t("How is the customer paying?")} className="grid grid-cols-4 gap-2">
            {METHODS.map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={method === m}
                onClick={() => setMethod(m)}
                className={`min-h-12 rounded-xl border px-1 text-base font-semibold ${method === m ? "border-brand bg-brand text-white" : "border-line bg-card hover:border-brand"}`}
              >
                {t(PAYMENT_LABEL[m])}
              </button>
            ))}
          </div>
          {needsCustomer && (
            <div className="flex flex-col gap-3">
              <label className="flex flex-col gap-1 text-base font-semibold">
                {t("Customer")}
                <select value={customerId} onChange={(e) => setCustomerId(e.target.value)} className={input}>
                  <option value="">{t("Choose…")}</option>
                  <option value="new">{t("+ New customer")}</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.balancePaise > 0 ? t("{name} (owes {amount})", { name: c.name, amount: formatINR(c.balancePaise) }) : c.name}
                    </option>
                  ))}
                </select>
              </label>
              {customerId === "new" && (
                <>
                  <label className="flex flex-col gap-1 text-base font-semibold">
                    {t("Customer name")}
                    <input autoComplete="name" value={newName} onChange={(e) => setNewName(e.target.value)} className={input} />
                  </label>
                  <label className="flex flex-col gap-1 text-base font-semibold">
                    {t("Mobile number")}
                    <input type="tel" inputMode="tel" autoComplete="tel" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} placeholder="98765 43210" className={input} />
                  </label>
                </>
              )}
              {selected && !selected.phone && (
                <label className="flex flex-col gap-1 text-base font-semibold">
                  {t("Mobile number")}
                  <input type="tel" inputMode="tel" value={fixPhone} onChange={(e) => setFixPhone(e.target.value)} placeholder="98765 43210" className={input} />
                  <span className="text-sm font-normal text-muted">{t("No mobile on file for this customer yet.")}</span>
                </label>
              )}
              {selected?.phone && <p className="text-base text-muted">{t("Mobile: {phone}", { phone: selected.phone })}</p>}
              {method === "mixed" && (
                <label className="flex flex-col gap-1 text-base font-semibold">
                  {t("Paid now (₹)")}
                  <input inputMode="decimal" value={paid} onChange={(e) => setPaid(e.target.value)} placeholder={t("e.g. 100")} className={input} />
                </label>
              )}
            </div>
          )}

          <div className="flex items-baseline justify-between border-t border-line pt-4">
            <span className="text-lg font-semibold">{t("Total")}</span>
            <span className="num text-[26px] font-bold sm:text-[32px]">{formatINR(total)}</span>
          </div>
          {error && (
            <p role="alert" className="rounded-xl bg-danger-soft p-3 text-base font-medium text-danger">
              {error}
            </p>
          )}
          <button
            type="button"
            disabled={pending || lines.length === 0}
            onClick={save}
            className="min-h-14 rounded-xl bg-brand text-xl font-bold text-white shadow-lg shadow-emerald-900/20 transition enabled:hover:bg-brand-dark disabled:opacity-40"
          >
            {pending ? t("Saving…") : t("Save bill · {total}", { total: formatINR(total) })}
          </button>
        </Card>
      </div>

      {lines.length > 0 && (
        <a
          href="#cart"
          className="num fixed inset-x-4 bottom-20 z-30 flex min-h-14 items-center justify-between rounded-2xl bg-slate-900 px-5 text-lg font-bold text-white shadow-xl lg:hidden"
        >
          <span>{t("{n} items", { n: lines.length })}</span>
          <span>{t("{total} · View bill →", { total: formatINR(total) })}</span>
        </a>
      )}
    </div>
  );
}

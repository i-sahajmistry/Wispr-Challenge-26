"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { CheckIcon } from "@/components/ui/icons";
import { Card } from "@/components/ui/kit";
import { loadDemoShop, openShop } from "./actions";
import { UNITS, type Starter, type Unit } from "./starters";

const STEPS = ["Shop", "Products", "Suppliers", "Money", "Open"] as const;
const COST_KINDS = [
  { kind: "rent", title: "Shop rent" },
  { kind: "salary", title: "Helper salary" },
  { kind: "electricity", title: "Electricity bill" },
] as const;

const field = "min-h-12 w-full rounded-xl border border-line bg-card px-3 text-lg outline-none focus:border-brand focus:ring-2 focus:ring-brand-soft";
const small = "min-h-11 w-full rounded-lg border border-line bg-card px-2 text-base outline-none focus:border-brand";
const btn = "min-h-12 rounded-xl px-6 text-base font-bold disabled:opacity-40";

type Row = { on: boolean; buy: string; sell: string; qty: string };
type Custom = { name: string; category: string; unit: Unit; buy: number; sell: number; qty: number };
type Sup = { name: string; phone: string; creditDays: string };
type Cost = { kind: (typeof COST_KINDS)[number]["kind"]; title: string; amount: string; day: string };

const num = (v: string) => Number(v) || 0;

export default function Wizard({ starters, currentShop }: { starters: Starter[]; currentShop: string | null }) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  const [shop, setShop] = useState({ name: "", city: "", phone: "" });
  const [rows, setRows] = useState<Record<string, Row>>(() => Object.fromEntries(starters.map((s) => [s.name, { on: false, buy: String(s.buy), sell: String(s.sell), qty: "" }])));
  const [custom, setCustom] = useState<Custom[]>([]);
  const [draft, setDraft] = useState({ name: "", category: "", unit: "packet" as Unit, buy: "", sell: "", qty: "" });
  const [category, setCategory] = useState(starters[0]?.category ?? "");
  const [sups, setSups] = useState<Sup[]>([{ name: "", phone: "", creditDays: "0" }]);
  const [catSup, setCatSup] = useState<Record<string, number>>({});
  const [cash, setCash] = useState({ drawer: "", bank: "" });
  const [costs, setCosts] = useState<Cost[]>(COST_KINDS.map((c) => ({ ...c, amount: "", day: "" })));
  const [sure, setSure] = useState(!currentShop);

  const categories = useMemo(() => [...new Set(starters.map((s) => s.category))], [starters]);
  const picked = starters.filter((s) => rows[s.name].on);
  const supList = sups.filter((s) => s.name.trim());
  const patch = (name: string, p: Partial<Row>) => setRows((r) => ({ ...r, [name]: { ...r[name], ...p } }));

  const problem = (): string => {
    if (step === 0 && (!shop.name.trim() || !shop.city.trim())) return "Enter the shop name and city.";
    if (step === 1 && picked.length + custom.length === 0) return "Pick at least one product.";
    if (step === 1 && picked.some((p) => !(num(rows[p.name].buy) > 0) || !(num(rows[p.name].sell) > 0))) return "Every selected product needs a buying and a selling price.";
    if (step === 3 && costs.some((c) => num(c.amount) > 0 && !c.day)) return "Pick the next due date for each cost you entered.";
    return "";
  };
  const next = () => {
    const e = problem();
    setError(e);
    if (!e) setStep(step + 1);
  };

  const addCustom = () => {
    if (!draft.name.trim() || !draft.category.trim() || !(num(draft.buy) > 0) || !(num(draft.sell) > 0)) return setError("Name, category, buying and selling price are required.");
    setError("");
    setCustom([...custom, { name: draft.name.trim(), category: draft.category.trim(), unit: draft.unit, buy: num(draft.buy), sell: num(draft.sell), qty: num(draft.qty) }]);
    setDraft({ ...draft, name: "", buy: "", sell: "", qty: "" });
  };

  const submit = () =>
    start(async () => {
      setError("");
      const keyed = supList.map((s, i) => ({ ...s, key: `s${i}` }));
      const supFor = (cat: string) => (keyed.length ? keyed[Math.min(catSup[cat] ?? 0, keyed.length - 1)].key : undefined);
      const r = await openShop({
        store: shop,
        suppliers: keyed.map((s) => ({ key: s.key, name: s.name, phone: s.phone, creditDays: Math.floor(num(s.creditDays)) })),
        products: [
          ...picked.map((s) => ({ name: s.name, category: s.category, unit: s.unit, buy: num(rows[s.name].buy), sell: num(rows[s.name].sell), qty: num(rows[s.name].qty), min: 0, supplierKey: supFor(s.category), packSize: s.packSize, shelfLifeDays: s.shelfLifeDays, essential: s.essential, aliases: s.aliases })),
          ...custom.map((c) => ({ ...c, min: 0, supplierKey: supFor(c.category) })),
        ],
        cash: { drawer: num(cash.drawer), bank: num(cash.bank) },
        fixedCosts: costs.map((c) => ({ kind: c.kind, title: c.title, amount: num(c.amount), day: Number(c.day.slice(8)) || 1, dueOn: c.day })),
      });
      if (!r.ok) return setError(r.error);
      router.push("/");
      router.refresh();
    });

  const demo = () => {
    if (currentShop && !confirm("Replace the current shop with the demo shop (Gupta Kirana Store)?")) return;
    start(async () => {
      const r = await loadDemoShop();
      if (!r.ok) return setError(r.error);
      router.push("/");
      router.refresh();
    });
  };

  const shown = starters.filter((s) => s.category === category);
  const usedCats = [...new Set([...picked.map((p) => p.category), ...custom.map((c) => c.category)])];

  return (
    <div className="flex flex-col gap-6">
      {!currentShop && (
        <Card className="flex flex-wrap items-center justify-between gap-4">
          <p className="text-lg">
            <b>Just looking around?</b>
            <span className="block text-base text-muted">Try a ready-made demo shop with three months of sales, credit and suppliers.</span>
          </p>
          <button type="button" disabled={pending} onClick={demo} className={`${btn} border border-line bg-card hover:border-brand`}>
            {pending ? "Loading…" : "Try the demo shop"}
          </button>
        </Card>
      )}

      <ol className="flex items-center gap-2 overflow-x-auto" aria-label="Setup steps">
        {STEPS.map((s, i) => (
          <li key={s} className="flex shrink-0 items-center gap-2" aria-current={i === step ? "step" : undefined}>
            <span className={`flex h-9 w-9 items-center justify-center rounded-full text-base font-bold ${i < step ? "bg-brand text-white" : i === step ? "bg-slate-900 text-white" : "bg-line text-muted"}`}>
              {i < step ? <CheckIcon size={18} /> : i + 1}
            </span>
            <span className={`text-base font-semibold ${i === step ? "text-ink" : "text-muted"}`}>{s}</span>
            {i < STEPS.length - 1 && <span className="mx-1 h-px w-6 bg-line" />}
          </li>
        ))}
      </ol>

      <Card className="flex flex-col gap-5">
        {step === 0 && (
          <>
            <h2 className="text-2xl font-bold">Your shop</h2>
            <label className="flex flex-col gap-1 font-semibold">Shop name<input value={shop.name} onChange={(e) => setShop({ ...shop, name: e.target.value })} className={field} placeholder="e.g. Gupta Kirana Store" /></label>
            <label className="flex flex-col gap-1 font-semibold">City<input value={shop.city} onChange={(e) => setShop({ ...shop, city: e.target.value })} className={field} placeholder="e.g. Lucknow" /></label>
            <label className="flex flex-col gap-1 font-semibold">Phone (optional)<input inputMode="tel" value={shop.phone} onChange={(e) => setShop({ ...shop, phone: e.target.value })} className={field} /></label>
          </>
        )}

        {step === 1 && (
          <>
            <h2 className="text-2xl font-bold">What do you sell?</h2>
            <p className="text-base text-muted">Pick a category, tick what you stock, and correct the prices and how much is on the shelf. Reorder levels are set for you.</p>
            <div className="flex flex-wrap gap-2">
              {categories.map((c) => (
                <button type="button" key={c} aria-pressed={category === c} onClick={() => setCategory(c)} className={`min-h-11 rounded-full border px-4 text-base font-semibold ${category === c ? "border-brand bg-brand text-white" : "border-line bg-card hover:border-brand"}`}>
                  {c}
                  {starters.some((s) => s.category === c && rows[s.name].on) && " ✓"}
                </button>
              ))}
            </div>
            <ul className="flex flex-col gap-2">
              {shown.map((s) => {
                const r = rows[s.name];
                return (
                  <li key={s.name} className="rounded-xl border border-line p-3">
                    <label className="flex min-h-11 items-center gap-3 text-lg font-semibold">
                      <input type="checkbox" checked={r.on} onChange={(e) => patch(s.name, { on: e.target.checked })} className="h-6 w-6 accent-brand" />
                      {s.name} <span className="text-base font-normal text-muted">per {s.unit}</span>
                    </label>
                    {r.on && (
                      <div className="mt-2 grid grid-cols-3 gap-2">
                        <label className="text-sm font-semibold">Buy ₹<input inputMode="decimal" value={r.buy} onChange={(e) => patch(s.name, { buy: e.target.value })} className={small} /></label>
                        <label className="text-sm font-semibold">Sell ₹<input inputMode="decimal" value={r.sell} onChange={(e) => patch(s.name, { sell: e.target.value })} className={small} /></label>
                        <label className="text-sm font-semibold">On shelf<input inputMode="decimal" value={r.qty} onChange={(e) => patch(s.name, { qty: e.target.value })} className={small} placeholder="0" /></label>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            <div className="flex flex-col gap-2 rounded-xl bg-page p-3">
              <h3 className="font-bold">Something else you sell?</h3>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
                <input aria-label="Product name" placeholder="Name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={`${small} col-span-2`} />
                <input aria-label="Category" list="setup-cats" placeholder="Category" value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })} className={small} />
                <datalist id="setup-cats">{categories.map((c) => <option key={c} value={c} />)}</datalist>
                <select aria-label="Unit" value={draft.unit} onChange={(e) => setDraft({ ...draft, unit: e.target.value as Unit })} className={small}>{UNITS.map((u) => <option key={u}>{u}</option>)}</select>
                <input aria-label="Buying price" inputMode="decimal" placeholder="Buy ₹" value={draft.buy} onChange={(e) => setDraft({ ...draft, buy: e.target.value })} className={small} />
                <input aria-label="Selling price" inputMode="decimal" placeholder="Sell ₹" value={draft.sell} onChange={(e) => setDraft({ ...draft, sell: e.target.value })} className={small} />
                <input aria-label="Stock" inputMode="decimal" placeholder="On shelf" value={draft.qty} onChange={(e) => setDraft({ ...draft, qty: e.target.value })} className={small} />
                <button type="button" onClick={addCustom} className={`${btn} border border-line bg-card sm:col-span-2`}>Add</button>
              </div>
              {custom.map((c, i) => (
                <p key={c.name} className="flex items-center justify-between text-base">
                  <span>{c.name} · {c.category} · ₹{c.buy}/₹{c.sell}</span>
                  <button type="button" onClick={() => setCustom(custom.filter((_, j) => j !== i))} className="font-semibold text-danger">Remove</button>
                </p>
              ))}
            </div>
            <p className="text-base font-semibold">{picked.length + custom.length} products selected</p>
          </>
        )}

        {step === 2 && (
          <>
            <h2 className="text-2xl font-bold">Who supplies you?</h2>
            <p className="text-base text-muted">Optional. Supplier bills and due dates are tracked when goods arrive.</p>
            {sups.map((s, i) => (
              <div key={i} className="grid gap-2 sm:grid-cols-3">
                <input aria-label="Supplier name" placeholder="Supplier name" value={s.name} onChange={(e) => setSups(sups.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} className={small} />
                <input aria-label="Supplier phone" inputMode="tel" placeholder="Phone" value={s.phone} onChange={(e) => setSups(sups.map((x, j) => (j === i ? { ...x, phone: e.target.value } : x)))} className={small} />
                <input aria-label="Credit days" inputMode="numeric" placeholder="Credit days" value={s.creditDays} onChange={(e) => setSups(sups.map((x, j) => (j === i ? { ...x, creditDays: e.target.value } : x)))} className={small} />
              </div>
            ))}
            <button type="button" onClick={() => setSups([...sups, { name: "", phone: "", creditDays: "0" }])} className={`${btn} self-start border border-line`}>Add another supplier</button>
            {supList.length > 1 && usedCats.map((c) => (
              <label key={c} className="flex items-center justify-between gap-3 text-base font-semibold">
                {c} comes from
                <select value={catSup[c] ?? 0} onChange={(e) => setCatSup({ ...catSup, [c]: Number(e.target.value) })} className={`${small} max-w-xs`}>
                  {supList.map((s, i) => <option key={i} value={i}>{s.name}</option>)}
                </select>
              </label>
            ))}
          </>
        )}

        {step === 3 && (
          <>
            <h2 className="text-2xl font-bold">Money</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 font-semibold">Cash in the drawer ₹<input inputMode="decimal" value={cash.drawer} onChange={(e) => setCash({ ...cash, drawer: e.target.value })} className={field} /></label>
              <label className="flex flex-col gap-1 font-semibold">Bank / UPI balance ₹<input inputMode="decimal" value={cash.bank} onChange={(e) => setCash({ ...cash, bank: e.target.value })} className={field} /></label>
            </div>
            <h3 className="text-lg font-bold">Monthly bills</h3>
            {costs.map((c, i) => (
              <div key={c.kind} className="grid gap-2 sm:grid-cols-[1fr_1fr_1fr]">
                <span className="self-center font-semibold">{c.title}</span>
                <input aria-label={`${c.title} amount`} inputMode="decimal" placeholder="₹ per month" value={c.amount} onChange={(e) => setCosts(costs.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} className={small} />
                <input aria-label={`${c.title} next due date`} type="date" value={c.day} onChange={(e) => setCosts(costs.map((x, j) => (j === i ? { ...x, day: e.target.value } : x)))} className={small} />
              </div>
            ))}
          </>
        )}

        {step === 4 && (
          <>
            <h2 className="text-2xl font-bold">Ready to open</h2>
            <ul className="list-disc pl-6 text-lg">
              <li>{shop.name}, {shop.city}</li>
              <li>{picked.length + custom.length} products, {supList.length} suppliers</li>
              <li>Cash ₹{num(cash.drawer)} · bank ₹{num(cash.bank)}</li>
              <li>{costs.filter((c) => num(c.amount) > 0).length} monthly bills</li>
            </ul>
            {currentShop && (
              <label className="flex items-center gap-3 rounded-xl bg-danger-soft p-3 font-semibold text-danger">
                <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} className="h-6 w-6" />
                I understand this replaces everything recorded for {currentShop}.
              </label>
            )}
          </>
        )}

        {error && <p role="alert" className="rounded-xl bg-danger-soft p-3 text-base font-medium text-danger">{error}</p>}
        <div className="flex justify-between gap-3 border-t border-line pt-4">
          <button type="button" disabled={step === 0 || pending} onClick={() => { setError(""); setStep(step - 1); }} className={`${btn} border border-line`}>Back</button>
          {step < STEPS.length - 1 ? (
            <button type="button" onClick={next} className={`${btn} bg-brand text-white hover:bg-brand-dark`}>Next</button>
          ) : (
            <button type="button" disabled={pending || !sure} onClick={submit} className={`${btn} bg-brand text-white hover:bg-brand-dark`}>{pending ? "Opening…" : "Open my shop"}</button>
          )}
        </div>
      </Card>
    </div>
  );
}

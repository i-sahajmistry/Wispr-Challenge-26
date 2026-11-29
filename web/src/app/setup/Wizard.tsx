"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { loadDemoAction, onboardAction } from "@/app/actions";
import { CheckIcon, PlusIcon } from "@/components/ui/icons";
import { Card } from "@/components/ui/kit";
import { unitName } from "@/lib/format";
import { useI18n } from "@/lib/i18n/client";
import { emoji, slug } from "./art";
import { norm, type Draft } from "@/lib/setupAgent/draft";
import Dictate, { type DictateKind } from "./Dictate";

export type Starter = {
  name: string;
  category: string;
  unit: "kg" | "litre" | "packet" | "piece" | "bottle" | "dozen";
  buy: number;
  sell: number;
  min: number;
  pop: number;
  packSize: number;
  shelfLifeDays: number | null;
  essential: boolean;
  aliases: string[];
};

type Row = { on: boolean; buy: string; qty: string; min: string };
type Custom = Starter & { qty: number };
type Sup = { name: string; phone: string; creditDays: string };
type Cost = { kind: "rent" | "salary" | "electricity" | "other"; title: string; amount: string; day: string };

// i18n keys: the step names below are translated at render.
const STEPS = ["Shop", "Products", "Suppliers", "Money", "Open"];
const field = "min-h-12 w-full rounded-xl border border-line bg-card px-3 text-lg outline-none focus:border-brand focus:ring-2 focus:ring-brand-soft";
const small = "min-h-11 w-full rounded-lg border border-line bg-card px-2 text-base outline-none focus:border-brand";
const btn = "min-h-12 rounded-xl px-6 text-base font-bold disabled:opacity-40";

export default function Wizard({ starters, currentShop, hasData, speechInput, prefill, onExit }: { onExit?: () => void; starters: Starter[]; currentShop: string | null; hasData: boolean; speechInput: "server" | "browser"; prefill?: Draft }) {
  const router = useRouter();
  const { t, locale } = useI18n();
  const [step, setStep] = useState(0);
  const [shop, setShop] = useState(prefill?.shop ?? { name: "", city: "", phone: "" });
  // Nothing starts ticked; the owner picks what they sell.
  const [rows, setRows] = useState<Record<string, Row>>(() =>
    Object.fromEntries(
      starters.map((s) => {
        const p = prefill?.products.find((x) => norm(x.name) === norm(s.name));
        return [s.name, { on: Boolean(p), buy: String(p?.buy ?? s.buy), qty: String(p?.qty ?? Math.max(s.min * 2, 0)), min: String(s.min) }];
      }),
    ),
  );
  // Products said by voice that are not in the starter list.
  const [custom, setCustom] = useState<Custom[]>(() =>
    (prefill?.products ?? [])
      .filter((p) => !starters.some((s) => norm(s.name) === norm(p.name)))
      .map((p) => ({ name: p.name, category: p.category, unit: p.unit, buy: p.buy, sell: 0, qty: p.qty, min: 0, pop: 0, packSize: 1, shelfLifeDays: null, essential: false, aliases: [] })),
  );
  const [draft, setDraft] = useState({ name: "", category: "", unit: "packet" as Starter["unit"], buy: "", qty: "" });
  const [sups, setSups] = useState<Sup[]>(() =>
    prefill?.suppliers.length ? prefill.suppliers.map((s) => ({ name: s.name, phone: s.phone ?? "", creditDays: String(s.creditDays) })) : [{ name: "", phone: "", creditDays: "0" }],
  );
  const [catSup, setCatSup] = useState<Record<string, number>>({});
  const [cash, setCash] = useState({ drawer: prefill?.cash.drawer ? String(prefill.cash.drawer) : "", bank: prefill?.cash.bank ? String(prefill.cash.bank) : "" });
  const [costs, setCosts] = useState<Cost[]>(() => {
    const base: Cost[] = [
      { kind: "rent", title: "Shop rent", amount: "", day: "" },
      { kind: "salary", title: "Helper salary", amount: "", day: "" },
      { kind: "electricity", title: "Electricity bill", amount: "", day: "" },
    ];
    for (const c of prefill?.costs ?? []) {
      const at = c.kind === "other" ? -1 : base.findIndex((b) => b.kind === c.kind);
      const row: Cost = { kind: c.kind, title: at >= 0 ? base[at].title : c.title, amount: c.amount ? String(c.amount) : "", day: c.dueOn ?? "" };
      if (at >= 0) base[at] = row;
      else base.push(row);
    }
    return base;
  });
  const [sure, setSure] = useState(!hasData);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const [today] = useState(() => new Date(Date.now() + 19_800_000).toISOString().slice(0, 10));

  const categories = useMemo(() => [...new Set([...starters.map((s) => s.category), ...custom.map((c) => c.category)])], [starters, custom]);
  const picked = starters.filter((s) => rows[s.name]?.on);
  const count = picked.length + custom.length;
  const usedCats = [...new Set([...picked.map((p) => p.category), ...custom.map((c) => c.category)])];
  const setRow = (name: string, patch: Partial<Row>) => setRows((r) => ({ ...r, [name]: { ...r[name], ...patch } }));

  const mic = (kind: DictateKind, label: string, onText: (v: string) => void) => <Dictate provider={speechInput} kind={kind} label={label} onText={onText} onError={setError} />;
  const [heard, setHeard] = useState("");
  // "chawal, dal, Maggi aur doodh" → ticks every starter product whose name or alias matches a phrase.
  const tickByVoice = (said: string) => {
    const phrases = said.toLowerCase().split(/[,।\n]|\band\b|\baur\b|और/).map((x) => x.trim().replace(/[.]+$/, "")).filter((x) => x.length >= 3);
    const hit = starters.filter((st) => phrases.some((ph) => [st.name, ...st.aliases].some((a) => { a = a.toLowerCase(); return a.includes(ph) || (a.length >= 3 && ph.includes(a)); })));
    hit.forEach((st) => setRow(st.name, { on: true }));
    setHeard(hit.length ? t("Ticked {n}: {names}. Open a category to see them.", { n: hit.length, names: hit.slice(0, 6).map((h) => h.name).join(", ") }) : t("Heard “{said}” but found no matching product. Try the product names, like “chawal, dal, Maggi”.", { said }));
  };

  const stepError = (): string => {
    if (step === 0 && (!shop.name.trim() || !shop.city.trim())) return t("Enter the shop name and city.");
    if (step === 3 && costs.some((c) => Number(c.amount) > 0 && !c.day)) return t("Pick the next due date for each cost you entered.");
    if (step === 1 && count === 0) return t("Pick at least one product.");
    if (step === 1 && picked.some((p) => !(Number(rows[p.name].buy) > 0))) return t("Every selected product needs a buying price.");
    return "";
  };
  const next = () => {
    const e = stepError();
    setError(e);
    if (!e) setStep(step + 1);
  };

  const submit = () =>
    start(async () => {
      setError("");
      const supList = sups.map((s, i) => ({ ...s, key: `s${i}` })).filter((s) => s.name.trim());
      const supFor = (cat: string) => (supList.length ? supList[Math.min(catSup[cat] ?? 0, supList.length - 1)].key : undefined);
      const r = await onboardAction({
        store: shop,
        suppliers: supList.map((s) => ({ key: s.key, name: s.name, phone: s.phone, creditDays: Number(s.creditDays) || 0 })),
        products: [
          ...picked.map((s) => {
            const row = rows[s.name];
            return { name: s.name, category: s.category, unit: s.unit, buy: Number(row.buy), sell: 0, qty: Number(row.qty) || 0, min: Number(row.min) || 0, supplierKey: supFor(s.category), packSize: s.packSize, shelfLifeDays: s.shelfLifeDays, essential: s.essential, aliases: s.aliases };
          }),
          ...custom.map((c) => ({ name: c.name, category: c.category, unit: c.unit, buy: c.buy, sell: 0, qty: c.qty, min: c.min, supplierKey: supFor(c.category), aliases: [] })),
        ],
        cash: { drawer: Number(cash.drawer) || 0, bank: Number(cash.bank) || 0 },
        fixedCosts: costs.map((c) => ({ kind: c.kind, title: c.title, amount: Number(c.amount) || 0, day: Number(c.day.slice(8)) || 1, dueOn: c.day })),
      });
      if (!r.ok) return setError(r.error);
      router.push("/");
      router.refresh();
    });

  const addCustom = () => {
    if (!draft.name.trim() || !draft.category.trim() || !(Number(draft.buy) > 0)) return setError(t("Name, category and buying price are required."));
    setError("");
    setCustom([...custom, { name: draft.name.trim(), category: draft.category.trim(), unit: draft.unit, buy: Number(draft.buy), sell: 0, qty: Number(draft.qty) || 0, min: 0, pop: 0, packSize: 1, shelfLifeDays: null, essential: false, aliases: [] }]);
    setDraft({ ...draft, name: "", buy: "", qty: "" });
  };

  return (
    <div className="flex flex-col gap-6">
      {!currentShop && (
        <Card className="flex flex-wrap items-center justify-between gap-4 bg-gradient-to-r from-sky-50 to-white">
          <p className="text-lg">
            <b>{t("Just looking around?")}</b>
            <span className="block text-base text-muted">{t("Try a ready-made demo shop with three months of sales, credit and suppliers. You can replace it with your own shop any time.")}</span>
          </p>
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await loadDemoAction();
                if (!r.ok) return setError(r.error);
                router.push("/");
                router.refresh();
              })
            }
            className={`${btn} border border-line bg-card hover:border-brand`}
          >
            {pending ? t("Loading…") : t("Try the demo shop")}
          </button>
        </Card>
      )}
      {currentShop && (
        <Card className="flex flex-wrap items-center justify-between gap-4 bg-gradient-to-r from-emerald-50 to-white">
          <p className="text-lg">
            {t("Shop currently showing: {name}", { name: currentShop })}
            <span className="block text-base text-muted">{t("This is demo data or your shop. Starting a new shop removes the old data.")}</span>
          </p>
        </Card>
      )}

      <ol className="flex items-center gap-2 overflow-x-auto" aria-label={t("Setup steps")}>
        {STEPS.map((s, i) => (
          <li key={s} className="flex shrink-0 items-center gap-2" aria-current={i === step ? "step" : undefined}>
            <span className={`flex h-9 w-9 items-center justify-center rounded-full text-base font-bold ${i < step ? "bg-brand text-white" : i === step ? "bg-slate-900 text-white" : "bg-line text-muted"}`}>
              {i < step ? <CheckIcon size={18} /> : i + 1}
            </span>
            <span className={`text-base font-semibold ${i === step ? "text-ink" : "text-muted"}`}>{t(s)}</span>
            {i < STEPS.length - 1 && <span className="mx-1 h-px w-6 bg-line" />}
          </li>
        ))}
      </ol>

      <Card className="flex flex-col gap-5">
        {step === 0 && (
          <>
            <h2 className="text-2xl font-bold">{t("About your shop")}</h2>
            <label className="relative flex flex-col gap-1 font-semibold">{t("Shop name")}<input value={shop.name} onChange={(e) => setShop({ ...shop, name: e.target.value })} className={`${field} pr-14`} placeholder={t("e.g. Sharma General Store")} />{mic("text", t("Shop name"), (v) => setShop((x) => ({ ...x, name: v })))}</label>
            <label className="relative flex flex-col gap-1 font-semibold">{t("City")}<input value={shop.city} onChange={(e) => setShop({ ...shop, city: e.target.value })} className={`${field} pr-14`} placeholder={t("e.g. Kanpur")} />{mic("text", t("City"), (v) => setShop((x) => ({ ...x, city: v })))}</label>
            <label className="relative flex flex-col gap-1 font-semibold">{t("Phone (optional)")}<input inputMode="tel" value={shop.phone} onChange={(e) => setShop({ ...shop, phone: e.target.value })} className={`${field} pr-14`} />{mic("phone", t("Phone (optional)"), (v) => setShop((x) => ({ ...x, phone: v })))}</label>
          </>
        )}

        {step === 1 && (
          <>
            <div>
              <h2 className="text-2xl font-bold">{t("What do you sell?")}</h2>
              <p className="text-muted">{t("Keep a tick on what you sell. You can change prices and the stock you have now. {n} selected.", { n: count })}</p>
            </div>
            <div className="relative rounded-xl border border-dashed border-brand bg-brand-soft/30 p-3 pr-16">
              <p className="font-semibold">{t("Say what you sell")}</p>
              <p className="text-sm text-muted">{t("Tap the mic and say the names, like “chawal, dal, Maggi, doodh”.")}</p>
              {heard && <p role="status" className="mt-1 text-sm font-medium text-brand-dark">{heard}</p>}
              <Dictate provider={speechInput} kind="text" label={t("what you sell")} onText={tickByVoice} onError={setError} />
            </div>
            {categories.map((cat) => {
              const inCat = starters.filter((s) => s.category === cat);
              const mine = custom.filter((c) => c.category === cat);
              const allOn = inCat.every((s) => rows[s.name].on);
              return (
                <details key={cat} className="rounded-xl border border-line">
                  <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-3 bg-page px-4 py-2">
                    <h3 className="font-bold">{t(cat)} <span className="text-sm font-normal text-muted">({inCat.filter((x) => rows[x.name].on).length + mine.length}/{inCat.length + mine.length})</span></h3>
                    {inCat.length > 0 && (
                      <button type="button" className="min-h-11 text-base font-semibold text-brand-dark hover:underline" onClick={(e) => { e.preventDefault(); inCat.forEach((s) => setRow(s.name, { on: !allOn })); }}>
                        {allOn ? t("Clear all") : t("Select all")}
                      </button>
                    )}
                  </summary>
                  <ul className="grid gap-3 p-3 sm:grid-cols-2 lg:grid-cols-3">
                    {inCat.map((s) => {
                      const r = rows[s.name];
                      return (
                        <li key={s.name} className={`flex flex-col gap-2 rounded-xl border-2 p-3 ${r.on ? "border-brand bg-brand-soft/30" : "border-line"}`}>
                          <label htmlFor={`p-${s.name}`} className="flex cursor-pointer items-center gap-3">
                            <span aria-hidden className="relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-page text-4xl">
                              {emoji(s.name)}
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={`/products/${slug(s.name)}.jpg`} alt="" loading="lazy" onError={(e) => (e.currentTarget.style.display = "none")} className="absolute inset-0 h-full w-full bg-white object-contain" />
                            </span>
                            <span className="flex-1 font-medium">{s.name}<span className="block text-sm text-muted">{t(cat)} · / {unitName(s.unit, false, locale)}</span></span>
                            <input id={`p-${s.name}`} type="checkbox" checked={r.on} onChange={(e) => setRow(s.name, { on: e.target.checked })} className="h-6 w-6 accent-emerald-600" />
                          </label>
                          {r.on && (
                            <div className="grid grid-cols-2 gap-2">
                              <label className="text-sm text-muted">{t("Buy ₹")}<input aria-label={t("{name} buying price", { name: s.name })} inputMode="decimal" value={r.buy} onChange={(e) => setRow(s.name, { buy: e.target.value })} className={small} /></label>
                              <label className="text-sm text-muted">{t("In stock")}<input aria-label={t("{name} stock", { name: s.name })} inputMode="decimal" value={r.qty} onChange={(e) => setRow(s.name, { qty: e.target.value })} className={small} /></label>
                            </div>
                          )}
                        </li>
                      );
                    })}
                    {mine.map((c) => (
                      <li key={c.name} className="flex items-center justify-between rounded-xl border-2 border-line p-3">
                        <span className="font-medium">{c.name} <span className="text-sm text-muted">· ₹{c.buy} · {c.qty} {unitName(c.unit, c.qty !== 1, locale)}</span></span>
                        <button type="button" className="min-h-11 text-base font-semibold text-danger" onClick={() => setCustom(custom.filter((x) => x !== c))}>{t("Remove")}</button>
                      </li>
                    ))}
                  </ul>
                </details>
              );
            })}
            <section aria-label={t("Add your own product")} className="rounded-xl border border-dashed border-line p-4">
              <h3 className="mb-3 flex items-center gap-2 font-bold"><PlusIcon size={20} /> {t("Add your own product")}</h3>
              <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
                <input aria-label={t("Product name")} placeholder={t("Name")} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={`${small} sm:col-span-2`} />
                <input aria-label={t("Category")} list="wiz-cats" placeholder={t("Category")} value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })} className={small} />
                <datalist id="wiz-cats">{categories.map((c) => <option key={c} value={c} />)}</datalist>
                <select aria-label={t("Unit")} value={draft.unit} onChange={(e) => setDraft({ ...draft, unit: e.target.value as Starter["unit"] })} className={small}>
                  {["kg", "litre", "packet", "piece", "bottle", "dozen"].map((u) => <option key={u} value={u}>{unitName(u, false, locale)}</option>)}
                </select>
                <input aria-label={t("Buying price")} inputMode="decimal" placeholder={t("Buy ₹")} value={draft.buy} onChange={(e) => setDraft({ ...draft, buy: e.target.value })} className={small} />
                <input aria-label={t("Stock")} inputMode="decimal" placeholder={t("In stock")} value={draft.qty} onChange={(e) => setDraft({ ...draft, qty: e.target.value })} className={small} />
                <button type="button" onClick={addCustom} className={`${btn} bg-slate-900 text-white`}>{t("Add")}</button>
              </div>
            </section>
          </>
        )}

        {step === 2 && (
          <>
            <div>
              <h2 className="text-2xl font-bold">{t("Who supplies your stock?")}</h2>
              <p className="text-muted">{t("Add your suppliers and their credit days so we can track what you owe. You can add more later.")}</p>
            </div>
            {sups.map((s, i) => (
              <div key={i} className="grid gap-3 sm:grid-cols-[2fr_1.5fr_1fr_auto]">
                <input aria-label={t("Supplier name")} placeholder={t("Supplier name")} value={s.name} onChange={(e) => setSups(sups.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} className={small} />
                <input aria-label={t("Supplier phone")} inputMode="tel" placeholder={t("Phone")} value={s.phone} onChange={(e) => setSups(sups.map((x, j) => (j === i ? { ...x, phone: e.target.value } : x)))} className={small} />
                <input aria-label={t("Credit days")} inputMode="numeric" placeholder={t("Credit days")} value={s.creditDays} onChange={(e) => setSups(sups.map((x, j) => (j === i ? { ...x, creditDays: e.target.value } : x)))} className={small} />
                <button type="button" disabled={sups.length === 1} onClick={() => setSups(sups.filter((_, j) => j !== i))} className="min-h-11 px-2 text-base font-semibold text-danger disabled:opacity-30">{t("Remove")}</button>
              </div>
            ))}
            <button type="button" onClick={() => setSups([...sups, { name: "", phone: "", creditDays: "0" }])} className={`${btn} self-start border border-line`}>+ {t("Another supplier")}</button>
            {sups.filter((s) => s.name.trim()).length > 1 && (
              <div className="rounded-xl bg-page p-4">
                <h3 className="mb-2 font-bold">{t("Which supplier gives what?")}</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  {usedCats.map((cat) => (
                    <label key={cat} className="flex items-center justify-between gap-3 font-medium">
                      {t(cat)}
                      <select value={catSup[cat] ?? 0} onChange={(e) => setCatSup({ ...catSup, [cat]: Number(e.target.value) })} className={`${small} max-w-[60%]`}>
                        {sups.map((s, i) => s.name.trim() && <option key={i} value={i}>{s.name}</option>)}
                      </select>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {step === 3 && (
          <>
            <div>
              <h2 className="text-2xl font-bold">{t("Where is your money, what are your costs?")}</h2>
              <p className="text-muted">{t("How much is in the cash drawer and the bank today, and your fixed monthly costs.")}</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="relative flex flex-col gap-1 font-semibold">{t("In the cash drawer now (₹)")}<input inputMode="decimal" value={cash.drawer} onChange={(e) => setCash({ ...cash, drawer: e.target.value })} className={`${field} pr-14`} placeholder="0" />{mic("number", t("In the cash drawer now (₹)"), (v) => setCash((x) => ({ ...x, drawer: v })))}</label>
              <label className="relative flex flex-col gap-1 font-semibold">{t("In the bank / UPI now (₹)")}<input inputMode="decimal" value={cash.bank} onChange={(e) => setCash({ ...cash, bank: e.target.value })} className={`${field} pr-14`} placeholder="0" />{mic("number", t("In the bank / UPI now (₹)"), (v) => setCash((x) => ({ ...x, bank: v })))}</label>
            </div>
            <h3 className="font-bold">{t("Monthly costs")}</h3>
            {costs.map((c, i) => (
              <div key={i} className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[1fr_140px_170px]">
                <span className="font-medium">{t(c.title)}</span>
                <label className="relative text-sm text-muted">{t("Amount (₹)")}<input aria-label={t("{title} amount", { title: t(c.title) })} inputMode="decimal" placeholder="0" value={c.amount} onChange={(e) => setCosts(costs.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} className={`${small} pr-12`} />{mic("number", t("{title} amount", { title: t(c.title) }), (v) => setCosts((cs) => cs.map((x, j) => (j === i ? { ...x, amount: v } : x))))}</label>
                <label className="text-sm text-muted">{t("Next due date")}<input type="date" min={today} aria-label={t("{title} next due date", { title: t(c.title) })} value={c.day} onChange={(e) => setCosts(costs.map((x, j) => (j === i ? { ...x, day: e.target.value } : x)))} className={small} /></label>
              </div>
            ))}
            <p className="text-sm text-muted">{t("Leave a cost empty and it will not be counted. Pick the next date it is due; it then repeats every month on that day.")}</p>
          </>
        )}

        {step === 4 && (
          <>
            <h2 className="text-2xl font-bold">{t("Everything is ready")}</h2>
            <ul className="grid gap-3 sm:grid-cols-2">
              <li className="rounded-xl bg-page p-4"><span className="text-muted">{t("Shop")}</span><br /><b className="text-xl">{shop.name}</b>, {shop.city}</li>
              <li className="rounded-xl bg-page p-4"><span className="text-muted">{t("Products")}</span><br /><b className="num text-xl">{count}</b> {t("in {n} categories", { n: usedCats.length })}</li>
              <li className="rounded-xl bg-page p-4"><span className="text-muted">{t("Suppliers")}</span><br /><b className="num text-xl">{sups.filter((s) => s.name.trim()).length}</b></li>
              <li className="rounded-xl bg-page p-4"><span className="text-muted">{t("Opening money")}</span><br /><b className="num text-xl">₹{(Number(cash.drawer) || 0) + (Number(cash.bank) || 0)}</b> {t("(cash drawer + bank)")}</li>
            </ul>
            <p className="text-muted">{t("Once the shop is open, make your first bill from Sell. Forecasts and “What to Buy” get smarter after a few days of sales.")}</p>
            {hasData && (
              <label className="flex items-start gap-3 rounded-xl border border-warn-mark bg-warn-soft p-4 font-medium text-warn">
                <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} className="mt-1 h-6 w-6 accent-amber-600" />
                {t("Yes, remove all current data ({shop}) and start my new shop.", { shop: currentShop ?? "" })}
              </label>
            )}
          </>
        )}

        {error && <p role="alert" className="rounded-xl bg-danger-soft p-3 text-base font-medium text-danger">{error}</p>}
        <div className="flex justify-between gap-3 border-t border-line pt-4">
          <button type="button" disabled={(step === 0 && !onExit) || pending} onClick={() => { setError(""); if (step === 0) onExit?.(); else setStep(step - 1); }} className={`${btn} border border-line`}>{t("Back")}</button>
          {step < STEPS.length - 1 ? (
            <button type="button" onClick={next} className={`${btn} bg-brand text-white hover:bg-brand-dark`}>{t("Next")}</button>
          ) : (
            <button type="button" disabled={pending || !sure} onClick={submit} className={`${btn} bg-brand text-white hover:bg-brand-dark`}>{pending ? t("Opening…") : t("Open my shop")}</button>
          )}
        </div>
      </Card>
    </div>
  );
}

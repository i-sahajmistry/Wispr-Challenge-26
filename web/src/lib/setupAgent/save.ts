import type { Starter } from "@/app/setup/Wizard";
import type { OnboardInput } from "@/lib/services/onboarding";
import { norm, type Draft } from "./draft";

/** The staged shop as the input the existing, validated onboarding action expects. */
export function toOnboardInput(d: Draft, starters: Starter[]): OnboardInput {
  const key = (name: string) => `s${d.suppliers.findIndex((s) => norm(s.name) === norm(name))}`;
  return {
    store: { name: d.shop.name.trim(), city: d.shop.city.trim(), phone: d.shop.phone || undefined },
    suppliers: d.suppliers.map((s, i) => ({ key: `s${i}`, name: s.name, phone: s.phone, creditDays: s.creditDays })),
    products: d.products.map((p) => {
      const st = starters.find((x) => norm(x.name) === norm(p.name));
      const hasSupplier = p.supplier && d.suppliers.some((s) => norm(s.name) === norm(p.supplier!));
      return {
        name: p.name, category: p.category, unit: p.unit, buy: p.buy, sell: 0, qty: p.qty, min: st?.min ?? 0,
        supplierKey: hasSupplier ? key(p.supplier!) : undefined,
        packSize: st?.packSize, shelfLifeDays: st?.shelfLifeDays, essential: st?.essential, aliases: st?.aliases ?? [],
      };
    }),
    cash: { drawer: d.cash.drawer ?? 0, bank: d.cash.bank ?? 0 },
    fixedCosts: d.costs.map((c) => ({ kind: c.kind, title: c.title, amount: c.amount, day: Number(c.dueOn?.slice(8)) || 1, dueOn: c.dueOn })),
  };
}

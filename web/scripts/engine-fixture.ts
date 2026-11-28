// Builds forecast inputs from the seed simulation in memory (no database), so the engine checks
// can backtest the forecast on the same history the demo shop has.
import { generate } from "../src/lib/db/seed";
import { productSeries, type ProductHistory } from "../src/lib/engine/demand";
import { dayList } from "../src/lib/engine/seasonality";
import { addDays, istDate } from "../src/lib/time";

export function seedHistory(now: Date, historyDays = 84) {
  const g = generate(now);
  const today = istDate(now);
  const days = dayList(addDays(today, -historyDays), historyDays);
  const inRange = new Set(days);
  const per = new Map<string, Map<string, { sold: number; received: number; net: number }>>();
  const todayNet = new Map<string, number>();
  const receipts = new Map<string, { on: string; qty: number }[]>();
  for (const m of g.movements) {
    const day = istDate(m.createdAt as Date);
    const change = Number(m.changeQty);
    if (change > 0) (receipts.get(m.productId) ?? receipts.set(m.productId, []).get(m.productId)!).push({ on: day, qty: change });
    if (day === today) {
      todayNet.set(m.productId, (todayNet.get(m.productId) ?? 0) + change);
      continue;
    }
    if (!inRange.has(day)) continue;
    const byDay = per.get(m.productId) ?? per.set(m.productId, new Map()).get(m.productId)!;
    const x = byDay.get(day) ?? { sold: 0, received: 0, net: 0 };
    if (m.reason === "sale") x.sold -= change;
    if (change > 0) x.received += change;
    x.net += change;
    byDay.set(day, x);
  }
  const shopSales = days.map(() => 0);
  const idx = new Map(days.map((d, i) => [d, i]));
  for (const s of g.sales) {
    const i = idx.get(istDate(s.createdAt as Date));
    if (i !== undefined) shopSales[i] += Number(s.totalPaise);
  }
  const suppliers = new Map(g.suppliers.map((s) => [s.id!, s]));
  const products: ProductHistory[] = g.products.map((p) => {
    const sup = p.supplierId ? suppliers.get(p.supplierId) : undefined;
    const stock = Number(p.quantity);
    return {
      id: p.id!,
      name: p.name,
      unit: p.unit,
      category: p.category,
      stock,
      costPaise: Number(p.purchasePricePaise),
      pricePaise: Number(p.sellingPricePaise),
      packSize: Number(p.packSize ?? 1),
      shelfLifeDays: p.shelfLifeDays ?? null,
      essential: !!p.essential,
      supplier: sup ? { id: sup.id!, name: sup.name, creditDays: sup.creditDays ?? 0, visitDays: sup.visitDays ?? [] } : null,
      ...productSeries(days, stock, per.get(p.id!) ?? new Map(), todayNet.get(p.id!) ?? 0),
      receipts: (receipts.get(p.id!) ?? []).sort((a, b) => b.on.localeCompare(a.on)),
    };
  });
  return { g, today, days, shopSales, products };
}

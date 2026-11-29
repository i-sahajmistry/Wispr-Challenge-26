import { ESSENTIALS, PACK_SIZE, PRODUCTS, SHELF_LIFE_DAYS } from "@/lib/db/seed-data";
import type { Starter } from "./Wizard";

// The starter catalogue is the same kirana list the demo shop is built from: a template to pick
// from, never the shop's own data (that always comes from the database).
const STARTERS: Starter[] = PRODUCTS.map((p) => ({
  name: p.name,
  category: p.category,
  unit: p.unit,
  buy: p.buy,
  sell: p.sell,
  min: p.min,
  pop: p.pop,
  packSize: PACK_SIZE[p.name] ?? 1,
  shelfLifeDays: SHELF_LIFE_DAYS[p.name] ?? null,
  essential: ESSENTIALS.includes(p.name),
  aliases: p.aliases,
}));

export const getStarters = () => STARTERS;

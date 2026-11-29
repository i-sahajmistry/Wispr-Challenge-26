import { ESSENTIALS, PACK_SIZE, PRODUCTS, SHELF_LIFE_DAYS } from "@/lib/db/seed-data";

export type Unit = "kg" | "litre" | "packet" | "piece" | "bottle" | "dozen";
export const UNITS: Unit[] = ["kg", "litre", "packet", "piece", "bottle", "dozen"];

/** A product the owner can tick during setup. Prices are typical shelf prices, always editable. */
export type Starter = {
  name: string;
  category: string;
  unit: Unit;
  buy: number;
  sell: number;
  packSize: number;
  shelfLifeDays: number | null;
  essential: boolean;
  aliases: string[];
};

// The same kirana catalogue the demo shop is built from: a template to pick from, never the shop's own data.
const STARTERS: Starter[] = PRODUCTS.map((p) => ({
  name: p.name,
  category: p.category,
  unit: p.unit,
  buy: p.buy,
  sell: p.sell,
  packSize: PACK_SIZE[p.name] ?? 1,
  shelfLifeDays: SHELF_LIFE_DAYS[p.name] ?? null,
  essential: ESSENTIALS.includes(p.name),
  aliases: p.aliases,
}));

export const getStarters = () => STARTERS;

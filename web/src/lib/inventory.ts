// How an inventory item is doing, from facts in the database. Pure, shared by the page and the list.
import { roundQty } from "@/lib/money";
import type { InventoryItem } from "@/lib/queries";

export type StockState = "out" | "low" | "dead" | "slow" | "ok";

const DAY = 86_400_000;
export const DEAD_AFTER_DAYS = 30;
export const SLOW_COVER_DAYS = 90;

export type StockHealth = {
  state: StockState;
  /** Average units sold per day over the last 30 days (or since the product arrived, if newer). */
  perDay: number;
  /** Days the current stock lasts at that pace (null = no recent sales). */
  daysCover: number | null;
  /** Money tied up in stock that is not selling (dead or slow items). */
  lockedPaise: number;
  /** How much to buy to get back to a healthy level, in whole packs (0 when nothing is needed). */
  reorderQty: number;
  reorderPaise: number;
  daysSinceSale: number | null;
};

/**
 * out  – none left.            low  – below the reorder level.
 * dead – stock on the shelf, no sale for 30+ days (and in the shop 30+ days).
 * slow – sells, but stock would last 90+ days (cash tied up).
 */
export function stockHealth(p: InventoryItem, nowMs: number): StockHealth {
  const sinceSale = p.lastSoldAt ? Math.floor((nowMs - Date.parse(p.lastSoldAt)) / DAY) : null;
  const age = p.firstStockedAt ? (nowMs - Date.parse(p.firstStockedAt)) / DAY : 0;
  // A shop younger than 30 days has only that many days of sales: dividing by 30 would understate the pace.
  const perDay = p.sold30 / Math.min(30, Math.max(age, 1));
  const daysCover = perDay > 0 ? p.quantity / perDay : null;
  const noRecentSale = sinceSale === null || sinceSale >= DEAD_AFTER_DAYS;

  let state: StockState = "ok";
  if (p.quantity <= 0) state = "out";
  else if (p.quantity < p.minStock) state = "low";
  else if (noRecentSale && age >= DEAD_AFTER_DAYS) state = "dead";
  else if (daysCover !== null && daysCover >= SLOW_COVER_DAYS) state = "slow";

  // Aim for two weeks of sales, or twice the reorder level, whichever is more; buy whole packs.
  let reorderQty = 0;
  if (state === "out" || state === "low") {
    const target = Math.max(p.minStock * 2, perDay * 14);
    reorderQty = Math.max(p.packSize, Math.ceil(Math.max(target - p.quantity, 0) / p.packSize) * p.packSize);
  }
  return {
    state,
    perDay,
    daysCover,
    lockedPaise: state === "dead" || state === "slow" ? Math.round(p.quantity * p.purchasePricePaise) : 0,
    reorderQty: roundQty(reorderQty),
    reorderPaise: Math.round(reorderQty * p.purchasePricePaise),
    daysSinceSale: sinceSale,
  };
}

import "server-only";
import { projectCash } from "./cashflow";
import { briefing, toCollect } from "./decisions";
import { cashInputFor, demandFor, loadShop } from "./forecast";
import { clockNow } from "@/lib/time";

/** Today's 3–5 most valuable actions, from the 7-day stock forecast and 15-day cash forecast. */
export async function getBriefing(now = clockNow()) {
  const shop = await loadShop(now);
  const demand = demandFor(shop, 15);
  const cash = projectCash(cashInputFor(shop, demand, 15));
  return {
    actions: briefing({ today: shop.today, demand, cash, customers: shop.customers, bills: shop.payables.bills.map((b) => ({ supplier: b.supplier, dueOn: b.dueOn, owedPaise: b.owedPaise })) }),
    cash: { lowest: cash.lowest, crunch: cash.crunch, bufferPaise: cash.bufferPaise },
  };
}

/** Whom to ask for udhaar first, and whether cash runs low before then. */
export async function getCollections(now = clockNow()) {
  const shop = await loadShop(now);
  const demand = demandFor(shop, 15);
  const cash = projectCash(cashInputFor(shop, demand, 15));
  return { today: shop.today, list: toCollect(shop.customers), totalOwedPaise: shop.customers.reduce((s, c) => s + c.owedPaise, 0), crunch: cash.crunch, bufferPaise: cash.bufferPaise };
}

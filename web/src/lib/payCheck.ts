import "server-only";
import { balancesAt } from "@/lib/engine/books";
import { formatINR } from "@/lib/money";
import { ServiceError } from "@/lib/services/errors";
import { clockNow } from "@/lib/time";

/** How much the drawer (cash) or bank (UPI) held at a moment. */
export async function moneyIn(method: "cash" | "upi", at?: Date): Promise<number> {
  const balances = await balancesAt(at ?? clockNow());
  return method === "cash" ? balances.cash : balances.bank;
}

/** A payment out must fit in the drawer or bank it came from; checked before saving. */
export async function assertCanPay(amountPaise: number, method: "cash" | "upi", at?: Date) {
  const have = await moneyIn(method, at);
  if (amountPaise > have) {
    throw new ServiceError("invalid", `${method === "cash" ? "The cash drawer" : "The bank (UPI)"} had only ${formatINR(have)} then. If it was paid the other way, pick ${method === "cash" ? "UPI" : "Cash"}.`);
  }
}

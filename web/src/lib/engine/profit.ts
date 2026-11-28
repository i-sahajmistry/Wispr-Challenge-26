// Profit and money for a period, from figures the books already hold. Pure functions, so the
// arithmetic is tested without a database (scripts/check-engine.ts).

import { addDays, daysInMonth } from "@/lib/time";

export type FixedCost = { kind: string; title: string; amountPaise: number };

/** A month's fixed costs spread evenly over its days: what each day in [from, to] must carry. */
export function fixedAllocation(monthly: FixedCost[], from: string, to: string): number {
  const perMonth = monthly.reduce((s, f) => s + f.amountPaise, 0);
  let total = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) total += perMonth / daysInMonth(d);
  return Math.round(total);
}

export type PnlInput = {
  revenuePaise: number;
  /** Revenue minus cost of goods (cost at the time of sale). */
  grossProfitPaise: number;
  grossEstimated: boolean;
  /** Running costs other than the fixed monthly ones (transport, packaging, repairs…). */
  variableExpensesPaise: number;
  fixedAllocationPaise: number;
};

export type Pnl = PnlInput & {
  cogsPaise: number;
  marginPct: number;
  netProfitPaise: number;
};

export function buildPnl(i: PnlInput): Pnl {
  return {
    ...i,
    cogsPaise: i.revenuePaise - i.grossProfitPaise,
    marginPct: i.revenuePaise > 0 ? (i.grossProfitPaise / i.revenuePaise) * 100 : 0,
    netProfitPaise: i.grossProfitPaise - i.fixedAllocationPaise - i.variableExpensesPaise,
  };
}

export type Account = "cash" | "bank";
export type FlowKind = "sales" | "repayments" | "expenses" | "fixed_costs" | "suppliers" | "owner" | "transfers" | "opening" | "other";
export type FlowRow = { kind: FlowKind; account: Account; amountPaise: number };

export type MoneyPanel = {
  opening: Record<Account, number>;
  closing: Record<Account, number>;
  /** Signed totals by kind (money in positive, money out negative), both accounts together. */
  byKind: Record<FlowKind, number>;
  byAccount: Record<Account, Record<FlowKind, number>>;
  inPaise: number;
  outPaise: number;
};

const KINDS: FlowKind[] = ["sales", "repayments", "expenses", "fixed_costs", "suppliers", "owner", "transfers", "opening", "other"];
const zero = () => Object.fromEntries(KINDS.map((k) => [k, 0])) as Record<FlowKind, number>;

/** Where money came from and went in a period; opening + flows = closing for each account. */
export function buildMoneyPanel(opening: Record<Account, number>, flows: FlowRow[]): MoneyPanel {
  const byKind = zero();
  const byAccount = { cash: zero(), bank: zero() };
  for (const f of flows) {
    byKind[f.kind] += f.amountPaise;
    byAccount[f.account][f.kind] += f.amountPaise;
  }
  const sum = (a: Account) => Object.values(byAccount[a]).reduce((s, v) => s + v, 0);
  // Transfers between drawer and bank cancel out, so they count as neither in nor out.
  const real = flows.filter((f) => f.kind !== "transfers");
  return {
    opening,
    closing: { cash: opening.cash + sum("cash"), bank: opening.bank + sum("bank") },
    byKind,
    byAccount,
    inPaise: real.filter((f) => f.amountPaise > 0).reduce((s, f) => s + f.amountPaise, 0),
    outPaise: -real.filter((f) => f.amountPaise < 0).reduce((s, f) => s + f.amountPaise, 0),
  };
}

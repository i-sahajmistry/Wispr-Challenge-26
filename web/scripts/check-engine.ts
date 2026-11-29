// Checks the money engine's arithmetic without a database. Run: npm run engine:check
import { buildMoneyPanel, buildPnl, type FlowRow } from "../src/lib/engine/profit";
import { addMonths, daysInMonth } from "../src/lib/time";

let failed = 0;
const check = (ok: boolean, label: string, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${label}${ok ? "" : `   → ${detail}`}`);
};

// Dates
check(addMonths("2026-01-31", 1) === "2026-02-28", "addMonths clamps to the month's end", addMonths("2026-01-31", 1));
check(addMonths("2026-11-01", 1) === "2026-12-01" && addMonths("2026-12-05", 1) === "2027-01-05", "addMonths crosses the year");
check(daysInMonth("2026-02-10") === 28 && daysInMonth("2028-02-10") === 29 && daysInMonth("2026-11-28") === 30, "daysInMonth handles February and leap years");

// Profit
const pnl = buildPnl({ revenuePaise: 1_500_000, grossProfitPaise: 360_000, grossEstimated: false, variableExpensesPaise: 20_000, fixedAllocationPaise: 50_000 });
check(pnl.cogsPaise === 1_140_000, "COGS = revenue − gross profit");
check(pnl.netProfitPaise === 290_000, "net = gross − fixed costs paid − running costs", String(pnl.netProfitPaise));
check(Math.abs(pnl.marginPct - 24) < 1e-9, "margin % of revenue");
check(buildPnl({ revenuePaise: 0, grossProfitPaise: 0, grossEstimated: false, variableExpensesPaise: 0, fixedAllocationPaise: 72_300 }).netProfitPaise === -72_300, "a day with no sales shows only what was actually paid");

// Money: opening + flows = closing, transfers move money without creating it
const flows: FlowRow[] = [
  { kind: "sales", account: "cash", amountPaise: 800_000 },
  { kind: "sales", account: "bank", amountPaise: 600_000 },
  { kind: "repayments", account: "cash", amountPaise: 100_000 },
  { kind: "suppliers", account: "bank", amountPaise: -900_000 },
  { kind: "owner", account: "cash", amountPaise: -700_000 },
  { kind: "transfers", account: "cash", amountPaise: -150_000 },
  { kind: "transfers", account: "bank", amountPaise: 150_000 },
];
const panel = buildMoneyPanel({ cash: 1_000_000, bank: 2_000_000 }, flows);
check(panel.closing.cash === 1_000_000 + 800_000 + 100_000 - 700_000 - 150_000, "drawer: opening + its flows = closing", String(panel.closing.cash));
check(panel.closing.bank === 2_000_000 + 600_000 - 900_000 + 150_000, "bank: opening + its flows = closing", String(panel.closing.bank));
check(panel.inPaise === 1_500_000 && panel.outPaise === 1_600_000, "money in/out leave out drawer↔bank transfers", `${panel.inPaise} / ${panel.outPaise}`);
check(panel.closing.cash + panel.closing.bank - 3_000_000 === panel.inPaise - panel.outPaise, "change in cash + bank = money in − money out");

console.log(failed ? `\n${failed} failed` : "\nAll passed");
process.exit(failed ? 1 : 0);

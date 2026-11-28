// Checks the money engine's arithmetic without a database. Run: npm run engine:check
import { projectCash, type CashInput } from "../src/lib/engine/cashflow";
import { backtest, deliveries, forecastProduct, type ProductHistory } from "../src/lib/engine/demand";
import { buildMoneyPanel, buildPnl, fixedAllocation, type FlowRow } from "../src/lib/engine/profit";
import { FLAT, dayList, learnSeasonality, weekdayOf } from "../src/lib/engine/seasonality";
import { addDays, addMonths, daysInMonth } from "../src/lib/time";
import { seedHistory } from "./engine-fixture";

let failed = 0;
const check = (ok: boolean, label: string, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${label}${ok ? "" : `   → ${detail}`}`);
};

// Dates
check(addMonths("2026-01-31", 1) === "2026-02-28", "addMonths clamps to the month's end", addMonths("2026-01-31", 1));
check(addMonths("2026-11-01", 1) === "2026-12-01" && addMonths("2026-12-05", 1) === "2027-01-05", "addMonths crosses the year");
check(daysInMonth("2026-02-10") === 28 && daysInMonth("2028-02-10") === 29 && daysInMonth("2026-11-28") === 30, "daysInMonth handles February and leap years");

// Fixed costs spread over days
const fixed = [
  { kind: "rent", title: "Rent", amountPaise: 1_100_000 },
  { kind: "salary", title: "Salary", amountPaise: 750_000 },
];
check(fixedAllocation(fixed, "2026-11-01", "2026-11-30") === 1_850_000, "a full month carries exactly its fixed costs", String(fixedAllocation(fixed, "2026-11-01", "2026-11-30")));
check(fixedAllocation(fixed, "2026-11-28", "2026-11-28") === Math.round(1_850_000 / 30), "one day carries 1/30 of November");
const split = fixedAllocation(fixed, "2026-11-30", "2026-12-01");
check(split === Math.round(1_850_000 / 30 + 1_850_000 / 31), "a range across months uses each month's length", String(split));

// Profit
const pnl = buildPnl({ revenuePaise: 1_500_000, grossProfitPaise: 360_000, grossEstimated: false, variableExpensesPaise: 20_000, fixedAllocationPaise: 50_000 });
check(pnl.cogsPaise === 1_140_000, "COGS = revenue − gross profit");
check(pnl.netProfitPaise === 290_000, "net = gross − fixed share − running costs", String(pnl.netProfitPaise));
check(Math.abs(pnl.marginPct - 24) < 1e-9, "margin % of revenue");
check(buildPnl({ revenuePaise: 0, grossProfitPaise: 0, grossEstimated: false, variableExpensesPaise: 0, fixedAllocationPaise: 72_300 }).netProfitPaise === -72_300, "a day with no sales still carries its fixed costs");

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

// Seasonality: a known weekday pattern comes back out of the data
const pattern = [1.3, 0.8, 0.9, 0.95, 0.95, 1.0, 1.1];
const sdays = dayList("2026-09-07", 56);
const learned = learnSeasonality(sdays, sdays.map((d) => 1000 * pattern[weekdayOf(d)]));
const pMean = pattern.reduce((a, b) => a + b) / 7;
check(learned.weekday.every((w, i) => Math.abs(w - pattern[i] / pMean) < 0.02), "weekday rhythm is learned from sales", learned.weekday.map((w) => w.toFixed(2)).join(" "));

// Demand: steady seller, empty-shelf days, run-out date, whole packs
const today = "2026-11-28"; // a Saturday
const hdays = dayList(addDays(today, -28), 28);
const steady = (over: Partial<ProductHistory> = {}): ProductHistory => ({
  id: "p", name: "Test", unit: "kg", category: "Staples", stock: 25, costPaise: 4000, pricePaise: 4800, packSize: 25, shelfLifeDays: null, essential: false,
  supplier: { id: "s", name: "Sup", creditDays: 7, visitDays: [1, 4] },
  sold: hdays.map(() => 10), received: hdays.map(() => 0), opening: hdays.map(() => 60), receipts: [], ...over,
});
const base = { today, todayRemaining: 1, days: hdays, seasonality: FLAT, horizon: 7 };
const f1 = forecastProduct(steady(), base);
check(Math.abs(f1.perDay - 10) < 0.01 && f1.runsOutOn === "2026-11-30", "10 a day with 25 in stock runs out on day 3", `${f1.perDay} ${f1.runsOutOn}`);
check(f1.order.qty % 25 === 0 && f1.order.qty > 0, "orders come in whole packs", String(f1.order.qty));
check(f1.status === "order" && f1.shortfall.units === 0, "runs out on Monday, when the delivery comes: order, nothing missed", `${f1.status} ${f1.shortfall.units}`);
const f2 = forecastProduct(steady({ stock: 15 }), base);
check(f2.status === "out" && f2.nextDelivery === "2026-11-30" && f2.shortfall.units === 5, "15 in stock runs out Sunday, before Monday's delivery: 5 sales missed", `${f2.status} ${f2.nextDelivery} ${f2.shortfall.units}`);
const gaps = steady({ sold: hdays.map((_, i) => (i % 4 === 0 ? 0 : 10)), opening: hdays.map((_, i) => (i % 4 === 0 ? 0 : 60)) });
check(Math.abs(forecastProduct(gaps, base).perDay - 10) < 0.01, "days with an empty shelf don't pull demand down");
check(JSON.stringify(deliveries(today, [1, 4])) === "[2,5]" && JSON.stringify(deliveries(today, [0, 1, 2, 3, 4, 5, 6])) === "[1,2]", "next two delivery days follow the supplier's visit days");
const milk = forecastProduct(steady({ shelfLifeDays: 2, stock: 30, packSize: 12, receipts: [{ on: today, qty: 10 }, { on: addDays(today, -1), qty: 20 }] }), base);
check(milk.expiry !== null && milk.expiry.units === 10 && milk.expiry.on === today, "oldest stock sells first; what's left past its date is at risk", JSON.stringify(milk.expiry));
const slow = forecastProduct(steady({ stock: 400, sold: hdays.map(() => 2) }), base);
check(slow.status === "excess" && slow.excess !== null && Math.abs(slow.excess.units - 372) < 0.01, "200 days of stock: all beyond two weeks counts as locked", JSON.stringify(slow.excess));

// Backtest on the demo shop's own history: beats "same as last week"
const h = seedHistory(new Date("2026-11-28T12:00:00+05:30"));
const bt = backtest(h.days, h.shopSales, h.products);
check(bt.wape < bt.naiveWape && bt.scored > 300, `forecast error ${(bt.wape * 100).toFixed(0)}% vs ${(bt.naiveWape * 100).toFixed(0)}% for "same as last week" (${bt.scored} product-days, ${bt.from} to ${bt.to})`);

// Cash: every day balances, bills land on their days, the pessimistic line is never above
const cashIn: CashInput = {
  today, todayRemaining: 1, horizon: 15, startPaise: 3_000_000, seasonality: FLAT, salesPerDayPaise: 1_000_000, salesSwing: 0.1, paidShare: 0.8,
  customers: [{ name: "A", owedPaise: 100_000, repaidPerDayPaise: 20_000, creditPerDayPaise: 0, late: false }],
  bills: [{ on: addDays(today, -2), title: "Old bill", amountPaise: 500_000 }, { on: addDays(today, 3), title: "Sharma", amountPaise: 1_200_000 }],
  obligations: [{ title: "Rent", kind: "rent", amountPaise: 1_100_000, nextDueOn: "2026-12-01", recurrence: "monthly" }],
  expensesPerDayPaise: 30_000, owner: { weekday: 0, amountPaise: 700_000 }, ownerTakenToday: false,
  restock: [{ supplier: "Sharma", creditDays: 7, visitDays: [1, 4], firstOrderPaise: 400_000, dailyCostPaise: new Array(15).fill(100_000) }],
  bufferPaise: 1_000_000,
};
const cash = projectCash(cashIn);
check(cash.days.every((d) => d.closingPaise === d.openingPaise + d.inPaise - d.outPaise), "each day: closing = opening + money in − money out");
check(cash.days.every((d, i) => i === 0 || d.openingPaise === cash.days[i - 1].closingPaise), "each day opens with the night before");
check(cash.days[0].billsPaise === 500_000 && cash.days[3].billsPaise === 1_200_000, "overdue bills fall today, others on their due day");
check(cash.days[3].fixedPaise === 1_100_000 && cash.days.filter((d) => d.fixedPaise > 0).length === 1, "monthly rent lands once in 15 days");
check(cash.days[1].ownerPaise === 700_000 && cash.days[8].ownerPaise === 700_000, "owner's take-home on Sundays");
check(cash.days.reduce((s, d) => s + d.collectionsPaise, 0) === 100_000, "collections stop once the customer has paid everything");
check(cash.days[9].restockPaise === 400_000 && cash.days[12].restockPaise === 300_000, "restock is paid after the supplier's credit days", `${cash.days[9].restockPaise} ${cash.days[12].restockPaise}`);
check(cash.days.every((d) => d.lowClosingPaise <= d.closingPaise), "pessimistic line never above the expected one");
check(cash.crunch?.day === addDays(today, 3) || (cash.crunch === null && cash.lowest.paise >= cashIn.bufferPaise), "crunch = first night below the buffer", JSON.stringify(cash.crunch?.day));

console.log(failed ? `\n${failed} failed` : "\nAll passed");
process.exit(failed ? 1 : 0);

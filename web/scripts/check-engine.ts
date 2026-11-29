// Checks the money engine's arithmetic without a database. Run: npm run engine:check
import { projectCash, type CashInput } from "../src/lib/engine/cashflow";
import { phi, phiInv, rng, simulate, type Owed, type SimProduct } from "../src/lib/engine/montecarlo";
import { backtest, deliveries, forecastProduct, type ProductHistory } from "../src/lib/engine/demand";
import { briefing } from "../src/lib/engine/decisions";
import { bestBasket, expectedSales, idealBasket, productOptions, type ProductOptions } from "../src/lib/engine/optimizer";
import { buildMoneyPanel, buildPnl, type FlowRow } from "../src/lib/engine/profit";
import { applyScenario, collectionCalls, offerValue, verdictOf, withCalls, withOffer } from "../src/lib/engine/scenario";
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

// Optimizer: exact, within budget, whole packs, more money never hurts
check(expectedSales(10, 0, 4) === 4 && expectedSales(10, 0, 15) === 10 && Math.abs(expectedSales(10, 3, 1000) - 10) < 1e-6, "expected sales = min(demand, stock), smoothed by the spread");
const longDays = dayList(addDays(today, -28), 28);
const opts: ProductOptions[] = [
  { name: "Rice", sold: 12, stock: 10, pack: 25, cost: 4800, price: 5600, essential: true },
  { name: "Sugar", sold: 9, stock: 4, pack: 25, cost: 4200, price: 4800, essential: true },
  { name: "Maggi", sold: 9, stock: 8, pack: 12, cost: 1300, price: 1500, essential: false },
  { name: "Soap", sold: 3, stock: 2, pack: 4, cost: 3400, price: 3800, essential: false },
  { name: "Oil", sold: 4, stock: 60, pack: 12, cost: 14200, price: 15800, essential: false },
].map((x, i) => productOptions(forecastProduct(steady({ id: `p${i}`, name: x.name, stock: x.stock, packSize: x.pack, costPaise: x.cost, pricePaise: x.price, essential: x.essential, days: undefined, sold: longDays.map(() => x.sold), opening: longDays.map(() => 200) } as Partial<ProductHistory>), { ...base, days: longDays, horizon: 30 }), today));
const brute = (budget: number) => {
  let best = 0;
  const walk = (i: number, cost: number, value: number) => {
    if (cost > budget) return;
    if (i === opts.length) return void (best = Math.max(best, value));
    for (const c of opts[i].choices) walk(i + 1, cost + Math.ceil(c.costPaise / 1000) * 1000, value + c.valuePaise);
  };
  walk(0, 0, 0);
  return best;
};
let exact = true;
let prev = -1;
let within = true;
let monotone = true;
for (const budget of [0, 200_000, 500_000, 800_000, 1_200_000, 2_000_000]) {
  const b = bestBasket(opts, budget, today);
  if (Math.abs(b.valuePaise - brute(budget)) > opts.length) exact = false;
  if (b.costPaise > budget && b.costPaise !== idealBasket(opts, today).costPaise) within = false;
  if (b.valuePaise < prev) monotone = false;
  prev = b.valuePaise;
}
check(exact, "basket matches a brute-force search over every mix");
check(within, "basket never costs more than the budget");
check(monotone, "more budget never gives less profit");
const ideal = idealBasket(opts, today);
check(ideal.lines.every((l) => Math.abs(l.qty / l.packSize - Math.round(l.qty / l.packSize)) < 1e-9), "every line is whole packs");
check(!ideal.lines.some((l) => l.name === "Oil"), "15 days of stock: not bought even with unlimited money");

// What-ifs: a supplier asking early, late udhaar, slow sales, money taken out
const ids = ["c1"];
const early = projectCash(applyScenario(cashIn, { supplier: { name: "Sharma", amountPaise: 800_000, inDays: 1 } }, ids));
check(early.days[1].billsPaise === 800_000 && early.days[3].billsPaise === 400_000, "supplier asking ₹8,000 tomorrow moves that much of their bill up", `${early.days[1].billsPaise} ${early.days[3].billsPaise}`);
check(early.totals.outPaise === cash.totals.outPaise && early.lowest.paise <= cash.lowest.paise, "paying early changes when money leaves, not how much");
const more = projectCash(applyScenario(cashIn, { supplier: { name: "Sharma", amountPaise: 1_500_000, inDays: 1 } }, ids));
check(more.days[1].billsPaise === 1_500_000 && more.days[3].billsPaise === 0 && more.totals.outPaise === cash.totals.outPaise + 300_000, "asking more than the open bills: the rest is extra", `${more.days[1].billsPaise} ${more.days[3].billsPaise}`);
const late = projectCash(applyScenario(cashIn, { late: { days: 3 } }, ids));
check(late.days.slice(0, 3).every((d) => d.collectionsPaise === 0) && late.days[3].collectionsPaise > 0, "udhaar 3 days late: nothing comes in for 3 days");
const slowSales = projectCash(applyScenario(cashIn, { salesDown: 0.2 }, ids));
check(Math.abs(slowSales.days[1].salesPaise - cash.days[1].salesPaise * 0.8) <= 1, "sales 20% down");
const take = projectCash(applyScenario(cashIn, { withdrawalPaise: 500_000 }, ids));
check(take.days[0].ownerPaise === cash.days[0].ownerPaise + 500_000, "money taken out today leaves today");
const at = (paise: number) => verdictOf({ ...cash, lowest: { day: today, paise } });
check(at(-1) === "short" && at(cash.bufferPaise - 1) === "tight" && at(cash.bufferPaise) === "ok", "verdict: below zero is short, below the cushion is tight");

// Recover: whom to call
const people = [
  { id: "a", name: "A", owedPaise: 400_000, late: false },
  { id: "b", name: "B", owedPaise: 900_000, late: true },
  { id: "c", name: "C", owedPaise: 300_000, late: false },
  { id: "d", name: "D", owedPaise: 20_000, late: false },
];
const calls = collectionCalls(people, 450_000);
check(calls[0].id === "b" && calls.every((c, i) => i === 0 || c.expectPaise <= calls[i - 1].expectPaise), "most expected money first", JSON.stringify(calls.map((c) => c.id)));
check(calls.reduce((s, c) => s + c.expectPaise, 0) >= 450_000 && calls.length <= 5 && !calls.some((c) => c.id === "d"), "calls cover the gap, skip tiny balances", JSON.stringify(calls));
check(collectionCalls(people, 450_000, ["b"]).every((c) => c.id !== "b") && collectionCalls(people, 0).length === 0, "skips the customer said to be late; no gap, no calls");
const one = collectionCalls([{ id: "c1", name: "A", owedPaise: 100_000, late: false }], 50_000);
const called = projectCash(withCalls(cashIn, one, ids, 1));
check(called.days[1].collectionsPaise >= one[0].expectPaise && called.days.reduce((s, d) => s + d.collectionsPaise, 0) === 100_000, "called money comes tomorrow; never more than they owe", String(called.days.reduce((s, d) => s + d.collectionsPaise, 0)));

// Distributor offers: discount vs extra stock, and the usual orders it replaces
const v = offerValue(2_000_000, 10, 1_500_000);
check(v.payPaise === 1_800_000 && v.savedPaise === 200_000 && v.extraPaise === 500_000 && v.holdingPaise === 112_500 && v.gainPaise === 87_500, "₹20,000 at 10% off with ₹15,000 selling in a month: pay ₹18,000, save ₹2,000, ₹1,125 lost on extra stock", JSON.stringify(v));
check(offerValue(1_000_000, 2, 0).gainPaise < 0, "a small discount on stock that won't sell is a loss");
const taken = projectCash(withOffer(cashIn, { on: addDays(today, 1), title: "Offer", amountPaise: 900_000 }, new Map([["Sharma", 500_000]])));
const usual = cash.days.reduce((s, d) => s + d.restockPaise, 0);
check(taken.days[1].billsPaise === 900_000 && taken.days.reduce((s, d) => s + d.restockPaise, 0) === usual - 500_000, "offer paid once; usual orders shrink by the goods it covers", `${taken.days[1].billsPaise} ${usual} ${taken.days.reduce((s, d) => s + d.restockPaise, 0)}`);

// Morning briefing
const acts = briefing({
  today,
  demand: { products: [f2, slow, milk], orderCostPaise: 0, runningOut: 1, lockedPaise: 0, expiryPaise: 0 },
  cash,
  customers: [{ id: "x", name: "Mohan", owedPaise: 300_000, late: true, lastPaidOn: addDays(today, -40), repaidPerDayPaise: 0 }, { id: "y", name: "Regular", owedPaise: 50_000, late: false, lastPaidOn: today, repaidPerDayPaise: 10_000 }],
  bills: [{ supplier: "Sharma", dueOn: addDays(today, 2), owedPaise: 600_000 }],
});
const kinds = acts.map((a) => a.kind);
check(acts.length <= 5 && acts.every((a, i) => i === 0 || a.score <= acts[i - 1].score), "at most 5 actions, biggest first");
check(["collect", "pay", "restock", "overstock"].every((k) => kinds.includes(k as (typeof kinds)[number])) && kinds.includes("crunch") === (cash.crunch !== null), "briefing covers udhaar, bills, restock, overstock and a coming crunch", kinds.join(","));

// Monte Carlo: the random draws behave, and the simulation answers the way cash does
{
  const R = rng(11);
  const draw = (f: () => number, n = 20_000) => { const xs = Array.from({ length: n }, f); const m = xs.reduce((a, b) => a + b, 0) / n; return { m, v: xs.reduce((a, b) => a + (b - m) ** 2, 0) / n }; };
  const pois = draw(() => R.poisson(4)), nb = draw(() => R.negbin(4, 3)), big = draw(() => R.poisson(80));
  check(Math.abs(pois.m - 4) < 0.1 && Math.abs(pois.v - 4) < 0.3, "Poisson(4): mean and variance both about 4", `${pois.m.toFixed(2)} / ${pois.v.toFixed(2)}`);
  check(Math.abs(nb.m - 4) < 0.15 && Math.abs(nb.v - (4 + 16 / 3)) < 0.8, "negative binomial(mean 4, k 3): variance = mean + mean²/k ≈ 9.3 (busier and quieter days than Poisson)", `${nb.m.toFixed(2)} / ${nb.v.toFixed(2)}`);
  check(Math.abs(big.m - 80) < 0.5 && Math.abs(big.v - 80) < 4, "Poisson(80) (large rates): mean and variance about 80", `${big.m.toFixed(1)} / ${big.v.toFixed(1)}`);
  check([-2, -0.5, 0, 1.3, 2.5].every((z) => Math.abs(phiInv(phi(z)) - z) < 0.01), "normal CDF and its inverse agree");

  const sold = (id: string, stock: number): SimProduct => ({ id, mu: new Array(30).fill(10), variance: 25, stock, costPaise: 4000, pricePaise: 5000, leadDays: 1, creditDays: 0 });
  const owed: Owed[] = [{ amountPaise: 400_000, age: 5, mu: Math.log(12), sd: 0.5, pd: 0.05 }];
  const flat = { ...cashIn, horizon: 30, salesPerDayPaise: 50_000, startPaise: 3_000_000, bills: [], obligations: [], owner: null, expensesPerDayPaise: 20_000, restock: [] as CashInput["restock"] };
  const opts = { newCredit: { mu: Math.log(12), sd: 0.5, pd: 0.03 }, paths: 400 };
  const a = simulate(flat, [sold("p", 100)], [], owed, opts);
  const b = simulate(flat, [sold("p", 100)], [], owed, opts);
  check(JSON.stringify(a) === JSON.stringify(b), "same seed, same answer (plans are compared on the same random days)");
  check(a.days.length === 30 && a.days.every((d) => d.p10 <= d.p50 && d.p50 <= d.p90 && d.pShort >= 0 && d.pShort <= 1), "30 nights, each with p10 ≤ median ≤ p90 and a chance in [0,1]");
  const drawn = simulate({ ...flat, extraOut: [{ on: today, title: "Withdrawal", amountPaise: 2_900_000, kind: "owner" }] }, [sold("p", 100)], [], owed, opts);
  check(drawn.pCashout > a.pCashout && drawn.days[0].p50 < a.days[0].p50, "taking money out raises the chance of running dry", `${a.pCashout} → ${drawn.pCashout}`);
  const empty = simulate(flat, [sold("p", 0)], [], [], { ...opts, restock: false });
  const full = simulate(flat, [sold("p", 400)], [], [], { ...opts, restock: false });
  check(empty.profitPaise === 0 && full.profitPaise > 0 && empty.lostProfitPaise > full.lostProfitPaise, "an empty shelf sells nothing and loses the profit; stock sells and earns", `${empty.profitPaise} vs ${full.profitPaise}`);
  const slow = simulate(flat, [sold("p", 100)], [], owed.map((o) => ({ ...o, delay: 20 })), opts);
  check(slow.days[10].p50 <= a.days[10].p50, "udhaar that arrives 20 days late leaves less cash mid-month");
  const defaults = simulate(flat, [sold("p", 100)], [], owed.map((o) => ({ ...o, pd: 0.9 })), opts);
  check(defaults.days[29].p50 < a.days[29].p50, "customers who rarely repay leave less cash at the end");
  const bought = simulate(flat, [sold("p", 10)], [{ id: "p", day: 1, qty: 300 }], [], { ...opts, restock: false });
  const notBought = simulate(flat, [sold("p", 10)], [], [], { ...opts, restock: false });
  check(bought.profitPaise > notBought.profitPaise && bought.lostProfitPaise < notBought.lostProfitPaise, "buying stock that arrives tomorrow turns lost sales into profit");
}

// A shop younger than three weeks: no seasonality to learn, no holdout to score, nothing divides by zero
const young = learnSeasonality(dayList("2026-11-22", 7), [10, 12, 9, 11, 14, 13, 15].map((x) => x * 1000));
check(young.weekday.every((x) => x === 1) && Object.keys(young.festival).length === 0, "under 21 days of sales: flat profile, nothing learned from noise");
const festDays = dayList("2026-10-15", 60);
const quiet = learnSeasonality(festDays, festDays.map((d) => (d < "2026-10-30" ? 0 : 1000)));
check([...quiet.weekday, ...quiet.phase, ...Object.values(quiet.festival)].every(Number.isFinite), "festival days with no sales (shop not open yet) never produce NaN");
check(backtest(dayList("2026-11-22", 7), [1, 1, 1, 1, 1, 1, 1], []).scored === 0, "a one-week-old shop has no accuracy to report (no crash)");

console.log(failed ? `\n${failed} failed` : "\nAll passed");
process.exit(failed ? 1 : 0);

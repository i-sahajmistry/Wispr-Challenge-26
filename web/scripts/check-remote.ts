// Checks the web app ↔ Python decision engine contract against the seeded database.
// Needs the engine running: `uvicorn api:app --port 8000` (from the repo root).  Run: npm run engine:remote
import { buildSnapshot } from "../src/lib/engine/snapshot";
import { getBriefing, getCollections, getCredit, getForecast, getPlan, runWhatIf } from "../src/lib/engine/remote";

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "✓" : "✗"} ${msg}`); if (!cond) failed++; };

async function main() {
  const snap = await buildSnapshot();
  ok(snap.products.length > 20 && snap.history.sales.length === 60, `snapshot: ${snap.products.length} products, ${snap.history.sales.length} days of sales, cash ₹${Math.round(snap.cash).toLocaleString("en-IN")}`);
  ok(snap.history.sales.every((r) => r.length === snap.products.length), "history is days × products");
  ok(snap.receivables.length > 0 && snap.customers.some((c) => c.lags.length > 0), `udhaar: ${snap.receivables.length} open items, repayment lags learned for ${snap.customers.filter((c) => c.lags.length).length} customers`);

  const [b, f, p, c, cr] = await Promise.all([getBriefing(), getForecast(), getPlan(10000), getCollections(), getCredit()]);
  ok(b.score.score >= 0 && b.score.score <= 100 && b.actions.length > 0, `briefing: survival score ${b.score.score}, ${b.actions.length} actions`);
  ok(f.cash.p50.length === 30 && f.cash.p10.every((v, i) => v <= f.cash.p90[i] + 1e-6), "forecast: 30-day cash band is ordered (p10 ≤ p90)");
  ok(f.stock.length === snap.products.length, "forecast: one row per product");
  ok(p.spend <= 10000 + 1e-6, `plan: spend ₹${p.spend} within the ₹10,000 budget (ideal basket would be ₹${p.ideal.spend})`);
  ok(p.items.every((i) => i.qty % i.pack === 0), "plan: every line is whole packs");
  ok(p.items.every((i) => snap.products.some((s) => s.id === i.id)), "plan: every line maps back to a product id");
  ok(p.ideal.spend >= p.spend, "plan: unconstrained basket costs at least as much as the budgeted one");
  ok(c.customers.length > 0 && c.total > 0, `collections: ₹${Math.round(c.total)} owed, ₹${Math.round(c.overdue)} overdue`);
  ok(cr.customers.length === snap.customers.length, "credit: a limit for every customer");
  const shock = await runWhatIf({ type: "supplier_demand", amount: 8000, day: 1, delay_days: 10 });
  ok(shock.after.p_cashout >= shock.before.p_cashout, `what-if shock: cash-out risk ${Math.round(shock.before.p_cashout * 100)}% → ${Math.round(shock.after.p_cashout * 100)}%`);
  const scheme = await runWhatIf({ type: "scheme", sup: 0, spend: 20000, disc: 0.1 });
  ok(["go", "no-go"].includes(scheme.verdict), `what-if scheme: verdict ${scheme.verdict}`);
  console.log(failed ? `\n${failed} FAILED` : "\nAll passed");
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

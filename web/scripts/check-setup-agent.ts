// Offline checks for the voice setup agent's deterministic parts: applying changes to the draft,
// what blocks opening the shop, and the mapping to the onboarding input. (The LLM itself is
// exercised by scripts/live-setup-agent.mjs.) Run: npm run setupagent:check
import { getStarters } from "../src/app/setup/starters";
import { applyOps, OpsSchema } from "../src/lib/setupAgent/apply";
import { blockers, emptyDraft, norm } from "../src/lib/setupAgent/draft";
import { toOnboardInput } from "../src/lib/setupAgent/save";

let failed = 0;
const check = (ok: boolean, name: string, got?: unknown) => {
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : ` → ${JSON.stringify(got)}`}`);
  if (!ok) failed++;
};
const S = getStarters();
const ops = (o: object) => OpsSchema.parse({ reply: "ok", ...o });

let d = applyOps(emptyDraft(), ops({ shop: { name: "Sharma General Store", city: "Kanpur", phone: "+91 98765 43210" } }), S);
check(d.shop.name === "Sharma General Store" && d.shop.city === "Kanpur", "shop name and city");
check(d.shop.phone === "9876543210", "phone keeps the last 10 digits", d.shop.phone);
check(blockers(d).map((b) => b.kind).join() === "products", "only products block now", blockers(d));

d = applyOps(d, ops({ upsert_products: [{ name: "Aashirvaad Aata 5kg" }, { name: "maggi" }, { name: "Amul Taaza Milk 500ml", qty: 24 }] }), S);
check(d.products.length === 3, "three catalogue products added", d.products.map((p) => p.name));
const maggi = d.products.find((p) => p.name.startsWith("Maggi"));
check(!!maggi && maggi.sell === 0 && maggi.buy > 0, "'maggi' resolves to the catalogue item with a suggested buying price and no selling price", maggi);
check(d.products.find((p) => p.name.startsWith("Amul Taaza"))?.qty === 24, "stock said by the owner wins");
check(["buy", "stock"].every((k) => blockers(d).some((b) => b.kind === k)) && !blockers(d).some((b) => (b.kind as string) === "sell"), "suggested price/stock are NOT answers; selling price is never asked", blockers(d).length);
d = applyOps(d, ops({ use_standard_prices: ["*"] }), S);
check(blockers(d).every((b) => b.kind === "stock" || b.name?.startsWith("Amul") === false) && !blockers(d).some((b) => b.kind === "buy"), "'standard rates for all' accepts buying prices but stock is still needed", blockers(d));
d = applyOps(d, ops({ upsert_products: [{ name: "Aashirvaad Aata 5kg", qty: 10 }, { name: "Maggi Masala Noodles 70g", qty: 0 }, { name: "Amul Taaza Milk 500ml", qty: 24 }] }), S);
check(blockers(d).length === 0, "stock given (0 counts) → ready", blockers(d));
d = applyOps(d, ops({ upsert_products: [{ name: "Aashirvaad Aata 5kg", buy: 250, sell: 280 } as never] }), S);
check(d.products[0].buy === 250 && d.products[0].sell === 0 && blockers(d).length === 0, "owner's buying price overrides the suggestion; a stray sell is ignored");

d = applyOps(d, ops({ upsert_products: [{ name: "kala namak", unit: "packet", category: "spices", qty: 15 }] }), S);
const kn = d.products.find((p) => norm(p.name) === "kalanamak");
check(!!kn && kn.buy === 0, "unknown product is custom and needs a buying price", kn);
check(blockers(d).some((b) => b.kind === "buy" && b.name === "Kala Namak"), "…which blocks opening");
d = applyOps(d, ops({ upsert_products: [{ name: "Kala Namak", buy: 22, qty: 15 }] }), S);
check(d.products.filter((p) => norm(p.name) === "kalanamak").length === 1 && blockers(d).length === 0, "completing it updates, not duplicates");

d = applyOps(d, ops({ remove_products: ["maggi", "Kala Namak"] }), S);
check(d.products.length === 2 && !d.products.some((p) => /maggi|kala/i.test(p.name)), "remove by spoken name", d.products.map((p) => p.name));
d = applyOps(d, ops({ upsert_products: [{ name: "Amul Taaza Milk 500ml", buy: 30 }] }), S);
check(d.products.find((p) => p.name.startsWith("Amul Taaza"))?.buy === 30, "change a price");

d = applyOps(d, ops({ cash: { drawer: 5000, bank: 0 }, upsert_suppliers: [{ name: "agarwal traders", phone: "9811122233", credit_days: 7 }], upsert_costs: [{ kind: "rent", amount: 12000, day_of_month: 5 }, { kind: "salary", amount: 8000 }] }), S);
check(d.cash.drawer === 5000 && d.cash.bank === 0, "opening cash incl. explicit zero");
check(d.suppliers[0]?.name === "Agarwal Traders" && d.suppliers[0].creditDays === 7, "supplier", d.suppliers);
check(/^\d{4}-\d{2}-05$/.test(d.costs.find((c) => c.kind === "rent")?.dueOn ?? ""), "rent due date from 'day 5'", d.costs);
check(blockers(d).some((b) => b.kind === "date" && b.name === "Helper salary"), "a cost with an amount but no date blocks");
d = applyOps(d, ops({ upsert_costs: [{ kind: "salary", day_of_month: 1 }] }), S);
check(blockers(d).length === 0, "…until its date is given", blockers(d));
d = applyOps(d, ops({ remove_costs: ["salary"], remove_suppliers: ["Agarwal"] }), S);
check(d.costs.length === 1 && d.suppliers.length === 0, "remove cost by kind and supplier by first name", { c: d.costs.length, s: d.suppliers.length });

const input = toOnboardInput(d, S);
check(input.store.name === "Sharma General Store" && input.products.length === 2 && input.cash.drawer === 5000, "maps to the onboarding input");
check(input.products.every((p) => p.buy > 0 && p.sell === 0 && p.min >= 0), "every product valid for createShop");
check(input.fixedCosts[0]?.dueOn === d.costs[0].dueOn, "exact due date carried through");
check(applyOps(d, ops({ clear_all: true }), S).products.length === 0, "start over clears everything");
check(!OpsSchema.safeParse({ reply: "x", cash: { drawer: -5 } }).success, "negative money rejected by the schema");
check(!OpsSchema.safeParse({ reply: "x", upsert_products: [{ name: "a", buy: 1e12 }] }).success, "absurd amounts rejected");
console.log(failed ? `\n${failed} FAILED` : "\nAll passed");
process.exit(failed ? 1 : 0);

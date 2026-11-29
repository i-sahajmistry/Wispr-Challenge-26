# Dukaan CFO

A money manager for kirana shops. The **web app** (`web/`, Next.js) records sales, stock and udhaar by voice or text and keeps the books. The **decision engine** (`engine/` + `api.py`, Python) turns those books into forecasts, a cash-constrained buying plan, what-if simulations and a morning briefing.

**Principle: the LLM never calculates financial truth.** Ledger and P&L are deterministic code. Forecasts, Monte Carlo and the optimizer are deterministic code. The assistant maps a question to an engine call and fills a template with the engine's numbers.

```
 web/ (Next.js, Postgres/PGlite)                     engine/ (Python, stateless)
 books, voice, pages  ──snapshot of the books──►  forecast → cash-at-risk → optimizer → advisor
 /forecast /plan /simulate, Home briefing, assistant  ◄──── decisions (rupees) ────  POST /v1/*
```

## Run

```bash
./start.sh            # engine (:8000) + web app (:3000), waits until both answer
./start.sh status     # what is running and where
./start.sh stop       # stops both (and only ours); frees the ports
./start.sh restart | logs
```

If a port is taken by something else, the next free one is used and the web app is pointed at the engine for you (WEB_PORT / ENGINE_PORT override the defaults). If another process holds the local database (PGlite is single-process) the script says which pid instead of corrupting it. First run installs web deps (`npm install --before=2026-11-13`), uses `.tools/node20` if present, and loads the demo shop "Gupta Kirana Store" (57 products, ~3 months of sales, udhaar, suppliers).

Manual route: `pip install numpy scipy fastapi uvicorn anthropic pytest`, `uvicorn api:app --port 8000`, then in `web/`: `npm install --before=2026-11-13 && npm run dev:webpack`.

## Using it

The app starts **empty**: the first screen is shop onboarding (5 steps: shop, products from a kirana starter catalogue, suppliers, opening cash and monthly bills). "Try the demo shop" on that screen loads Gupta Kirana Store (57 products, ~3 months of sales, credit, suppliers, a few dead-stock items) instead. `npm run db:empty` goes back to zero; `npm run db:reset` reseeds the demo. Language: **English** by default, switch to **हिन्दी** (Devanagari) at the top of the menu.

| Screen | What you do there (all writes go to the local PGlite database) |
|---|---|
| **Sell** | Counter billing: tap products, cash / UPI / credit / part-credit. Credit needs the customer's **name and mobile** (pick one, or add a new one right there). |
| **Inventory** | Value, items **needing reorder** (with a suggested order in whole packs and its cost), **out of stock**, **dead stock** (no sale in 30+ days) and **slow movers** (90+ days of cover), with the cash tied up in each. Add products, goods received (books the supplier bill), count the shelf, change prices. |
| **Customers** | Credit ledger per customer, record repayments, add customers (mobile required). |
| **Expenses** | Record expenses (cash drawer or bank), pay monthly bills (rent, salary, electricity) and supplier dues, monthly breakdown by type. Everything flows into profit and cash. |
| **Reports** | One page tying it together: sales, expenses, net profit, cash, credit to collect, owed to suppliers, inventory and dead stock, a "needs your attention" list, best sellers, and links into Profit & Cash, Daily report, Forecast, What to Buy, What If and My Day (the open-to-close day routine). |

Forecast, plan, simulate and the briefing need 7 trading days of sales; a new shop sees a "getting to know your shop" card until then.

## What the engine adds to the app

| Where | What the owner gets | Engine call |
|---|---|---|
| **Home** | Survival score and 3–5 ranked actions, each with the rupees at stake (collect these overdue customers first, buy this basket, don't restock that, you can safely withdraw ₹X) | `/v1/briefing` |
| **/forecast** | 30-day cash fan chart (likely line, 80% band, red days where cash may run out), dues calendar, per-product 7-day demand range and stock-out date | `/v1/forecast` |
| **/plan** | "I have ₹10,000": the basket with the best expected profit within budget, what was left out and why, ideal-vs-budget comparison, cash left | `/v1/plan` |
| **/simulate** | Supplier wants ₹8,000 tomorrow while collections slip; distributor offers 10% off ₹20,000; withdraw ₹15,000: cash-out risk before/after, plus a **recovery plan** | `/v1/whatif` |
| **Assistant** | "Aaj kya karna chahiye?", "10000 mein kya kharidun?", "Sharma kal 8000 maang raha hai", "Kitna paisa nikal sakta hoon?", "Kisse paise lene hain?", "Cheeni kab khatam hogi?" | all of the above |

Also available from the engine: `/v1/collections` (who owes what, how late versus their own usual) and `/v1/credit` (per-customer default risk and udhaar limit).

## How the engine works

| Module | Role |
|---|---|
| `engine/snapshot.py` | `SnapshotShop`: a live shop (JSON from `web/src/lib/engine/snapshot.ts`) behind the same interface as the simulator |
| `engine/forecast.py` | Per-product NB regression (weekday, salary week, festivals, recency-weighted), EM correction for stock-out-censored demand, TSB for slow movers, predictive quantiles |
| `engine/cash.py` | **Cash-at-Risk** Monte Carlo: stock-capped sales, each udhaar repaid on its own customer's lag with default risk, supplier dues, rent/salary, base-stock restocking. Gives P10/P50/P90 cash, P(cash-out), safe withdrawal, credit limits |
| `engine/optimize.py` | Newsvendor marginal value per unit (margin vs carrying cost vs expiry; essentials weigh stock-outs 4x); greedy by value per rupee is optimal within one unit and tested against an MILP; whole packs; supplier minimums and schemes as discrete options |
| `engine/advisor.py` | Briefing, what-if with recovery, survival score. `base_decision()` is the basket the owner would actually buy within the safe budget (cash minus 7 days of dues and costs) |
| `engine/sim.py`, `backtest.py` | Synthetic kirana economy and the backtest harness |

## Tests

```bash
python -m pytest tests -q          # ledger conservation, optimizer vs MILP, forecast calibration, safe withdrawal, budget never exceeded, grounding
cd web
npm run engine:remote              # web ↔ engine contract on the seeded database (stop `npm run dev` first: PGlite is single-process)
npm run assistant:check            # includes the new engine intents
npm run sales:check            # cash vs credit at the counter on a throwaway database
npm run i18n:check             # every screen string has proper Devanagari Hindi
npm run engine:check && npm run db:check && npx tsc --noEmit && npx eslint src scripts
```

## Read this before quoting numbers

- **Backtest (simulator, not real shops):** the engine's advantage is small in normal conditions (about +3% profit on training seeds, with a competent shopkeeper heuristic as baseline) and it **loses** in severe-margin scenarios (cost inflation, demand collapse), where both policies are insolvent anyway. A first version that gated purchases on cash-out risk lost money and was switched off for the autonomous policy; the engine's cash risk now drives advice and what-ifs, not automatic buying. Forecast accuracy is the clear win (7-day error 0.19 vs 0.27–0.29 for moving averages; 80% intervals cover about 78%).
- On the live seeded shop the survival score is low (3/100) because several top sellers are out of stock; cash risk is 0%. The score combines both.
- The recovery plan assumes a collection drive lands about 70% of the time and restocking runs 40% leaner; both are stated assumptions in `engine/cash.py` / `engine/advisor.py`.
- Assumed, not learned: a customer's default-risk prior grows with how late they pay; festival dates are approximate; the credit-limit rule is a heuristic (`ponytail:` comments mark each).
- The assistant's Claude/Sarvam paths were not exercised here (no keys); the keyword path was, end to end.
- Not built: invoice OCR, UPI reconciliation, WhatsApp.
- Environment notes: Next 16 needs Node >= 20.9. Tailwind runs through PostCSS (`web/postcss.config.mjs`) so it works under both Turbopack and webpack. `@anthropic-ai/sdk` is pinned to `^1.8.0` (the newest release before the install cutoff); `claude.ts` was not re-tested against it.

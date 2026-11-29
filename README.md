# Dukaan CFO

**Every shop deserves a CFO.** Dukaan CFO is a voice-first financial decision engine for Indian kirana shops. The owner speaks in Hindi, Hinglish or English, and gets answers to four questions:

- **What did I really earn today?** Profit after the cost of goods, rent, salary and electricity, not just sales.
- **How much cash can I spend?** Drawer and bank now, and every night for the next 7, 15 or 30 days.
- **What should I buy with it?** The most profitable basket for a budget that still leaves cash for upcoming bills.
- **What should I do next?** Today's 3–5 most valuable actions, and a plan when something goes wrong ("Sharma kal ₹8,000 maang raha hai").

**Live demo:** https://wispr-challenge-26-web.vercel.app

## The one rule: the LLM never calculates money

Profit, cash, stock, forecasts and purchase plans come from deterministic, tested TypeScript code. The LLM (Sarvam `sarvam-105b`) only turns what the owner said into a small JSON intent, and every reply is a template filled with the engine's numbers. Entries (sales, udhaar, stock, payments, expenses) are shown as a preview and saved only after the owner says "haan".

## Quick start (no keys needed)

```bash
cd web
npm install
npm run dev
```

Open http://localhost:3000. The first visit creates a local database (PGlite, in `web/.data/`) and opens **shop setup**: five steps (shop, products from a kirana catalogue, suppliers, opening cash and monthly bills), and you can record your first sale straight after. Prefer to look around first? Tap **Try the demo shop** on that screen for Gupta Store in Lucknow with three months of history (or set `DB_AUTO_SEED=true` to fill an empty database with it automatically). **Shop setup** in the top bar opens a new shop later.

Without keys the app still works end to end:
- typed questions and entries are understood by a keyword parser (try "Aaj kya karna chahiye?", "10000 mein kya kharidun?", "Sharma kal 8000 maang raha hai")
- the browser's speech recognition handles the mic, where the browser supports it

### With keys (better voice)

Copy `web/.env.example` to `web/.env.local` and set `SARVAM_API_KEY` (from https://dashboard.sarvam.ai). That turns on Sarvam speech-to-text, the Sarvam LLM for understanding, and Sarvam text-to-speech for replies. A visitor can also paste their own Sarvam key in the app (Voice settings); it's used for their requests only and never stored on the server.

Optional: `ANTHROPIC_API_KEY` turns on **voice shop setup** (talk through opening a shop). Without it, shop setup uses the five-step form.

### Docker

```bash
docker compose up --build
```

### Reset the demo data

`npm run db:reset` rebuilds the demo shop with three months of history ending today. The demo video, the deck and the live link all show the shop at one fixed moment, Mon 30 Nov 2026 at 11:30 am. To see exactly those numbers:

```bash
cd web
npm run db:reset -- --at 2026-11-30T11:30:00+05:30
```

Then pin the app's clock to the same time by setting `DEMO_NOW=2026-11-30T11:30:00+05:30` in `web/.env.local`; without it, "today" moves with the real date. The demo data and the cash simulation use fixed random seeds, so every machine shows the same figures. [`docs/DEMO.md`](docs/DEMO.md) lists them.

Stop the dev server first (the local database is single-process). To reset a deployed Postgres (e.g. Neon), run the same command with `DATABASE_URL` set to that database, and set `DEMO_NOW` in the host's environment.

## What's inside

| Page | What it answers |
|---|---|
| **Home** | Yesterday's profit, cash, udhaar, low stock, and "Aaj kya karein": today's top actions ranked by rupees × urgency |
| **Profit** (`/profit`) | Day / week / month P&L: sales, cost of goods, gross margin, share of fixed costs, net profit; drawer and bank reconciliation |
| **Forecast** (`/forecast`) | Cash each night for 7 / 15 / 30 days (expected and pessimistic), bills due, what runs out before the next delivery, money stuck in extra stock, expiry risk |
| **Purchase plan** (`/plan`) | "I have ₹10,000, what should I buy?": the best basket per supplier with delivery and payment dates, what was left out and why, and the safe budget |
| **What if…?** (`/simulate`) | A supplier asking early, late udhaar, slow sales, money taken out; **Recover** says whom to call for udhaar and re-plans the purchase, with cash preserved |
| **Shop setup** (`/setup`) | Opens a new shop by talking (voice setup) or a five-step form: shop, products from a kirana catalogue, suppliers, opening cash, monthly bills. Selling prices are set on the first sale. An empty database always starts here |
| **Sell** (`/sell`) | Counter billing: cash / UPI / credit / part credit; credit needs the customer's name and mobile |
| **Inventory** (`/inventory`) | Value, reorder, out of stock, dead and slow stock; add products by category, goods received, stock count, prices |
| **Customers**, **Expenses**, **My Day**, **Reports** | Udhaar ledgers and repayments; expenses and supplier dues; end-of-day cash close; one page tying sales, costs, cash and attention items together |
| **हिन्दी** | Every screen and the assistant work in English or Devanagari Hindi; the assistant also replies in the language it hears |
| **Bolo** (`/assistant`) | The voice copilot for all of the above, plus voice entries |

### The engines (`web/src/lib/engine/`)

- **Profit** (`profit.ts`, `books.ts`): P&L from bills with item-level cost; fixed monthly costs spread per day; cash and bank derived from entries, never stored.
- **Demand** (`demand.ts`, `seasonality.ts`): per-product daily forecast with weekday, salary-week and festival effects learned from sales, days with an empty shelf left out, damped trend, and an error band. Gives run-out dates, order quantities in whole packs (to the delivery after next, plus safety stock), overstock and FIFO expiry risk. Backtested on the last two weeks of held-out days: at the demo's starting point, 56% average error against 81% for "same as last week" on 701 product-days, 31% closer (`engine:check` prints the figure for the current data).
- **Cash** (`cashflow.ts`): day-by-day projection of sales paid now, each customer's own repayment pace, supplier bills on their due dates, rent and salary, expenses, the owner's weekly withdrawal, and future restocking on each supplier's credit terms. A pessimistic line assumes slow sales and half the collections.
- **Risk** (`montecarlo.ts`, `advice.ts`): a Monte Carlo over the next weeks, with negative-binomial demand per product (capped by what is on the shelf), lognormal repayment delays with a chance of default per customer, a store-wide shock, and base-stock restocking. It gives the chance of running out of cash, cash at risk and a 0–100 survival score, before and after a what-if.
- **Purchase optimizer** (`optimizer.ts`, `plan.ts`): each pack of each product is valued as the extra expected sales it makes possible × margin (plus goodwill for essentials), minus expiry, slow stock and money cost. An exact multiple-choice knapsack (dynamic programming in ₹10 steps, checked against brute force) picks the best mix. A liquidity loop cuts the budget until cash stays above a 3-day cushion until the order's bills are paid.
- **Decisions and what-ifs** (`decisions.ts`, `scenario.ts`, `simulate.ts`): the morning briefing, shocks applied to the cash projection, Recover (collection calls counted at half, then a re-planned basket), and distributor offers (discount vs stock that won't sell within a month, with the largest safe part order).

### Voice

Speech → text (Sarvam Saaras, or the browser) → intent JSON (Sarvam LLM, or keywords) → engines → a Hinglish or English reply, spoken back (Sarvam Bulbul). Questions include sales, profit, cash, udhaar, stock, run-out dates, what to order, the purchase plan, today's actions, whom to collect from, and what-ifs. Entries include sales with items, udhaar and repayments, stock received (with credit days), stock corrections, supplier payments, expenses, money taken home, product changes, and undoing the last entry.

## Architecture

Everything is TypeScript in `web/`: Next.js pages, server actions, the database (PGlite or Postgres) and the decision engine (`web/src/lib/engine/`): `demand` (per-product forecast), `cashflow` (night-by-night cash with an 80% band), `optimizer` and `plan` (best basket for a budget), `scenario` and `simulate` (what-ifs and recovery), `decisions` (today's actions), `credit` (each customer's own repayment pace, default risk and credit limit) and `advice` (the briefing, forecast, plan, what-if, collections and credit answers the screens and the assistant use, including the survival score and chance of running out of cash). There is no separate server.

## Checks

```bash
cd web
npm run engine:check     # P&L identities, demand backtest, cash identities, optimizer vs brute force, what-ifs, briefing
npm run assistant:check  # name matching, keyword parser, entry repairs, new CFO questions
npm run onboarding:check # opening a shop: stock, cash, bills, suppliers, validation, replacing a shop
npm run sales:check     # cash vs credit at the counter, first-sale pricing
npm run setupagent:check && npm run assistantdrafts:check   # voice setup and assistant entry drafts
npm run i18n:check      # every screen string has Devanagari Hindi
npm run week:check      # a new shop with 7 days of sales: books, best sellers, forecast, shortfalls, dead stock, plan
npm run db:check         # stock and balances reconcile after the seed (stop the dev server first)
npx tsc --noEmit && npm run lint
```

## Privacy and safety

- No audio is stored; speech is turned into text and discarded.
- The app never asks for Aadhaar, OTPs, passwords or bank details.
- Nothing is written without a confirmation, and each confirmed entry runs exactly once.
- Keys live only in `web/.env.local` (git-ignored); the repo runs without any.

## Stack

Next.js 16 (App Router) and TypeScript, Tailwind, Drizzle ORM over PGlite locally or Neon Postgres when deployed, zod, Sarvam AI for speech and language. Deployed on Vercel.

## Docs

- [`docs/PLAN.md`](docs/PLAN.md): the implementation plan, scope and build log
- [`docs/INVESTOR_BRIEF.md`](docs/INVESTOR_BRIEF.md): what it is, how it works, what is advanced, how it differs, a five-minute investor demo
- [`docs/DEMO.md`](docs/DEMO.md): the 3-minute demo script, with the numbers the demo shop shows at its fixed starting point

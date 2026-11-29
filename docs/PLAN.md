# Dukaan CFO: implementation plan

**Every shop deserves a CFO.** Dukaan CFO tells a kirana owner:
- what they earned today, after the cost of goods
- how much cash they can spend
- what to buy with that cash
- what to do next

All of this works by voice, in Hindi, Hinglish or English.

**Deadline:** Mon 30 Nov 2026, end of day.
**Deliverables:**
- a public repo that runs without secret keys
- a demo video of 3 minutes or less
- a pitch deck PDF
- a live link

## 1. Scope

**MVP: the 7-Day Business Survival Dashboard**, as one end-to-end flow:

1. **Morning briefing.** Yesterday's profit, cash in hand, udhaar outstanding, stock risks, and 3–5 prioritized actions.
2. **7-day forecast.** Expected demand per product, stockout dates, the daily cash balance, and payments falling due.
3. **Purchase optimizer.** "I have ₹10,000. What should I buy?" The answer is the basket with the best expected profit that still leaves cash for upcoming payments.
4. **Surprise scenario.** A supplier demands ₹8,000 tomorrow and customer collections are delayed.
5. **Recovery.** The engine revises the basket, says whom to collect from, and shows how much cash is preserved. *This is the demo moment.*

**Rule: the LLM never calculates financial truth.**
- P&L, cash, stock value and forecasts come from deterministic TypeScript code.
- The basket comes from an exact optimizer.
- The LLM only understands the question (filling in a small intent JSON) and explains computed facts in simple words.

**Not in this round:** WhatsApp, a native mobile app, financial health score / lending, and other retail verticals.

## 2. Stack decision

The team doc suggests React Native, FastAPI, Prophet and OR-Tools. With two days left, we keep the working stack:
- **App:** Next.js 16 (App Router) + TypeScript, mobile-first web UI
- **Database:** Postgres through Drizzle (PGlite locally, Neon when deployed)
- **Voice and LLM:** Sarvam for speech-to-text and the LLM (sarvam-105b), with Claude as an option. A keyword fallback works with no key.

We replace the suggested heavy tools with simpler equivalents:
- **Forecasting:** statistical models in TypeScript instead of Prophet. They handle weekday seasonality, trend and festive effects; for daily kirana demand that is equivalent in practice.
- **Optimizer:** an exact multiple-choice knapsack (dynamic programming) instead of OR-Tools. It is provably optimal at this size (about 50 products) and needs no extra dependency or service.

## 3. Data model additions

Rules that stay in force:
- Money is integer paise.
- Stock, balances and cash are always derived from entries, never stored as edited numbers.
- Every write is one transaction.

| Change | Fields | Used for |
|---|---|---|
| `suppliers` + | `credit_days`, `lead_days` | Payment due dates, reorder timing |
| `products` + | `pack_size` (order unit: 25 kg bag, carton of 48), `shelf_life_days` (nullable), `essential` (bool: milk, atta, rice…) | Order rounding, expiry, stockout penalty |
| `purchases` + | `due_on` (date), `method` (cash/upi) | Payables calendar |
| **`supplier_payments`** (new) | supplier, purchase (optional), amount, method, at | Payables. A supplier's due = purchase total − amount paid at purchase − payments. |
| **`obligations`** (new) | kind (rent / salary / electricity / loan / other), title, amount, `due_on`, recurrence (none / monthly), status | Fixed costs in P&L and in the cash forecast |
| **`cash_entries`** (new) | account (`drawer` / `bank`), kind (opening / owner_withdrawal / deposit / loan_in / other), signed amount, note, at | Opening balances and non-P&L money moves |
| `expenses` +, repayments + | `method` (cash/upi) | Which account the money moved in |

**Cash position:**
- **Drawer** = opening + cash sales received + cash repayments − cash expenses − cash supplier payments ± cash entries.
- **Bank/UPI** = the same calculation for UPI.
- **Cash available** = drawer + bank.
- A check script proves this reconciles to the paise.

**Expiry needs no batch table.** Assume remaining stock is first-in-first-out from the latest purchases. The oldest remaining unit's purchase date + `shelf_life_days` = expiry date.

**Seed data** for Gupta Kirana Store, Lucknow, tuned so the demo story happens on its own:
- 57 products and 35 customers, with about 90 days of sales history (bills with item-level cost)
- opening cash (drawer ₹8,000, bank ₹36,000 ninety days ago), and supplier terms:
  - Sharma 7 days, Agarwal 15, FMCG 10, Snacks 7
  - Amul: pay on delivery
- open payables, one of them due this week
- obligations: rent ₹11,000 and salary ₹7,500 on the 1st, electricity ₹3,200 on the 6th (all paid from the bank)
- owner withdraws ₹7,000 every Sunday night; a ₹18,000 second-hand deep freezer bought on 12 Oct
- the drawer is deposited to the bank when it passes ₹25,000; neither account ever goes below zero
- refined oil overstocked from a distributor scheme (7 extra cartons about 10 days ago: ~26 days of cover, ~₹5,000 locked); a couple of slow movers (kishmish)
- milk and bread topped up every morning to about a day and a half of sales
- milk, bread and eggs with shelf life
- three customers overdue on udhaar
- **Tuning targets:**
  - the ideal 7-day basket costs about ₹10,500, more than the ₹10,000 budget
  - buying it all, plus the ₹8,000 supplier demand, causes a cash crunch near day 10–12

## 4. Engines (`src/lib/engine/`)

All engines are pure functions over one **shop snapshot**. `snapshot.ts` loads the snapshot once per request:
- products with stock, cost, price, pack, shelf life and supplier terms
- daily sales per product for the last 56 days
- daily cash, UPI and credit split
- receivables per customer, with their repayment history
- payables with due dates
- obligations and cash positions

Pure functions over a snapshot make the engines fast, testable and explainable. Every output carries a `why` with the numbers that drove it.

### 4.1 Profit engine: `profit.ts`

Daily P&L for any day, week or month:

| Line | Source |
|---|---|
| Sales revenue | Bill totals |
| Cost of goods sold | Sale lines × cost price at time of sale |
| **Gross profit** | Revenue − COGS (also shown as margin %) |
| Fixed-cost allocation | Monthly obligations (rent, salary, electricity) ÷ days in month |
| Day's variable expenses | Transport, packaging, … |
| **Net operating profit** | Gross profit − allocation − variable expenses |

**Money panel**, kept separate so sales are never confused with cash:
- cash received and UPI received
- new udhaar given and udhaar collected
- supplier payments and expenses paid
- opening → closing drawer and bank

### 4.2 Demand engine: `demand.ts`

For each product, a daily forecast for the next 7, 15 or 30 days:
- **Forecast:**
  - level = weighted mean of the last 28 days
  - × weekday profile from the last 8 weeks (trimmed, with festive days down-weighted)
  - × 14-day trend, clamped to ±20%
  - an 80% band from past forecast errors
- **Stockout date:** the first day cumulative expected demand exceeds stock.
- **Reorder quantity:**
  - target = demand over (supplier lead days + 7-day cycle) + safety stock (z·σ·√lead)
  - order = target − stock, rounded up to the pack size
- **Buy today or wait 2 days:**
  - *Wait* if stock covers lead time + 2 days, and show the cash it keeps free.
  - Otherwise *buy today*, and show the profit at risk: shortfall × margin.
- **Excess stock:** cover over 30 days, or over 2× target. Show ₹ locked = excess × cost.
- **Expiry risk:** units expected to remain unsold at the expiry date, with ₹ at risk and a clearance suggestion.
- **Backtest:** `engine:check` hides the last 14 days of history and reports the error against a naive "same as last week" forecast.

### 4.3 Cash engine: `cashflow.ts`

A day-by-day projection for 7, 15 and 30 days, for drawer + bank.

**Money in:**
- forecast sales × the shop's recent cash / UPI / credit split (the credit share is not cash)
- expected udhaar collections per customer, from each customer's own repayment rhythm and average amount; customers already overdue get a lower weight

**Money out:**
- supplier dues on their due dates
- obligations on their dates
- average daily variable expenses
- average owner withdrawals
- planned purchases at the supplier's terms (paid now, or a payable after the credit days)

**Outputs:**
- the daily opening / in / out / closing balance
- the lowest balance and its date
- the first day below the safety buffer (default: 3 days of average spend), with the items that cause it
- a **pessimistic line** (sales at the band's low end, collections × 0.5) shown with the expected line

### 4.4 Purchase optimizer: `optimizer.ts`

**Question:** given budget B, which purchases maximise expected profit, limit stockout risk, and keep enough cash for what is due?

- **Choices:** for each product, buy 0, 1, 2, … packs, up to enough for the week after delivery at the high end of demand. Bigger choices that add no value are dropped.
- **Value of buying k packs:**
  - margin × (expected sales with the extra stock − expected sales without it), over the 7 days after delivery (shorter for milk and bread), using the demand distribution
  - plus, for essentials, 20% of the price per extra unit sold (the customer's other shopping kept)
  - minus waste (units left at expiry × cost), a quarter of the cost of units beyond 30 days of sales, and 2% for money tied up
- **Cost:** the order's cost. Supplier credit is handled by the liquidity check: each supplier's share is paid on delivery + its credit days in the cash projection.
- **Solve:** multiple-choice knapsack by dynamic programming on ₹10 steps.
  - Exact: about 50 products × ~10 choices × ≤10,000 budget steps, in milliseconds.
- **Liquidity check:** run the cash engine with the chosen basket, until the last bill of the order is paid (up to 30 days). If the lowest balance falls below the buffer, cut the budget by the gap and solve again (at most 5 rounds), then fall back to the safe budget.
- **Default budget** = the safe budget: the largest amount (₹500 steps) whose best basket keeps the lowest balance above the buffer. The owner can type or say a different figure.
- **Output:**
  - chosen lines (quantity, cost, expected profit, stockout days avoided)
  - total spend and cash left
  - lines dropped and why (value per ₹ too low, overstock, expiry risk)
  - "ideal basket" vs "your budget" comparison

### 4.5 Decision engine: `decisions.ts` (morning briefing)

Rule-based generators produce candidate actions. Each has:
- a priority score = ₹ impact × urgency
- a title, the ₹ involved, why (the numbers), the suggested action and a link

The top 3–5 are shown.

| Generator | Trigger | Example action |
|---|---|---|
| Collect udhaar | Customers past their usual repayment gap; larger if a cash gap is coming | "Collect ₹3,000 today from Mohan Singh, Rekha, …" |
| Restock now | Stockout before the next possible delivery | "Order 2 bags of cheeni (50 kg) today" |
| Avoid overstock | Cover > 18 days | "Don't buy cooking oil: 18 days in stock, ₹4,500 would be locked" |
| Cash crunch ahead | Forecast falls below the buffer | "Day 12: rent + Agarwal due. Hold non-essential purchases." |
| Supplier due soon | Payable due ≤ 3 days | "Pay Sharma ₹6,200 by Tuesday" |
| Clear expiring stock | Expiry risk > ₹200 | "Bread: 6 packs expire Thursday, offer ₹5 off" |
| Weekend demand | Weekday profile peak | "Milk: order 20 extra for Sunday" |

### 4.6 What-if simulator: `simulate.ts`

A scenario is a list of shocks applied to the snapshot:
- a distributor offer (supplier, amount, discount %, terms)
- a supplier demand (₹ on day N)
- collections delayed by D days or cut by R%
- sales down R%
- an owner withdrawal of ₹W
- a discount on slow stock

**Output, baseline vs scenario:**
- the cash curve, lowest balance and shortage days
- profit effect over the horizon: discount saved − holding cost of overstock − lost sales
- a verdict with reasons

**Distributor offer:**
- Build the offered basket from that supplier's products.
- Flag the units beyond 30 days of cover as overstock.
- Compare the discount ₹ with the cash locked and the shortfall it causes.
- Recommend the best partial order: the optimizer limited to that supplier's products, at discounted cost, within the safe budget.

**Recover:**
- re-run the optimizer with the post-shock budget
- build a collections list, greedily by expected collectable ₹ per call
- suggest delaying non-essential purchases
- report **cash preserved** = lowest balance after − lowest balance before

## 5. AI copilot (voice)

The pipeline is: speech → text (Sarvam) → LLM fills a flat intent JSON → server runs the engines → reply.

**Replies:**
- Fixed Hinglish/English templates with a card hold the exact numbers.
- An optional 1–2 sentence explanation is written by the LLM *from the computed facts only*. If any number in it is not in the facts, the template is used instead.

**Questions:**

| Intent | Example |
|---|---|
| `morning_briefing` | "Aaj kya karna chahiye?" |
| `daily_pnl` | "Aaj kitna kamaya?", "Kal ka munafa?" |
| `cash_position` | "Galle mein kitna paisa hai?", "Kal kitna kharch kar sakta hoon?" |
| `cash_forecast` | "Agle hafte paisa kam padega?" |
| `stock_forecast` | "Cheeni kab khatam hogi?", "Kya zyada pada hai?" |
| `purchase_plan` | "10,000 mein kya kharidun?" |
| `what_if` | "Distributor 20,000 pe 10% de raha hai, lun?", "Sharma kal 8,000 maang raha hai" |
| `collections` | "Kisse paise lene hain?" |

**Voice entries.** Every entry is a preview → Confirm → save, run exactly once:
- sales with items
- udhaar and repayments
- stock received
- stock corrections
- new customers and products
- **New:**
  - expenses ("300 bijli ka bill diya")
  - supplier payments ("Sharma ko 5,000 diye")
  - a lump-sum day sale ("aaj 1,500 cash aur 800 UPI ki sale"), with COGS estimated at the shop's average margin and marked as an estimate
  - owner withdrawal
  - opening cash

## 6. Pages (mobile-first, 48–56px touch targets, labels above fields)

| Route | Content |
|---|---|
| `/` **Briefing** | Mic; four tiles (yesterday's net profit, cash available, udhaar outstanding, stock risks); 3–5 prioritized action cards |
| `/profit` | Day / week / month P&L table, money panel, drawer and bank reconciliation |
| `/forecast` | **Survival dashboard:**<br>• cash projection chart (7 / 15 / 30 days, expected + pessimistic, buffer line, crunch marker)<br>• dues calendar<br>• product table: stock, 7-day demand, stockout date, buy qty, buy today / wait, excess, expiry |
| `/plan` | Budget field (prefilled with the safe budget); optimized basket; dropped items with reasons; ideal vs budget; cash left; "Record as stock-in" |
| `/simulate` | Scenario presets + custom fields; baseline vs scenario chart; verdict; **Recover** button → revised basket, collections list, cash preserved |
| `/suppliers` | Payables by due date; record a payment |
| `/setup` | Opening cash, rent / salary / electricity, supplier terms, pack sizes |
| Existing | Stock, Customers (khata), Sales, Assistant, Help. Rename the app to Dukaan CFO with the tagline |

## 7. Build order

| Phase | Work | When |
|---|---|---|
| 0 ✅ | **Voice entries finish.**<br>• Fix the two known parse issues: the LLM sometimes drops a second item; "100 diye, baaki udhaar" with items is read as plain udhaar.<br>• Add write cases to `assistant:check`.<br>• Browser-check the Confirm / Cancel card. | Sat |
| 1 ✅ | **Ledger + profit.**<br>• Schema migration.<br>• Seed tuning (section 3).<br>• `books.ts` (period books, payables, cash position), `profit.ts`, `flows.ts`.<br>• `/profit` and the Home tiles.<br>• Reconciliation in `db:check`. | Sat |
| 2 ✅ | **Forecasts.**<br>• `seasonality.ts` (weekday, salary week and festival effects learned from sales), `demand.ts`, `cashflow.ts`, `forecast.ts`.<br>• `/forecast` dashboard (7 / 15 / 30 days).<br>• Backtest in `engine:check`: 31% closer than "same as last week" (56% vs 81% error on the final seed). | Sat night – Sun AM |
| 3 ✅ | **Optimizer.**<br>• `optimizer.ts` (exact knapsack, checked against brute force in `engine:check`), `plan.ts` with the safe budget and liquidity loop.<br>• `/plan`: budget chips, orders by supplier with delivery and payment dates, ideal vs your plan, what was left out and why. | Sun |
| 4 ✅ | **Decisions + simulator.**<br>• `decisions.ts`: "Aaj kya karein" on Home (pay bills, collect udhaar, restock, don't overstock, expiring stock, cash crunch), ranked by ₹ × urgency.<br>• `scenario.ts` + `simulate.ts` + `/simulate`: supplier asking early, late udhaar, slow sales, money taken out; Recover = whom to call (counting only half of what they're expected to pay) + a re-planned purchase, with cash preserved. Distributor offers move to Phase 5. | Sun |
| 5 ✅ | **Copilot.**<br>• New questions: `morning_briefing`, `collections`, `what_if` (supplier asking early, late udhaar, slow sales, money taken out, and distributor offers: discount vs extra stock and cash, with the largest safe part order). Answers come from the engines as templates.<br>• New voice entries: expenses (rent, salary or electricity paying most of the month's bill ticks it off) and money taken home.<br>• Cut: lump-sum day sale (bills need items) and LLM explanations. | Sun night |
| 6 | **Ship.**<br>• ✅ Demo run-through: script in `docs/DEMO.md` (3 minutes, with the lines to say and a typed fallback).<br>• ✅ Deploy: live on Vercel + Neon. The demo starts at a fixed moment, Mon 30 Nov 2026 11:30 IST: reset with `npm run db:reset -- --at 2026-11-30T11:30:00+05:30` (with `DATABASE_URL` for Neon) and pin the clock with `DEMO_NOW` (see `docs/DEMO.md`).<br>• ✅ README with no-key quick start (checked from a fresh clone with no keys).<br>• ✅ Seed made realistic: about ₹14,000 of sales and ₹1,200 net profit on an ordinary day (13–14% gross margin; loose staples ~16%, packaged goods ~14%, milk and oil 8–9%), rent ₹9,000, udhaar about ₹12,000 in total (no one over ₹3,000). The owner takes home ₹9,000 a week, and one-off payments (a family loan repaid, a freezer, Dhanteras gold) keep the cash tight enough for the demo.<br>• ✅ Pitch deck (12 slides, Claude Slides artifact; download as PDF from its Share › Export).<br>• ✅ Demo video recorded (2:46, narrated), following `docs/DEMO.md`.<br>• Left: upload the video, make the GitHub repo public, fill the team name and repo link on the last slide. | Mon |

**Cut order if late:**
1. LLM explanations
2. 15 / 30-day horizons
3. expiry
4. `/setup` (seed values only)
5. lump-sum sale entry

**Later, after the MVP:**
- invoice photo → stock-in preview (vision LLM)
- UPI statement import and reconciliation: match receipts to UPI bills and repayments, and ask about the rest
- WhatsApp briefing
- financial health score

## 8. Demo script (≤ 3 minutes)

1. **Briefing (0:00–0:35).** Owner taps the mic: "Aaj kya karna chahiye?" The app shows yesterday's real profit (not sales), cash available and three actions.
2. **Forecast (0:35–1:05).** The 7-day survival dashboard: the cheeni stockout in 4 days, and the cash dip on 5 Dec when rent is due.
3. **Budget (1:05–1:40).** "10,000 mein kya kharidun?" The basket shows what was dropped and why, and the cash left.
4. **Shock (1:40–2:15).** "Sharma kal 8,000 maang raha hai, aur Mohan ka payment late hoga." The curve goes below the buffer on day 3.
5. **Recover (2:15–2:50).** Recover gives a revised basket, whom to collect from, and "₹X cash preserved", all spoken back in Hinglish.
6. **Close (2:50–3:00).** "Every shop deserves a CFO."

## 9. Verification

- **`npm run engine:check`** (new):
  - P&L identities hold exactly (revenue − COGS = gross; drawer/bank close to the paise against derived balances)
  - demand backtest beats the naive forecast
  - optimizer: stays within budget and pack sizes, matches brute force on small cases, and more budget never lowers profit
  - obligations land on their days
  - the seeded shock scenario returns the expected verdict
- `npm run assistant:check`: resolver, keyword parser and write-intent cases, plus about 30 sentences for the new intents.
- `npm run db:check`: stock and balances reconcile after the seed.
- `npx tsc --noEmit`, `npm run lint`.
- In the browser, at phone and desktop widths:
  - run through the demo script
  - check the Briefing, /forecast, /plan and /simulate pages
  - check that a voice entry updates the P&L, cash and forecasts straight away
- Fresh clone with no keys: the keyword fallback and demo data work.

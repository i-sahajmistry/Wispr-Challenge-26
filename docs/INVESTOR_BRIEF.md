# Dukaan CFO: a CFO for every kirana shop

> **Every shop deserves a CFO.** Millions of small Indian shops run on memory, a notebook and a bank balance. They know what they *sold*. They rarely know what they *earned*, whether next week's rent will clear, or which supplier to pay first. Dukaan CFO answers those questions by voice, in Hindi, Hinglish or English, from the shop's own books.

*This brief describes the working prototype in this repository. Every number marked "demo" comes from the built-in demo shop (Gupta Store, Lucknow: 57 products, 35 customers, about 4,500 bills over three months). Market figures and the business model at the end are hypotheses, labelled as such.*

---

## 1. The problem

| What the owner sees today | What is really happening |
|---|---|
| "Sales were ₹30,000 today." | After cost of goods, rent, salary and electricity, that may be a loss. Sales are not profit. |
| "I have ₹40,000 in the bank." | ₹40,000 minus bills due this week, minus the udhaar that will not come back on time. |
| "I'll order more of everything before Diwali." | Money gets locked in slow stock while the fast sellers run out. |
| "Sharma wants ₹8,000 tomorrow." | No idea whether the shop can pay without missing rent on the 1st. |

A kirana owner makes **cash-flow decisions every day with no CFO, no spreadsheet and no time**. Existing apps record transactions. None of them *decide* with the owner.

---

## 2. What it is

A voice-first financial decision engine that runs on the shop's own data and answers four questions:

1. **What did I really earn?** Profit after cost of goods and the bills actually paid.
2. **How much cash can I spend?** Cash every night for the next 30 days, with a pessimistic line and a safety cushion.
3. **What should I buy?** The most profitable basket for a given budget that still leaves cash for upcoming bills.
4. **What should I do next?** Today's three to five most valuable actions, and a plan when something goes wrong.

The owner talks. The system answers with real numbers and asks before it saves anything.

---

## 3. Product tour

| Feature | What the owner does | What they get |
|---|---|---|
| **Voice assistant** (home screen) | Taps the mic once and talks: "Aaj kya karna chahiye?", "10000 mein kya kharidun?" | A spoken, written answer built from the books. Replies in the language the owner spoke (Hindi, Hinglish or English), detected automatically. |
| **Voice entries** | "Mohan ko 3 Maggi udhaar", "repairs ka 650 kharcha cash se" | A preview card first. Nothing is saved until the owner says "haan". Mistakes can be undone. Missing details (quantity, price, cash or UPI, customer mobile) are asked for, not guessed. |
| **Shop setup by voice or form** | Describes the shop: name, city, products, stock, cash, rent | The assistant fills a draft shop as they talk. Or a five-step form. The shop is open in minutes, with an owner-approved summary before anything is created. |
| **Briefing / survival score** | Opens the app | A 0 to 100 score, chance of running out of cash, safe amount to withdraw, and 3 to 5 ranked actions (pay, collect, restock, hold buying, clear dead stock). |
| **Forecast** | Opens Forecast | Cash each night for 7/15/30 days with a likely and a pessimistic line, bills due, what runs out before the next delivery, money stuck in extra stock, items that may expire. |
| **Purchase plan** | "I have ₹10,000" | The best basket per supplier, in whole packs, with delivery and payment dates, expected profit, what was left out and why. |
| **What if?** | "Supplier wants ₹8,000 tomorrow and Mohan will pay late" | Cash-out risk before and after, plus a **recovery plan**: whom to call for udhaar and what purchase to defer so the cushion holds. Also: discount offers from distributors, withdrawals, clearing dead stock. |
| **Counter billing** | Taps products, picks cash / UPI / credit / part credit | A saved bill. Credit needs the customer's name and mobile, so there is always someone to call for the money. |
| **Inventory** | Opens Inventory | Out of stock, low, dead (30+ days unsold), slow (90+ days of cover), with the rupees tied up and a suggested order. Add products by category or from a kirana catalogue. |
| **Customers (udhaar)** | Opens Customers | Per-customer ledger, repayments, how late each customer is *against their own usual pace*. |
| **Expenses and supplier dues** | Records a bill or payment | Everything flows into profit and cash. |
| **My Day / Reports** | End of day | Count the till, deposit, take-home; one page tying sales, costs, cash, udhaar and what needs attention. |
| **Hindi everywhere** | Switch language | Every screen and the assistant work in English or Devanagari Hindi. |

---

## 4. How it works

```mermaid
flowchart LR
  A[Owner speaks or types<br/>Hindi / Hinglish / English] --> B[Speech to text<br/>Sarvam or browser]
  B --> C[LLM reads the sentence<br/>into a small JSON intent]
  C --> D{Question or entry?}
  D -- Question --> E[TypeScript decision engine<br/>reads the books]
  D -- Entry --> F[Checks + asks for missing details<br/>preview card]
  F -- owner says haan --> G[(Shop database<br/>stock, sales, udhaar, cash)]
  E --> H[Reply built from templates<br/>filled with engine numbers]
  G --> E
  H --> I[Written and spoken<br/>in the owner's language]
```

**The one rule: the LLM never calculates money.** It only turns "Sharma kal 8000 maang raha hai" into a structured intent. Profit, cash, stock, forecasts and purchase plans come from deterministic, tested TypeScript. Every reply is a template filled with the engine's numbers, so a number on screen is a number in the books.

**One stack.** Everything is TypeScript in a single Next.js app: UI, server actions, database (PGlite locally, Postgres in production) and the decision engine. No separate model server, no data pipeline. It runs end to end with no keys at all (a keyword parser and the browser's own speech recognition), and gets better voice with a Sarvam key.

---

## 5. What is advanced under the hood

1. **Per-product demand forecasting that understands empty shelves.** Low sales on a day the shelf was empty mean "no stock", not "no demand". Those days are left out so best sellers are not under-ordered. Weekday, salary-week and festival effects are learned from the shop's own history. A product's forecast comes with an 80% range.
2. **Monte Carlo cash-at-risk.** Hundreds of simulated futures per question. Each product's daily demand is a negative-binomial draw (a Poisson whose rate varies day to day) capped by what is on the shelf, with a store-wide busy/quiet shock. Same seed every time, so two plans are compared on the *same* random days.
3. **Udhaar modelled per customer.** Each customer's repayment pace is learned (first-in-first-out matching of repayments to credits), shrunk toward the shop average so one late payment does not brand anyone, with a default risk. "Overdue" means late against *their own* usual pace, not a flat 30 days. This also gives a safe credit limit per customer.
4. **Purchase optimiser.** Chooses whole packs per product to maximise expected profit within a budget, accounting for supplier delivery days, credit days, shelf life, essentials (milk, bread) and slow stock. It is tested against brute force on small cases. The plan is then checked against the cash forecast so it never breaks the safety cushion.
5. **What-if engine with recovery.** Runs any shock (supplier asks early, udhaar slips, withdrawal, sales dip, discount offer) through the same simulation, and proposes a recovery: whom to call (counted at half, in case some don't pay) and what purchase to defer.
6. **Honest profit.** Revenue minus the actual cost of goods at the time of sale, minus expenses on the day they are paid. A quiet day shows no phantom loss.
7. **Safety by design.** Preview before every write, undo, confirmation required to save, per-detail follow-up questions, and no money maths in the LLM.
8. **Language that follows the speaker.** Transcription language is detected per utterance; the reply is written and spoken in that language.

**Engineering evidence.** The repo ships its own checks: engine identities (cash balances every day, P&L identities), a held-out forecast backtest, optimiser-vs-brute-force, sampler statistics for the simulation, sales and onboarding flows against throwaway databases, and a "new shop with 7 days of trading" test that compares every number the app shows against an independent tally (best sellers, dead stock, shortfalls, forecasts, plan, collections, credit limits).

---

## 6. Real impact (demo shop)

All figures below are from the demo shop's books and the engine's output; they are not customer results.

**A normal Sunday on the demo shop (Gupta Store, ₹17.5k opening cash, thin like a real kirana):**

| The owner asks | The system says |
|---|---|
| "Aaj kya karna chahiye?" | Survival score **73/100**. Pay Sharma Traders **₹14,812** by tomorrow. Collect **₹9,475** udhaar from five customers. Cash will fall below the cushion on **1 December** (rent + salary day): hold extra buying. |
| "10000 mein kya kharidun?" | **"Not safely right now."** Upcoming bills and rent leave no spare cash, so the safe buying budget is ₹0. Collect the **₹19,059** of overdue udhaar first. A tool that happily builds a ₹10,000 basket here would cause the crunch. (With a healthier balance it returns an optimised basket: in the 7-day test shop, a ₹9,988 basket of whole packs within a ₹10,000 budget, skipping dead and slow stock.) |
| "Sharma kal 8000 maang raha hai" | Chance of running out of cash goes from **18% to 100%**. Recovery: call Mohan Singh, Deepak Yadav and Rajesh Tiwari for about **₹8,300** of overdue udhaar. |
| "Kitna paisa nikal sakta hoon?" | "Better not to take money out right now": cash could run short in the next 30 days. When there is room, it gives a concrete amount that keeps the chance of running dry under 5%. |
| "Distributor 20000 par 10% de raha hai" | **"Don't do it as planned."** The discount is real, but the cash dip takes the chance of running dry from **14% to 93%**. When cash allows, it recommends taking only the part that sells within a month. |

**Why these matter to the owner (the mechanisms, not promised percentages):**

- **Fewer cash crises.** The 1st-of-month squeeze (rent, salary, a supplier bill together) is seen days ahead, not discovered at the till.
- **Faster udhaar recovery.** About ₹19k of the demo shop's ₹21.6k udhaar is overdue against each customer's own pace. The system names whom to call first.
- **Less money stuck on shelves.** Dead and slow stock is quantified in rupees and excluded from reorders.
- **Fewer stock-outs on fast sellers.** The reorder list and purchase plan lead with items that run out before the next delivery.
- **Better buying under a cash limit.** The plan is the best basket the cash allows, not the biggest.

**Measured on test data.** On the 7-day-old test shop, per-product weekly demand lands within a few units of what actually sold (for example 56 forecast vs 58 sold for the top seller), and a product that sold out on day 3 is forecast near its true demand (97 vs a true 98) instead of the 45 it actually managed to sell. On the demo history's held-out two weeks, the product forecasts' error was 56% against 81% for "same as last week" (701 product-days, 31% closer).

*Pilot metrics to collect next (not yet measured): udhaar days outstanding, stock-outs per month, working capital freed, and owner time saved per day.*

---

## 7. How this is different

| | Ledger apps (udhaar books) | Billing / GST / POS apps | Full ERP / inventory suites | Generic AI chatbots | **Dukaan CFO** |
|---|---|---|---|---|---|
| Records sales and udhaar | Yes | Yes | Yes | No | **Yes** |
| Real profit (after cost of goods and paid bills) | Rarely | Partly | Yes, with setup | No | **Yes, by default** |
| Cash forecast with risk | No | No | Rarely | Cannot compute reliably | **Nightly, with simulated risk** |
| "What should I buy with ₹10,000?" | No | No | Reorder points | Guesses | **Optimised basket within the cash cushion** |
| Per-customer repayment behaviour | Reminders | No | No | No | **Learned pace, default risk, credit limit** |
| What-if and recovery plans | No | No | No | Generic advice | **Simulated, with a concrete recovery** |
| Hindi / Hinglish voice, end to end | Partial | Rare | Rare | Yes, but ungrounded | **Yes, grounded in the shop's books** |
| Trustworthy numbers | n/a | n/a | n/a | Can invent figures | **LLM never does the maths** |
| Works for a shop with no IT | Yes | Moderate | No | Yes | **Yes: talk to it** |

The pattern in the market: tools either **record** (ledger, billing) or **talk** (chatbots), and the two rarely meet. Dukaan CFO puts a decision engine between them: it reads the shop's real books and speaks the owner's language.

---

## 8. Our selling points

1. **Decisions, not records.** The product starts where bookkeeping apps stop: "what should I do today?"
2. **Voice-first, Indian-language-native.** Built for an owner with a customer in front of them and no time for forms.
3. **Trust through grounding.** The AI explains; the tested engine calculates. Previews and undo protect the books.
4. **Risk, not just averages.** A survival score and chance of running dry, because small shops fail on cash timing, not on profit margins.
5. **Udhaar intelligence.** Credit is the largest hidden risk in a kirana. Per-customer behaviour, overdue by their own pace, and a safe limit.
6. **Cheap to run, easy to deploy.** One TypeScript app. Works with no API keys; scales to Postgres. A new shop is live in minutes.
7. **A data flywheel.** Every shop's books improve its own forecasts, and structured purchase and credit data across shops is the base for supplier and credit products.

---

## 9. Trust, privacy and safety

- No audio is stored; speech becomes text and is discarded.
- The app never asks for Aadhaar, OTPs, passwords or bank details.
- A visitor can paste their own Sarvam key; it is used for their requests only and never stored on the server.
- Every saved entry is previewed and confirmed; undo is one tap.
- The demo shop is synthetic. No real customer data is in the repo.

---

## 10. A five-minute investor demo

Use the demo shop at its fixed starting point (`npm run db:reset -- --at 2026-11-30T11:30:00+05:30`, with `DEMO_NOW` set to the same time; see `docs/DEMO.md`). Without the pinned clock the numbers move slightly with the date; say what the screen shows.

| Time | Do | Land this point |
|---|---|---|
| 0:00 | Home screen. | "Owners see sales. This shows profit, cash and what is owed." |
| 0:30 | Tap the mic: **"Aaj kya karna chahiye?"** | A spoken, ranked action list and a survival score in the owner's language. |
| 1:15 | Forecast page. | "Cash every night, a pessimistic line, and the squeeze on the 1st, seen a week ahead." |
| 2:00 | **"10000 mein kya kharidun?"** | On this tight-cash shop it says "not safely right now" and points at the ₹19k overdue udhaar: it protects the owner from a bad purchase. (The optimiser itself is shown on the Plan page and in the 7-day test.) |
| 2:45 | **"Sharma kal 8000 maang raha hai"**, then open What if. | Risk jumps from 18% to 100%; the recovery plan names who to call. |
| 3:45 | Say or type **"repairs ka 650 kharcha cash se"**, tap Save. | A write: preview, confirm, undo. "The AI never saves without a yes." |
| 4:30 | Show the checks passing in a terminal. | "Every number is computed by tested code, and we test against an independent tally." |

---

## 11. Where we are, and what is next

**Today (working prototype):** all features above; Hindi and English UI; voice setup and voice entries; deterministic engine with simulation; automated checks; deployable on a laptop or Postgres.

**Honest limits:**
- Single shop per database; the prototype has no multi-shop or multi-user accounts.
- Not a GST invoicing product; no payment-gateway integration yet.
- The demo history is synthetic; the engine has not yet been calibrated on real shops' data.
- Forecasts use each shop's own history; very new shops (under three weeks) get simple, conservative estimates and say so.

**Next:**
1. **Pilot with 10 to 20 real kirana shops** to measure udhaar recovery, stock-outs and working capital freed.
2. **WhatsApp-first**: reminders to customers and a daily CFO note to the owner.
3. **Supplier ordering**: one-tap purchase orders from the plan.
4. **Calibrate** demand and repayment models on pilot data.
5. **Multi-user and multi-shop**; accountant view.

---

## 12. Market and business model (hypotheses to validate)

- **Market:** India has on the order of ten million or more kirana and general stores (commonly cited estimates are around 12 million). Most do not use any financial planning tool beyond a notebook or a ledger app. *Figure to be sourced and refined before external use.*
- **Pricing hypothesis:** a low monthly subscription per shop, tiered by features (voice entries, forecasts, multi-shop).
- **Adjacent revenue hypotheses:** distributor and supplier programmes (verified demand and purchasing data), and working-capital or credit offers based on observed cash flow and udhaar behaviour.
- **Why we can win:** the engine, the language layer and the books live together. A competitor with only a ledger lacks the decision layer; one with only a chatbot lacks trusted numbers.

---

## 13. Run it

```bash
cd web
npm install
npm run dev          # http://localhost:3000, opens shop setup on a new database
npm run db:reset     # or load the demo shop (Gupta Store)
```

See the [README](../README.md) for keys, deployment and the full list of checks, and [DEMO.md](DEMO.md) for the three-minute demo script.

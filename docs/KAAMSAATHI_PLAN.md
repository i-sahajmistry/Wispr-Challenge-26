# KaamSaathi — Development Plan (draft)

Working plan for the Round 2 prototype, based on the draft PRD in `docs/KaamSaathi.md`.
The PRD is not final; this plan builds only the P0 demo flow first and lists everything else
as optional or deferred. Update this file when the final docs land.

**Deadline:** Monday 30 Nov 2026, end of day (GitHub repo, ≤3 min YouTube demo, pitch deck PDF, optional live link).
**Today:** Saturday 28 Nov. Stages 0–1 are done; about 2 working days remain, so scope is the main risk.

---

## 1. The basic app: core features

The basic app lets a shop owner **keep all the shop's details just by speaking naturally**, and
then shows what those records mean. More features will be built on top of these later. Everything
below is P0 for the prototype.

| # | Core feature | Owner says (examples) | What the app does |
|---|---|---|---|
| 1 | **Record what was sold, by voice** | "2 kilo chawal aur ek Maggi, cash mein" · "Sunita ko 500 ka saamaan udhaar" | Builds a bill from the catalog prices, shows a preview, and on Confirm saves the sale, **deducts stock** and **adds to revenue** (and udhar, if on credit), all in one transaction |
| 2 | **Record what came into stock, by voice** | "Sharma Traders se 20 kilo cheeni aayi, 900 rupaye diye" · "50 Parle-G aaye" | Previews and saves a purchase: **adds stock**, records the supplier and amount paid, and updates the buying price if a new one is said |
| 3 | **Low-stock alerts** | "Kya khatam hone wala hai?" | Home and Stock pages list items below their minimum, and the assistant can read them out |
| 4 | **Daily, weekly and monthly revenue** | "Aaj kitni sale hui?" · "Is hafte ki kamai?" · "Pichhle mahine se zyada hua?" | Report page with Day / Week / Month views: sales, money received (cash/UPI), udhar given, estimated profit, and comparison with the previous period |
| 5 | **Predictions: revenue and restocking** | "Is mahine kitni sale hogi?" · "Cheeni kab khatam hogi?" · "Kal kya mangwana hai?" | Statistical forecasts from the shop's own history: expected revenue for the coming days and month, days of stock left per item, and a suggested order list per supplier (see §5) |

Supporting pieces that the core features need: udhar and repayments (credit sales create them),
customers and products created on the fly by voice, and confirm-before-save for every write.

### Scope for Monday

The demo must prove one thing: **the assistant runs the shop's books from speech, using real records, asks before it changes anything, and tells the owner what is coming.**

| In scope (P0, must work end to end) | Maybe, if time (P1) | Out of scope for Monday |
|---|---|---|
| The five core features above | Expenses (voice + list) | Login, users, roles, multi-store |
| Voice/text assistant with intent → preview → confirm → save | Reminders (create by voice, list) | Real WhatsApp API (a `wa.me` link is fine) |
| Customers, udhar (credit), repayments, ledger | Udhar collection prediction (who is likely to pay late) | Returns, refunds, discounts per item |
| Adjust stock (damage, counting corrections) | Sarvam TTS (Bulbul) for better Hindi/Gujarati voice | Recurring reminders, expiry tracking |
| Pages reflect voice changes immediately | Gujarati language toggle | Machine-learning models; LLM-made forecasts |
| Persistent database + 3 months of realistic demo data | Edit or undo the last entry by voice | Product photos, barcode, printing |

Kept from the current repo: Sarvam speech-to-text (Saaras v4) → local Whisper → browser
fallback, the LLM layer (`generateJson` over Sarvam-105B / OpenAI-compatible / Claude),
the browser Sarvam key panel, usage limits, voice input with silence auto-stop, and
browser text-to-speech.

---

## 2. Database

### Choice: PostgreSQL through Drizzle ORM, two drivers

| Where | Database | Why |
|---|---|---|
| Local / fresh clone | **PGlite** (Postgres compiled to WASM, stored in `web/.data/`) | No install, no account, no secret: the repo still "starts without keys". Data survives restarts. |
| Deployed demo (Vercel) | **Neon Postgres** (free tier, via the Vercel Marketplace) with `DATABASE_URL` | Vercel's filesystem is not persistent, so the live link needs a hosted database. Same Postgres SQL as local. |

One schema and one set of migrations serve both. `lib/db.ts` picks the driver: `DATABASE_URL`
set → Neon, otherwise PGlite. If the deployed app has no `DATABASE_URL`, it falls back to an
in-memory PGlite seeded on start, with a "demo data resets" banner.

PRD alignment: PostgreSQL as suggested, multi-record operations in database transactions, exact
money arithmetic.

### Rules that keep the numbers right

- **Money is stored as integer paise** (`bigint`), never floats. ₹45.50 → `4550`. Formatting happens only in the UI.
- **Quantities are `numeric(12,3)`** (kg, litre, packet, piece). Converted at the edges with care.
- **Balances are derived, not stored.** Customer udhar = sum of their ledger rows; stock = sum of inventory movements. A cached `products.quantity` is updated in the same transaction as each movement, and a check script verifies it matches.
- **Every write goes through a service function** (`lib/services/*.ts`) inside one transaction: a sale writes the sale, its items, stock movements and (for credit) a ledger row together, or nothing.
- **Cost snapshot:** each sale item stores the product's purchase price at sale time, so gross profit stays correct when prices change.
- **Times are stored in UTC**; "today", "this week" and so on are computed in Asia/Kolkata.
- **No duplicate writes:** the assistant's proposed action is saved as a `pending_actions` row; confirming executes it once and marks it done, so a double tap or retry can't record the sale twice.

### Tables (single store for the prototype)

| Table | Key columns |
|---|---|
| `stores` | id, name, city, phone, preferred_language |
| `products` | id, name, aliases (text[] — "cheeni", "sugar", "चीनी"), category, unit, purchase_price_paise, selling_price_paise, quantity, min_stock, is_active |
| `inventory_movements` | id, product_id, change_qty, reason (sale, purchase, adjustment, opening), reference_id, created_at |
| `customers` | id, name, aliases, phone, notes, created_at |
| `sales` | id, customer_id?, total_paise, paid_paise, payment_method (cash, upi, credit, mixed), status, source (voice, manual, seed), created_at |
| `sale_items` | id, sale_id, product_id, quantity, unit_price_paise, total_paise, cost_price_paise |
| `customer_ledger` | id, customer_id, type (credit_sale, repayment, adjustment), amount_paise (+ owed, − paid), reference_id, description, created_at |
| `expenses` | id, category, amount_paise, description, created_at |
| `suppliers` | id, name, phone, address |
| `purchases` / `purchase_items` | supplier, items, total_paise, paid_paise, created_at |
| `reminders` | id, title, type, due_at, status |
| `pending_actions` | id, intent, payload (jsonb, validated), status (pending, confirmed, cancelled), created_at, executed_at |
| `messages` | id, role, text, intent?, created_at (conversation history and context) |

`users`/auth from the PRD are deferred: the prototype is a single demo shop with no login.

---

## 3. Demo data: three months of a believable kirana shop

A deterministic seed script (`npm run db:seed`, fixed random seed) creates **"Gupta Kirana Store, Lucknow"**
with history from **1 Sep 2026 up to the moment it runs** (today has the morning's bills too), so the dashboard, charts and "this month vs last
month" questions have real numbers. `npm run db:reset` drops, migrates and reseeds. A small
"Reset demo data" button in Settings does the same for the live link after judges try it.

**Contents**

- **~60 products** across staples (aata, chawal, cheeni, dal, oil), dairy (Amul milk, curd, paneer), snacks and biscuits (Maggi, Parle-G, Lays), beverages, personal care and household, with realistic Lucknow prices, margins of about 5–20 %, units and minimum stock levels. Each has Hindi/Hinglish aliases for voice matching.
- **~35 customers**, about 12 of them with running udhar of ₹200–₹4,000 and a repayment pattern (some regular, a few overdue).
- **5 suppliers** (for example Sharma Traders, Agarwal Wholesale, the Amul distributor) with weekly purchases and a couple of unpaid balances.
- **Daily sales:** about 25–60 bills a day, with a mix of cash (~45 %), UPI (~40 %) and credit (~15 %). Sundays and evenings are busier, a festive spike in the Diwali weeks of early November, and a quieter month start/end pattern.
- **Expenses:** rent and electricity monthly, a helper's salary, plus delivery, packaging and maintenance as they come up.
- **Purchases** restock items before they run out, but **3–5 products are deliberately left low** today so the low-stock alert has something to show.
- **A few open reminders**: supplier payment due, collect from an overdue customer.

**Kept clear for the live demo:** the PRD demo script adds "Ramesh" as a new customer, so the
seed does **not** contain a Ramesh. It does contain look-alike names (Ramesh Yadav vs Ramesh
Gupta can be added live) to show the "which one?" clarification.

**Integrity:** the seed builds rows with the same pricing and ledger helpers as the services,
bulk-inserts them, then runs `npm run db:check`, which fails if any product's stock or any
customer's balance doesn't reconcile with its movements and ledger.

---

## 4. How the assistant works

The AI is an interface, not the source of truth (PRD §14). Pipeline for one utterance:

1. **Speech → text:** existing `/api/transcribe` (Sarvam Saaras v4 codemix; Gujarati via `gu-IN`). The transcript is shown and editable.
2. **Text → intent JSON:** `generateJson` with a zod discriminated union of the supported intents (below). Input includes the last few messages, so "usne 500 de diye" resolves to the last customer. The model never sees or invents prices or balances.
3. **Resolve against the database:** fuzzy match customer and product names to aliases (Hindi/Hinglish/English spellings). More than one match → ask which one. No match → offer to create it.
4. **Validate:** stock available, amounts positive, repayment not more than the balance (unless the user confirms an advance), price looked up from the catalog.
5. **Preview card + spoken summary** for anything that changes records, with Confirm / Edit / Cancel. Saved as a `pending_actions` row.
6. **Confirm → service function** in one transaction → success message with the new balance or stock.
7. **Read questions skip confirmation:** the server runs a fixed query (today's sales, stock of X, balance of Y, summary) and fills a reply template in Hinglish or English, with an answer card and quick-reply buttons. Templates keep every number exact and need only one LLM call per question (~0.5 s with Sarvam-105B).
8. **No LLM configured, or the call fails:** a keyword parser fills the same intent object and finds product/customer names in the sentence, so the app still answers common questions without any key (`npm run assistant:check`).

**Intents (P0):**

- Writes (preview → confirm): `record_sale` (items + payment method, optional customer), `record_credit`
  (lump-sum udhar), `record_payment`, `add_stock` (purchase: items, quantities, optional supplier,
  amount paid and new buying price), `adjust_stock`, `add_customer`, `add_product`.
- Reads: `check_stock`, `low_stock`, `check_balance`, `pending_udhar`, `sales_summary`
  (period: today, yesterday, this/last week, this/last month or a date), `compare_periods`,
  `business_summary`.
- Predictions: `forecast_revenue` (rest of week or month, next N days), `stock_runout`
  (when will X run out), `restock_suggestions` (what to order, optionally for one supplier).
- Plus `clarify` and `unsupported`.

**P1, if time:** `record_expense`, `create_reminder`, `top_products`, `undo_last`.

---

## 5. Predictions (statistical, explainable)

Forecasts are computed in code from the shop's own records. They are simple, deterministic and
explainable to a shop owner; the LLM only puts the computed numbers into words. Every forecast is
labelled as an estimate, shows a likely range, and says "not enough history yet" when there are
fewer than 14 days of sales (or fewer than 5 sales of that product).

### Revenue forecast

- **Baseline by weekday:** the average sales for each weekday (Mon…Sun) over the last 8 weeks, so
  busy Sundays and quiet Tuesdays are both captured. Festive outlier days (more than 2× the weekday
  median, such as the Diwali week) are down-weighted so they don't inflate normal weeks.
- **Recent trend:** the ratio of the last 14 days to the 14 days before, clamped to ±20 %, applied to the baseline.
- **Outputs:** expected sales for each of the next 7 days, **projected month total** = month-to-date
  actual + forecast for the remaining days, and the same for the week. Shown with a range taken from
  how far actual days differed from the baseline over the last 8 weeks (10th–90th percentile).
- **Where it shows:** a "This month so far / expected by month end" card on Home, forecast bars
  (lighter, dashed outline) after today on the Report chart, and assistant answers like
  "Is mahine lagbhag ₹3.3–3.5 lakh ki sale hogi."

### Restocking forecast

- **Daily usage per product:** quantity sold per day over the last 28 days, with the last 7 days
  weighted more (so a recent change in demand shows quickly). Days with zero stock are excluded so
  a stock-out doesn't look like zero demand.
- **Days of stock left** = current quantity ÷ daily usage → "Cheeni about 3 days mein khatam hogi (Tuesday)".
- **Reorder point** = usage until the supplier's next visit (lead time, from supplier visit days)
  plus safety stock (3 days of usage, never below `min_stock`).
- **Suggested order quantity** = enough to cover until the visit after next plus safety stock, minus
  what is in stock, rounded up to a sensible pack size (whole packets, 5 kg steps for loose staples).
- **Where it shows:** a "What to order" page grouped by supplier, with the next visit day, each item's
  days left, suggested quantity and estimated cost; a "days left" column on the Stock page;
  low-stock alerts that also warn about items that will run out before the next delivery.

### Checking the forecasts

A backtest script (`npm run forecast:check`) hides the last 14 days of seed data, forecasts them, and
reports the error (MAPE for weekly revenue, and how many stock-outs the restock list would have
prevented). Target: weekly revenue within ±10 %, and no stock-out among items the list flagged.
The seed already has weekday, festive and price-change patterns, so the forecasts have something real to find.

---

## 6. Pages

Built in Stage 1: bright daylight theme, hub-and-spoke navigation (no sidebar or hamburger menu),
a big "Back to Home" button on every sub-page, Help in the top bar, and a **floating mic on every page**
that opens the assistant.

| Page | Content | Status |
|---|---|---|
| **Home** | Mic hero with "Try saying" examples, KPI cards (today's sales vs yesterday, udhar to collect, low stock), action cards, low-stock alerts, recent activity. **Add:** month so far + expected month total | Built; forecast card to add |
| **Assistant** | Conversation, big mic, editable transcript, typed input. **Add:** preview cards with Confirm / Edit / Cancel | Built; previews in Stage 3 |
| **Stock** | Search, category filter, low-stock toggle, stock value. **Add:** days left, "What to order" link | Built; days left to add |
| **What to order** (new) | Restock suggestions grouped by supplier, with next visit day, quantities and estimated cost | Stage 4 |
| **Customer Udhar** | Balances, overdue badges, khata with running balance, links to bills | Built |
| **Report** | Day view with 30-day chart, money split, best sellers, bill list. **Add:** Week and Month views with comparison to the previous period, forecast bars | Day view built; week/month in Stage 4 |
| **Bill detail**, **Help** | Items, payment and udhar; how to speak and data-safety notes | Built |
| Expenses, Reminders, Suppliers, Settings | P1: simple lists from the same data; Settings for store info, language, Sarvam key, Reset demo data | P1 |

Every page reads from the same service/query layer the assistant uses, so a voice action
shows up on every page on the next render.

---

## 7. Build order

Each stage ends in something that works and can be committed. Stages 2–4 map to the core features
in §1: Stage 2 covers features 3–4 by voice, Stage 3 covers features 1–2, Stage 4 adds feature 5
and the week/month reports.

| Stage | When | Work | Done when | Status |
|---|---|---|---|---|
| **0. Data foundation** | Sat | Drizzle + PGlite/Neon switch, schema, migrations, services with transactions, seed (3 months), `db:reset`, `db:check` | `db:reset && db:check` pass; stock and balances reconcile | ✅ Done |
| **1. App shell + read views** | Sat | Daylight theme, top bar + floating mic, Home, Stock, Customer Udhar + khata, Daily Report + chart, bill detail, Help, restyled assistant | Pages show seed data; mobile layout works | ✅ Done |
| **2. Assistant: reads** | Sun | Intent schema, entity resolver (aliases, fuzzy match, "which one?"), read intents answered from queries (stock, low stock, udhar, sales for any period, compare periods), spoken replies | "Aaj kitni sale hui?", "Is hafte ki kamai?", "Kitna doodh bacha hai?", "Sunita ka kitna udhaar hai?" answer correctly | ✅ Done |
| **3. Assistant: writes** | Sun | Preview cards, pending actions, confirm/edit/cancel; voice sale (stock down, revenue up), voice stock-in (purchase, stock up), credit, repayment, adjust stock, new customer/product; conversation context | The PRD demo script passes; a voice sale and a voice stock-in show up on Home, Stock and Report immediately | |
| **4. Reports + predictions** | Sun night | Week and Month report views with previous-period comparison; revenue forecast and restock forecast (§5) with the "What to order" page, Home forecast card, days-left column; forecast intents in the assistant; `forecast:check` backtest | Backtest within target; "Is mahine kitni sale hogi?" and "Kya mangwana hai?" answer with numbers that match the pages | |
| **5. Quality pass** | Mon morning | An eval set of ~50 utterances (Hindi, Hinglish, English, a few Gujarati) covering all five core features, with expected intents/entities; fix misses; latency check; error states (unclear speech, ambiguous name, not enough stock, not enough history) | ≥90 % of the eval set right; every failure gives a helpful message | |
| **6. Deploy + submit** | Mon | Neon database + Vercel env vars, seed production, public repo with README (runs with no keys), record ≤3 min demo, pitch deck PDF | Live link works on a phone; video and deck uploaded | |
| **P1 extras** | Only if ahead | Expenses, reminders, udhar collection prediction, undo by voice, Sarvam TTS, Gujarati toggle, `wa.me` share of a bill | — | |

**If time runs short, cut in this order:** week/month comparison detail → per-supplier grouping on
"What to order" (keep a flat list) → forecast ranges (keep the single estimate) → `adjust_stock`
and `add_product` by voice. The voice sale, voice stock-in, low-stock alerts, revenue views and
one revenue + one restock prediction stay in.

---

## 8. Decisions needed from you

1. **Neon account:** create a free Neon database from the Vercel project's Storage tab (it sets `DATABASE_URL` automatically). Without it the live link uses demo data that resets.
2. **Store persona:** "Gupta Kirana Store, Lucknow" is a placeholder. Change the name, city or language mix if you want.
3. **Gujarati:** P1 by default. Move it to P0 if the demo should show it.
4. **Voice output:** browser TTS for now; Sarvam's Bulbul voice sounds better but uses credits.
5. **Final PRD:** when it arrives, re-check §1 (core features and scope), §4 (intents) and §5 (predictions) against it before Stage 3.

# KaamSaathi — Development Plan (draft)

Working plan for the Round 2 prototype, based on the draft PRD in `docs/KaamSaathi.md`.
The PRD is not final; this plan builds only the P0 demo flow first and lists everything else
as optional or deferred. Update this file when the final docs land.

**Deadline:** Monday 30 Nov 2026, end of day (GitHub repo, ≤3 min YouTube demo, pitch deck PDF, optional live link).
**Today:** Saturday 28 Nov. That leaves about 2.5 working days, so scope is the main risk.

---

## 1. What we build (and what we don't)

The demo must prove one thing: **the assistant runs the shop's books from speech, using real records, and asks before it changes anything.**

| In scope (P0, must work end to end) | Maybe, if time (P1) | Out of scope for Monday |
|---|---|---|
| Voice/text assistant with intent → preview → confirm → save | Expenses (voice + list) | Login, users, roles, multi-store |
| Record sale (items, cash/UPI/credit, stock deducted) | Reminders (create by voice, list) | Real WhatsApp API (a `wa.me` link is fine) |
| Add/check/adjust stock, low-stock list | Sales/expense trend charts (months of seed data) | Returns, refunds, discounts per item |
| Customers, udhar (credit), repayments, ledger | Suppliers and purchases (seed data only, read-only) | Recurring reminders, expiry tracking |
| Read questions: today's sales, stock, balance, summary | Sarvam TTS (Bulbul) for better Hindi/Gujarati voice | AI recommendations beyond simple low-stock rules |
| Dashboard reflecting changes immediately | Gujarati language toggle | Product photos, barcode, printing |
| Persistent database + 3 months of realistic demo data | | |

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
7. **Read questions skip confirmation:** the server runs a fixed query (today's sales, stock of X, balance of Y, summary) and the LLM only phrases the result in the user's language, with the numbers passed in.

**Intents (P0):** `record_sale` (items + payment method, optional customer), `record_credit`
(lump-sum udhar), `record_payment`, `add_customer`, `add_product`, `add_stock`, `adjust_stock`,
`check_stock`, `low_stock`, `check_balance`, `pending_udhar`, `sales_summary` (today, week, month),
`business_summary`, plus `clarify` and `unsupported`.
**P1, if time:** `record_expense`, `create_reminder`, `compare_periods`, `top_products`.

---

## 5. Pages

Mobile-first, a bottom nav on phones and a sidebar on desktop, with a **mic button on every page**
that opens the assistant.

| Page | P0 content |
|---|---|
| **Assistant** (home on mobile) | Conversation, big mic, editable transcript, preview cards, example commands |
| **Dashboard** | Today's sales (cash / UPI / credit split), transactions, estimated gross profit, outstanding udhar, low-stock count, recent sales, a 30-day sales chart from the seed data |
| **Inventory** | Search, category filter, stock and value, low-stock badge, adjust stock |
| **Customers** | List with balances, pending-first sort, customer ledger (date, description, debit, credit, running balance), record payment |
| **Sales** | History with filters, bill detail |
| Expenses, Reminders, Reports, Suppliers | P1: simple lists/charts from the same data |
| **Settings** | Store info, language, Sarvam key, Reset demo data |

Every page reads from the same service/query layer the assistant uses, so a voice action
shows up on the dashboard on the next render.

---

## 6. Build order

Each stage ends in something that works and can be committed.

| Stage | When | Work | Done when |
|---|---|---|---|
| **0. Data foundation** | Sat | Drizzle + PGlite/Neon switch, schema, migrations, services with transactions, seed (3 months), `db:reset`, `db:check` | `db:reset && db:check` pass; stock and balances reconcile |
| **1. App shell + read views** | Sat–Sun | Layout + nav + floating mic, Dashboard, Inventory, Customers + ledger, Sales history | Pages show seed data; mobile layout works |
| **2. Assistant: reads** | Sun | Intent schema, entity resolver, read intents answered from queries, spoken replies | "Aaj kitni sale hui?", "Kitna doodh bacha hai?", "Sunita ka kitna udhaar hai?" answer correctly |
| **3. Assistant: writes** | Sun | Preview cards, pending actions, confirm/edit/cancel, sale/credit/payment/stock/customer writes, conversation context | The 7-step PRD demo script passes and the dashboard updates |
| **4. Quality pass** | Sun night–Mon | An eval set of ~40 utterances (Hindi, Hinglish, English, a few Gujarati) with expected intents/entities; fix misses; latency check; error states (unclear speech, ambiguous name, low stock) | ≥90 % of the eval set right; every failure gives a helpful message |
| **5. Deploy + submit** | Mon | Neon database + Vercel env vars, seed production, public repo with README (runs with no keys), record ≤3 min demo, pitch deck PDF | Live link works on a phone; video and deck uploaded |
| **P1 extras** | Only if ahead | Expenses, reminders, trend charts, Sarvam TTS, Gujarati toggle, `wa.me` share of a bill | — |

---

## 7. Decisions needed from you

1. **Neon account:** create a free Neon database from the Vercel project's Storage tab (it sets `DATABASE_URL` automatically). Without it the live link uses demo data that resets.
2. **Store persona:** "Gupta Kirana Store, Lucknow" is a placeholder. Change the name, city or language mix if you want.
3. **Gujarati:** P1 by default. Move it to P0 if the demo should show it.
4. **Voice output:** browser TTS for now; Sarvam's Bulbul voice sounds better but uses credits.
5. **Final PRD:** when it arrives, re-check §1 (scope) and §4 (intents) against it before Stage 3.

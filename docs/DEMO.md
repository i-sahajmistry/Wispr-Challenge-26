# Demo script (3 minutes)

**Before recording**
- Reset the demo data so the history ends today: `cd web && npm run db:reset` (dev server stopped; for the live site, the same with the Neon `DATABASE_URL`).
- Phone-sized browser window (or a real phone on the live link), sound on, Sarvam key set so replies are spoken.
- The numbers below are from a reset on 29 Nov 2026; they move a little with the date. Say what the screen shows.

| Time | Screen | Say / tap | What to point out |
|---|---|---|---|
| 0:00–0:15 | Home | "Kirana owners see sales, not profit. Dukaan CFO is a CFO for every shop, by voice." | Yesterday's profit (not sales), cash in drawer + bank, udhaar to collect |
| 0:15–0:40 | Home → mic | Tap the mic: **"Aaj kya karna chahiye?"** | Spoken top 3: pay Sharma by tomorrow, order cheeni, Maggi and more for Monday, collect udhaar from Deepak, Mohan Singh, Imran and others, and don't buy refined oil (22 days of stock). The same list is on Home under "Aaj kya karein". |
| 0:40–1:05 | Forecast | Open **Forecast** (15 days) | Cash each night with the pessimistic line and the cushion; bills due; "will run out before delivery"; ₹ stuck in refined oil (overstock) |
| 1:05–1:40 | Bolo | **"10000 mein kya kharidun?"** then open the plan | The basket by supplier with delivery and payment dates, profit it adds, what's left out (refined oil: too much stock), cash stays above the cushion. Note: the LLM didn't pick these; an exact optimizer did. |
| 1:40–2:15 | Bolo | **"Sharma kal 8000 maang raha hai, aur Mohan ka payment late hoga"** | Cash falls below the cushion (and near zero). The reply already says what to do. |
| 2:15–2:45 | What if… (tap "See the full plan") | Point at the three numbers and the chart | **Recover**: whom to call (counted at half, in case some don't pay), a smaller purchase that keeps essentials, and **"₹X cash preserved"** |
| 2:45–2:55 | Bolo | **"Distributor 20000 ka maal 10% chhoot pe de raha hai, lun?"** (optional, if time) | "Not all of it: take only ₹X." Discount vs stock that won't sell in a month vs cash. |
| 2:55–3:00 | Home | "Every shop deserves a CFO." | |

**Lines to land**
- "Sales are not profit": the profit card subtracts cost of goods, rent, salary and electricity.
- "The AI never does the maths": the LLM only understands the sentence; every number comes from tested code (show `npm run engine:check` passing for a second if there's time).
- "Safe to spend" is a real number: it keeps a 3-day cushion every night until this order's bills are paid.

**If the mic misbehaves**, type the same sentences in Bolo; with no key the keyword parser understands all of them.

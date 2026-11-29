# Demo script (3 minutes)

**The one idea to get across:** other apps record what happened. Dukaan CFO tells the owner what to do next, worked out from his own shop's data, by voice.

**Rule for the whole demo: never more than 2 seconds of silence.** Every wait has a line in the **Fill** column. Say it while the app is working, not while it is listening.

The recorded video (`video/dukaan-cfo-demo.mp4`, 2:46) follows this script with the same numbers.

---

## One starting point: Mon 30 Nov 2026, 11:30 am

The video, the deck, the submission and the live link all show the same shop at the same moment. Two things make that happen:

1. **The data is reset to a fixed time.** Stop the dev server first, then:

    ```bash
    cd web && npm run db:reset -- --at 2026-11-30T11:30:00+05:30
    ```

    For the live site, run the same command with Neon's `DATABASE_URL` set.
2. **The app's clock is pinned to the same time** with `DEMO_NOW=2026-11-30T11:30:00+05:30`, in `web/.env.local` locally and in the Vercel project's environment variables for the live site. Without it, "today" and "yesterday" move with the real date and the numbers change.

The demo data uses fixed random seeds, and so does the cash simulation, so every machine shows the same figures to the rupee. After a live demo that saves an entry (section 8), reset again.

### The numbers at that moment

| Where | What it shows |
|---|---|
| Home | Yesterday's profit **₹1,078** on sales of **₹9,801**. Cash **₹14,782** (drawer ₹13,249, bank ₹1,533). Udhaar **₹17,874** from 13 customers. 10 low-stock items. |
| Briefing | Survival score **93/100**. 1) Order Fortune mustard and refined oil +12 more for Wed 2 Dec, **₹28,900**. 2) Pay Agarwal Wholesale **₹10,432** by Thu 3 Dec. 3) Collect **₹11,100** from Mohan Singh, Deepak Yadav, Rajesh Tiwari +1. |
| Profit (today so far) | **₹1,382** sold in 9 bills, real profit **₹165** (11.9% margin). Drawer and bank down **₹14,617**: ₹16,709 paid to suppliers this morning. |
| Forecast | 30 days: likely **₹40,214** in 30 days (range ₹34,286–₹46,828). Survival score 93/100, 1% cash-out risk. Rent ₹11,000 and salary ₹7,500 due 1 Dec. |
| "Das hazaar mein kya kharidun?" | Basket **₹9,680** (eggs, cheeni, toor dal, Tata salt, mustard oil, Tata tea), expected profit **₹1,156**, ₹9,500 on supplier credit, ₹180 paid now. Safe budget ₹11,000. |
| "Sharma kal aath hazaar…, Mohan … late" | Cash-out risk **0% → 84%**. Plan: collect **₹6,200** from Deepak Yadav, Rajesh Tiwari, Anita Srivastava (not Mohan); pay Sharma **₹2,000 now and ₹6,000 on Fri 11 Dec**; risk back to **0%**. ₹9,100 cash protected. |
| "Sarita Devi ko do Maggi udhaar" | Preview: 2 Maggi, ₹30, on Sarita Devi's credit. After "haan ji": saved, her udhaar is now **₹766** (was ₹736). |
| Forecast backtest | 56% vs 81% error ("same as last week") on 701 held-out product-days, 16–29 Nov: 31% closer. |

---

## Before you record or demo live

1. **Reset and pin the clock** as above.
2. **Warm up the server.** Open Home, Profit, Forecast, What to buy and What if once each, so no page compiles on camera. If a page keeps reloading itself, stop the server, delete `web/.next` and start it again.
3. **Set up the screen:** phone-sized window (about 390 × 844) for most of it, a laptop-sized one (1440 × 900) for Forecast, What to buy and What if. English UI, sound on, Sarvam key set so replies are spoken, extensions like Grammarly off.
4. **Mic rules (from the app):** tap the mic and speak; **tap it again as soon as you finish**. While a reply is being read out, tapping the mic cuts it off and starts a new question.
5. **Rehearse once,** then reset (rehearsal saves the Maggi entry).

---

## Script

*Owner* lines are spoken into the app's mic in Hinglish, as the shop owner. Everything else is narration.

### 1. Hook (0:00–0:11) · phone

**Screen:** Home; point at "Yesterday's profit".

**Say:** "Gupta Store, a kirana shop in Lucknow, sold almost ten thousand rupees yesterday, but really earned only one thousand and seventy-eight. Most owners never see that second number."

### 2. The selling point (0:11–0:19) · phone

**Screen:** scroll slowly past "What to do today".

**Say:** "Other apps record what happened. Dukaan CFO tells the owner what to do next, from his own shop's data. He just asks."

### 3. Morning briefing by voice (0:19–0:42) · phone

**Do:** tap the mic. *Owner:* **"Aaj kya karna chahiye?"** Tap the mic again.

**Fill (while it says "Understanding…"):** "The AI only works out what he is asking. Tested code does all the maths."

**Then:** let the reply play (score 93/100, order the oils, pay Agarwal ₹10,432 by Thursday…).

**Say:** "Three actions, each with a rupee amount, a name and a date."

### 4. Real profit (0:42–0:54) · phone

**Screen:** tap **"Profit & cash →"** on Home's "Due in the next 7 days" card.

**Say:** "Today so far, thirteen hundred rupees sold, and the real profit is just one hundred and sixty-five. The drawer is down fourteen thousand, because suppliers were paid this morning. Profit is not cash."

### 5. 30-day cash forecast (0:54–1:07) · laptop

**Screen:** Forecast: the cash chart, then "Payments falling due".

**Say:** "On a laptop: cash every night for the next thirty days, from each product's demand, each customer's repayment habit and every bill due. Three hundred simulated months give a survival score of ninety-three."

### 6. What to buy with ₹10,000 (1:07–1:35) · phone, then laptop

**Do:** tap the mic. *Owner:* **"Das hazaar mein kya kharidun?"** Tap again.

**Fill:** "Now a buying decision, with a fixed budget."

**Then:** let the reply list the items. Open **What to buy** with ₹10,000 on the laptop.

**Say:** "An exact optimizer picked this, not the AI. The most profit for the money, almost all on supplier credit, keeping cash for the bills ahead. It even says what it left out, and why."

### 7. A surprise, and the recovery plan (1:35–2:13) · phone, then laptop. The key moment.

**Do:** tap the mic. *Owner:* **"Sharma kal aath hazaar maang raha hai, aur Mohan ka payment late hoga."** Tap again.

**Fill:** "A surprise. The supplier wants eight thousand tomorrow, and a customer will pay late."

**Then:** let the reply play (0% → 84%, collect ₹6,200 from Deepak, Rajesh, Anita; pay Sharma ₹2,000 now…). Tap **"पूरा सिमुलेशन →"** (full simulation) on the reply card, or open it on the laptop.

**Say:** "Without a plan, an eighty-four percent chance of running out of cash. With this plan, back to zero: call three customers, pay Sharma two thousand now and the rest on the eleventh. Mohan isn't called, because he'll pay late."

### 8. Recording by voice, safely (2:13–2:40) · phone

**Do:** tap the mic. *Owner:* **"Sarita Devi ko do Maggi udhaar."** Tap again.

**Fill:** "Entering a sale is just as easy."

**Then:** the preview card: 2 Maggi, ₹30, on credit for Sarita Devi. Tap the mic. *Owner:* **"Haan ji, save kar dijiye."** Tap again. The reply: saved, Sarita Devi's udhaar is now ₹766.

**Say:** "Nothing is saved until the owner says haan, and the books update straight away."

### 9. Close (2:40–2:46)

**Screen:** end card or Home.

**Say:** "Dukaan CFO. Every shop deserves a CFO."

That leaves about 14 seconds of slack for slow replies in a live demo.

---

## If you are running long

Cut in this order:
1. Section 4: point at the profit card on Home during the hook instead.
2. The laptop view in section 6 (the spoken reply already names the basket).
3. The last sentence of 6.

Don't cut the spoken replies in 3 and 7.

## If something goes wrong

- **The mic doesn't hear you:** type the same sentence in the box under the mic ("Or type here") and press Send. Keep narrating while you type.
- **A reply is wrong or slow:** tap the mic to cut it off and ask again.
- **The numbers differ from this script:** the clock is not pinned or the data was not reset to the same time. Say what the screen shows; the story stays the same.
- **After the demo:** reset again (`npm run db:reset -- --at 2026-11-30T11:30:00+05:30`), because section 8 saved a real entry.

## Filler lines for any pause

- "Everything here comes from this shop's own bills, stock and udhaar."
- "Profit, cash and forecasts are plain tested code, not the AI's guess."
- "Owners don't fill forms. They just say it, the way they'd say it at the counter."
- "No audio is stored, and it never asks for passwords or bank details."

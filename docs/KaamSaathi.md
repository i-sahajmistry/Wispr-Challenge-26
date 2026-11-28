# KaamSaathi — Product Requirements Document (PRD)

**Product:** KaamSaathi  
**Product Category:** Voice-first AI business assistant  
**Platform:** Responsive web application  
**Target Market:** Indian small businesses, kirana stores, and local retailers  
**Document Purpose:** Product and development specification for the hackathon prototype

---

# 1. Product Overview

## 1.1 What is KaamSaathi?

KaamSaathi is a voice-first AI-powered business management assistant designed for small business owners in India.

It helps shopkeepers manage everyday business operations such as sales, inventory, customer credit (udhar), expenses, suppliers, and business analytics through natural voice conversations.

Instead of navigating multiple screens or manually maintaining registers, shopkeepers can simply speak to KaamSaathi in their preferred language and ask it to perform tasks or retrieve business information.

**Example interactions:**

- "Aaj Ramesh ne 500 rupaye ka samaan udhaar liya."
- "10 kilo cheeni ka stock add kar do."
- "Aaj kitni sale hui?"
- "Sharma Traders ko kal payment karni hai, reminder laga do."
- "Kaunse products ka stock khatam hone wala hai?"

The system interprets these requests, performs the relevant operations, updates business records, and responds through voice and text.

## 1.2 Problem Statement

Small business owners frequently manage their businesses using:

- Physical notebooks and registers.
- Manual inventory tracking.
- Informal customer credit records.
- Memory-based payment reminders.
- Manual sales and expense calculations.
- WhatsApp conversations with customers and suppliers.

These processes are time-consuming, difficult to maintain, and prone to human error.

Most existing business management applications also require users to navigate complex interfaces and manually enter information.

KaamSaathi aims to make business management as simple as having a conversation.

## 1.3 Target Users

**Primary users:**

- Kirana store owners.
- Small grocery shops.
- Local retailers.
- General stores.
- Street vendors.
- Small wholesalers.

**Secondary users:**

- Shop employees.
- Store managers.
- Small business operators managing multiple shops.

## 1.4 Core Product Principles

1. **Voice-first:** Voice should be the primary interaction method.
2. **Simple interface:** Users should not need technical knowledge to operate the application.
3. **Indian language support:** Support Hindi, Gujarati, Hinglish, and English.
4. **Reliable record keeping:** Every financial or inventory operation must be recorded accurately.
5. **Human confirmation:** Important transactions should be confirmed before being saved.
6. **Accessible everywhere:** The application should work on mobile phones, tablets, and desktops.

---

# 2. Product Scope and Feature Prioritization

The product will be developed incrementally. The hackathon prototype should demonstrate a working end-to-end business workflow rather than attempting to implement every possible feature.

| Priority | Module | Purpose |
|---|---|---|
| P0 | AI Voice Assistant | Understand and execute natural language commands |
| P0 | Sales & Billing | Record sales and generate bills |
| P0 | Inventory Management | Track products and stock |
| P0 | Customer & Udhar Management | Maintain customer credit records |
| P1 | Business Dashboard & Analytics | Show business performance |
| P1 | Expense Management | Record and categorize expenses |
| P1 | Supplier Management | Manage suppliers and purchases |
| P1 | Reminders & Notifications | Manage pending tasks and payments |
| P2 | AI Business Recommendations | Provide actionable business insights |
| P2 | WhatsApp Integration | Share bills and payment reminders |
| P2 | Product & Price Assistant | Retrieve product information and calculate prices |
| P3 | Multi-store Management | Manage multiple business locations |

**Priority definitions:**

- P0: Essential for the hackathon prototype.
- P1: Important supporting functionality.
- P2: Differentiating functionality.
- P3: Future expansion.

---

# 3. Detailed Functional Requirements

## 3.1 AI Voice Assistant

<Feature priority="P0" />

The AI Voice Assistant is the central component of KaamSaathi. Users should be able to interact with the application through a conversational interface.

### 3.1.1 Voice Input

The application should provide a microphone button accessible from the main dashboard and other relevant pages.

Functional requirements:

- Record audio when the user activates the microphone.
- Display a visual indicator while recording.
- Allow the user to stop recording.
- Convert recorded audio into text using Speech-to-Text (STT).
- Display the recognized transcription.
- Allow users to edit the transcription before submitting it.
- Handle background noise and imperfect pronunciation as gracefully as possible.
- Support Hindi, Gujarati, Hinglish, and English.

### 3.1.2 Natural Language Understanding

The application should identify the user's intent and extract the relevant information from the spoken command.

Example:

**Input:**

"Ramesh ne aaj 500 rupaye ka samaan udhaar liya."

**Expected interpretation:**

- Intent: Record credit sale.
- Customer: Ramesh.
- Amount: ₹500.
- Payment type: Credit.
- Date: Current date.
- Action: Update customer ledger.

The system should support the following intents:

| Intent | Example |
|---|---|
| Record Sale | "Aaj 2000 ki sale hui." |
| Add Inventory | "10 kilo chawal stock mein add karo." |
| Update Inventory | "Cheeni ka stock 5 kilo kam kar do." |
| Record Credit | "Ramesh ne 500 ka udhaar liya." |
| Record Payment | "Ramesh ne 300 rupaye wapas diye." |
| Record Expense | "Aaj 200 rupaye delivery mein kharch hue." |
| Check Stock | "Kitna doodh bacha hai?" |
| Check Sales | "Aaj kitni sale hui?" |
| Check Credit | "Ramesh ka kitna udhaar baaki hai?" |
| Create Reminder | "Kal subah supplier ko payment yaad dilana." |
| Check Profit | "Is mahine kitna profit hua?" |
| Find Product | "Maggi ka selling price kya hai?" |

### 3.1.3 Function Calling and Action Execution

The AI should map recognized intents to predefined application functions.

Examples:

- `record_sale()`
- `add_inventory()`
- `update_inventory()`
- `record_credit()`
- `record_payment()`
- `record_expense()`
- `get_sales_summary()`
- `get_customer_balance()`
- `create_reminder()`
- `get_inventory_status()`

The AI should not directly modify database records. It should call validated backend functions that perform the operations.

### 3.1.4 Confirmation Workflow

For important transactions, the application must show a confirmation before saving.

Example:

User: "Ramesh ne 500 rupaye ka samaan udhaar liya."

Assistant:

"I understood that Ramesh purchased goods worth ₹500 on credit. Should I record this?"

Actions:
- Confirm
- Edit
- Cancel

After confirmation, the transaction should be saved and the customer balance updated.

For read-only queries, such as checking today's sales, confirmation is not necessary.

### 3.1.5 Voice Response

The application should convert AI responses into speech using Text-to-Speech (TTS).

Example:

User: "Aaj kitni sale hui?"

Assistant:

"Aaj aapki total sale ₹4,500 hui hai."

Requirements:

- Display the response as text.
- Play the response as audio.
- Provide a mute/unmute option.
- Allow users to continue the conversation.
- Maintain recent conversation history.

### 3.1.6 Conversation Context

The assistant should understand follow-up questions.

Example:

User: "Ramesh ka kitna udhaar hai?"

Assistant: "Ramesh ka total udhaar ₹1,200 hai."

User: "Usne 500 de diye."

Assistant: "Should I record a payment of ₹500 from Ramesh?"

The system should use conversation context to resolve references such as "him", "that product", and "same supplier".

---

## 3.2 Sales & Billing Management

<Feature priority="P0" />

This module allows shopkeepers to record sales, generate bills, and track payment methods.

### Functional Requirements

1. Record sales manually or through voice.
2. Add multiple products to one transaction.
3. Specify product quantity and selling price.
4. Automatically calculate subtotal and total.
5. Support discounts.
6. Support cash, UPI, and credit payments.
7. Support partial payments.
8. Maintain transaction history.
9. Generate a digital receipt.
10. Support sales returns and refunds.

### Example Voice Workflow

User:

"Ramesh ko 2 kilo aata aur 1 kilo cheeni bechi."

Expected workflow:

1. Identify Ramesh.
2. Identify aata and cheeni from the product catalog.
3. Retrieve their selling prices.
4. Calculate the bill.
5. Ask for payment method if not provided.
6. Show the bill summary.
7. Ask for confirmation.
8. Save the sale.
9. Deduct the sold quantities from inventory.
10. Update the customer's credit balance if applicable.

### Sales Record Fields

- Transaction ID.
- Date and time.
- Customer ID (optional).
- Products.
- Product quantities.
- Unit prices.
- Discounts.
- Total amount.
- Payment method.
- Paid amount.
- Outstanding amount.
- Transaction status.

### Sales Dashboard

Display:

- Today's sales.
- Number of transactions.
- Cash sales.
- UPI sales.
- Credit sales.
- Recent transactions.
- Best-selling products.

---

## 3.3 Inventory Management

<Feature priority="P0" />

This module allows shopkeepers to maintain product records and monitor stock levels.

### Functional Requirements

1. Add new products.
2. Edit existing product information.
3. Delete or deactivate products.
4. Update stock quantities.
5. Automatically deduct inventory after a confirmed sale.
6. Support stock additions after purchases.
7. Set minimum stock thresholds.
8. Display low-stock products.
9. Maintain purchase and selling prices.
10. Support different units of measurement.
11. Categorize products.
12. Maintain inventory transaction history.

### Product Information

Each product should contain:

- Product ID.
- Product name.
- Category.
- Quantity available.
- Unit of measurement (kg, gram, litre, packet, piece, etc.).
- Purchase price.
- Selling price.
- Minimum stock threshold.
- Supplier (optional).
- Expiry date (optional).
- Created date.
- Last updated date.

### Inventory Alerts

The application should identify products with stock below their minimum threshold.

Example:

"Your sugar stock is low. Only 3 kg is remaining."

### Inventory Voice Commands

- "Add 20 packets of Maggi."
- "How much rice is remaining?"
- "Reduce 2 litres of milk."
- "Show me products with low stock."
- "What is the total value of my inventory?"

---

## 3.4 Customer & Udhar Management

<Feature priority="P0" />

This module maintains customer information, credit transactions, and repayment history.

### Functional Requirements

1. Add and edit customer profiles.
2. Store customer names and phone numbers.
3. Record credit sales.
4. Record customer repayments.
5. Maintain individual customer ledgers.
6. Calculate outstanding balances.
7. Display payment history.
8. Display purchase history.
9. Identify customers with pending payments.
10. Create payment reminders.
11. Generate customer-wise reports.

### Customer Profile Fields

- Customer ID.
- Name.
- Phone number.
- Total credit.
- Total payments.
- Outstanding balance.
- Transaction history.
- Notes.

### Customer Ledger

Each customer should have a chronological transaction history.

Example:

| Date | Description | Debit | Credit | Balance |
|---|---|---:|---:|---:|
| 25 Nov | Grocery purchase | ₹500 | — | ₹500 |
| 26 Nov | Grocery purchase | ₹300 | — | ₹800 |
| 27 Nov | Payment received | — | ₹500 | ₹300 |

The ledger must correctly calculate the outstanding balance.

### Voice Commands

- "Add Ramesh as a new customer."
- "Ramesh bought goods worth 500 on credit."
- "Ramesh paid 300 rupees."
- "Show customers who have pending payments."
- "How much money do I need to collect?"

### Important Business Rule

Credit sales must increase the customer's outstanding balance. Repayments must decrease it. Neither operation should incorrectly increase cash or UPI sales.

---

## 3.5 Business Dashboard & Analytics

<Feature priority="P1" />

The dashboard provides a quick overview of the shop's current business performance.

### Dashboard Metrics

- Today's revenue.
- Total transactions.
- Total expenses.
- Estimated gross profit.
- Total outstanding customer credit.
- Inventory valuation.
- Low-stock product count.
- Recent sales.
- Pending reminders.

### Analytics

Support the following views:

- Daily sales.
- Weekly sales.
- Monthly sales.
- Sales trends.
- Expense trends.
- Product-wise sales.
- Best-selling products.
- Slow-moving products.
- Customer-wise credit.
- Inventory valuation.

### Conversational Analytics

Users should be able to request insights using natural language.

Examples:

- "How much did I earn this week?"
- "Compare this month with last month."
- "Which product generated the highest revenue?"
- "How much money is pending from customers?"

### Profit Calculation

For the prototype, clearly distinguish between revenue and profit.

A basic calculation can be:

**Gross Profit = Sales Revenue − Cost of Goods Sold**

Estimated net profit can be calculated as:

**Estimated Net Profit = Gross Profit − Recorded Operating Expenses**

Credit sales should be included in sales revenue, but cash received and outstanding credit should be displayed separately.

The application should not label revenue as profit.

---

## 3.6 Expense Management

<Feature priority="P1" />

This module allows users to record and categorize daily business expenses.

### Functional Requirements

1. Add expenses manually or through voice.
2. Categorize expenses.
3. Store expense date and amount.
4. Add an optional description.
5. Display expense history.
6. Calculate daily, weekly, and monthly expenses.
7. Show expense category breakdowns.

### Suggested Categories

- Electricity.
- Rent.
- Transportation.
- Delivery.
- Employee salary.
- Packaging.
- Maintenance.
- Other.

### Example Commands

- "Record 200 rupees for delivery."
- "I paid 5,000 rupees for electricity."
- "Show this month's expenses."

---

## 3.7 Supplier Management & Purchases

<Feature priority="P1" />

This module helps shopkeepers maintain supplier information and record stock purchases.

### Functional Requirements

1. Add and edit supplier profiles.
2. Store supplier contact details.
3. Record purchases from suppliers.
4. Track purchase quantities and prices.
5. Track supplier payments.
6. Maintain pending supplier balances.
7. Generate purchase records.
8. Identify products that need replenishment.
9. Maintain supplier transaction history.

### Supplier Profile Fields

- Supplier ID.
- Supplier name.
- Contact number.
- Address (optional).
- Products supplied.
- Total purchases.
- Total payments.
- Outstanding balance.

### Voice Commands

- "Add Sharma Traders as a supplier."
- "I purchased 20 kg of rice for ₹1,000."
- "How much do I owe Sharma Traders?"
- "Show my recent purchases."

---

## 3.8 Reminders & Notifications

<Feature priority="P1" />

This module helps shopkeepers remember important business activities.

### Functional Requirements

- Create reminders through voice.
- Create reminders manually.
- Set reminder date and time.
- View upcoming reminders.
- Mark reminders as completed.
- Delete or edit reminders.
- Support recurring reminders where practical.

### Reminder Categories

- Customer payment.
- Supplier payment.
- Stock replenishment.
- Product expiry.
- General business task.

### Example Commands

- "Remind me tomorrow to pay Sharma Traders."
- "Remind me to collect Ramesh's payment on Friday."
- "Remind me every Monday to check stock."

The prototype should display reminders inside the application. Browser notifications can be added if supported and permitted.

---

## 3.9 AI Business Recommendations

<Feature priority="P2" />

This module provides useful recommendations based on recorded business data.

Potential features:

- Identify products frequently running out of stock.
- Suggest reorder quantities.
- Identify slow-moving products.
- Identify products with higher profit margins.
- Highlight overdue customer payments.
- Compare supplier purchase prices.
- Identify unusual changes in sales or expenses.

Example:

"Your rice stock is running low. Based on recent sales, consider ordering 20 kg."

Recommendations must be based on actual recorded data. The application should clearly label predictions and estimates rather than presenting them as certain facts.

---

## 3.10 WhatsApp Integration

<Feature priority="P2" />

WhatsApp can be used to communicate with customers and suppliers.

Potential features:

- Share digital bills.
- Send payment reminders.
- Share supplier purchase orders.
- Send daily business summaries.
- Share customer account statements.

For the hackathon prototype, a practical first version can generate a WhatsApp-ready message and open the relevant WhatsApp conversation. Automated messaging through official WhatsApp Business APIs can be considered later.

---

## 3.11 Product & Price Assistant

<Feature priority="P2" />

The assistant should answer questions about product availability and pricing.

Example commands:

- "What is the selling price of Amul milk?"
- "How much profit do I make on one packet of Maggi?"
- "Which products are available?"
- "Give me the price of all products in the snacks category."

The assistant should retrieve information from the store's product database rather than inventing prices.

---

# 4. Website Structure & Pages

The website should have a clean, simple, responsive interface.

## 4.1 Main Navigation

The following pages should be accessible through a sidebar on desktop and a compact navigation system on mobile.

1. Dashboard
2. AI Assistant
3. Sales
4. Inventory
5. Customers & Udhar
6. Suppliers
7. Expenses
8. Reports & Analytics
9. Reminders
10. Settings

A persistent microphone action should be available throughout the application.

## 4.2 Dashboard Page

The dashboard should provide a quick overview of the business.

### Components

**Header**
- Store name.
- Current date.
- Notification icon.
- User profile.

**Business Metrics**
- Today's sales.
- Today's expenses.
- Estimated gross profit.
- Outstanding udhar.

**Quick Actions**
- Record Sale.
- Add Product.
- Add Expense.
- Add Customer.
- Record Payment.

**Additional Sections**
- Sales trend chart.
- Recent transactions.
- Low-stock products.
- Pending reminders.

The dashboard should prioritize important information rather than displaying too many charts.

## 4.3 AI Assistant Page

This is the primary interaction page.

### Interface Components

- Conversation history.
- User and assistant message bubbles.
- Large microphone button.
- Recording indicator.
- Transcription preview.
- Text input as an alternative to voice.
- Audio playback controls.
- Transaction confirmation cards.
- Suggested example commands.

### Suggested UI States

1. Idle: "How can I help you today?"
2. Listening: "Listening..."
3. Processing: "Understanding your request..."
4. Confirmation: Display the proposed operation.
5. Success: Display the completed operation.
6. Error: Explain what went wrong and how to correct it.

## 4.4 Sales Page

Components:

- Sales summary.
- New sale button.
- Product selector.
- Quantity and price fields.
- Discount field.
- Payment method selector.
- Total calculation.
- Transaction history.
- Transaction detail view.

## 4.5 Inventory Page

Components:

- Total products.
- Total inventory value.
- Low-stock count.
- Product search.
- Category filter.
- Product table.
- Add product button.
- Edit product action.
- Stock adjustment action.

## 4.6 Customers & Udhar Page

Components:

- Total customers.
- Total outstanding credit.
- Customer search.
- Customer list.
- Outstanding balance.
- Customer profile.
- Ledger and payment history.
- Add customer action.
- Record payment action.

## 4.7 Suppliers Page

Components:

- Supplier list.
- Supplier search.
- Add supplier action.
- Supplier details.
- Purchase history.
- Pending payments.

## 4.8 Expenses Page

Components:

- Total expenses.
- Expense category breakdown.
- Expense history.
- Add expense action.
- Date and category filters.

## 4.9 Reports & Analytics Page

Components:

- Date range selector.
- Revenue chart.
- Expense chart.
- Gross profit summary.
- Product performance.
- Customer credit summary.
- Inventory valuation.

## 4.10 Reminders Page

Components:

- Upcoming reminders.
- Overdue reminders.
- Completed reminders.
- Create reminder action.
- Reminder category filters.

## 4.11 Settings Page

Components:

- Store information.
- User information.
- Preferred language.
- Voice preferences.
- Product categories.
- Units of measurement.
- Notification preferences.

---

# 5. Core User Workflows

These workflows are particularly important because they demonstrate the value of a voice-first product.

## Workflow 1: Recording a Credit Sale

**User command:**

"Ramesh ne 500 rupaye ka samaan udhaar liya."

**Expected steps:**

1. Capture the user's voice.
2. Convert speech to text.
3. Identify the credit-sale intent.
4. Extract customer name and amount.
5. Find Ramesh in the customer database.
6. If multiple matching customers exist, ask the user to choose.
7. Generate a transaction preview.
8. Ask for confirmation.
9. Save the transaction.
10. Update Ramesh's outstanding balance.
11. Display a success message and speak the response.

## Workflow 2: Recording a Product Sale

**User command:**

"Ramesh ko 2 kilo chawal becha, cash payment."

**Expected steps:**

1. Identify the customer.
2. Identify the product.
3. Retrieve the current selling price.
4. Calculate the total.
5. Check available inventory.
6. Display the transaction summary.
7. Ask for confirmation.
8. Save the sale.
9. Deduct the quantity from inventory.
10. Update the sales dashboard.

## Workflow 3: Adding Inventory

**User command:**

"10 kilo sugar stock mein add karo."

**Expected steps:**

1. Identify the inventory-update intent.
2. Identify the product and quantity.
3. Check whether the product exists.
4. If it does not exist, request the missing product details or offer to create it.
5. Display the stock adjustment.
6. Confirm with the user.
7. Update inventory.
8. Display the new available quantity.

## Workflow 4: Recording a Customer Repayment

**User command:**

"Ramesh ne 300 rupaye de diye."

**Expected steps:**

1. Identify repayment intent.
2. Identify Ramesh.
3. Retrieve outstanding balance.
4. Validate that the payment does not exceed the balance unless the user explicitly confirms an advance payment.
5. Ask for confirmation.
6. Save repayment.
7. Update customer ledger.
8. Display the remaining balance.

## Workflow 5: Checking Business Performance

**User command:**

"Aaj ka business summary batao."

**Expected response:**

The assistant should retrieve:

- Total sales.
- Number of transactions.
- Cash collected.
- UPI collected.
- Credit sales.
- Expenses.
- Estimated gross profit.
- Pending customer credit.

It should present the summary visually and read a concise version aloud.

---

# 6. AI System Requirements

## 6.1 High-Level AI Architecture

The application should follow a structured voice-to-action pipeline.

**Step 1 — Voice Input**

The user speaks through the browser microphone.

**Step 2 — Speech-to-Text**

Convert the audio into text while preserving the user's language.

**Step 3 — Intent Detection**

The LLM identifies the task the user wants to perform.

**Step 4 — Entity Extraction**

Extract relevant information, such as:

- Customer name.
- Product name.
- Quantity.
- Amount.
- Date.
- Payment method.
- Supplier name.

**Step 5 — Function Calling**

Map the interpreted command to an allowed backend function.

**Step 6 — Validation**

Validate the operation against the database and business rules.

**Step 7 — Confirmation**

Request user approval for operations that modify business records.

**Step 8 — Database Update**

Execute the operation through the backend.

**Step 9 — Response Generation**

Generate a natural-language response.

**Step 10 — Text-to-Speech**

Convert the response into audio.

## 6.2 Example Structured AI Output

For a credit-sale command, the AI could return:

```json
{
  "intent": "record_credit_sale",
  "entities": {
    "customer_name": "Ramesh",
    "amount": 500,
    "currency": "INR",
    "payment_type": "credit"
  },
  "requires_confirmation": true
}
```

The backend must validate this output before executing any action.

## 6.3 AI Reliability Requirements

- Never invent product prices, customer balances, or stock quantities.
- Ask follow-up questions when required information is missing.
- Confirm ambiguous customer or product matches.
- Never execute an unrecognized financial operation.
- Use actual database records for business-related answers.
- Maintain conversation context without confusing different customers or transactions.
- Clearly communicate failures.
- Avoid duplicate transactions when requests are retried.

---

# 7. Data Model & Database Requirements

The following entities provide a starting point for the backend database design.

## 7.1 Store

| Field | Type |
|---|---|
| id | UUID |
| name | String |
| owner_id | UUID |
| phone | String |
| preferred_language | String |
| created_at | Timestamp |

## 7.2 User

| Field | Type |
|---|---|
| id | UUID |
| name | String |
| email | String |
| phone | String |
| password_hash / auth_provider_id | String |
| role | String |
| store_id | UUID |

## 7.3 Product

| Field | Type |
|---|---|
| id | UUID |
| store_id | UUID |
| name | String |
| category | String |
| quantity | Decimal |
| unit | String |
| purchase_price | Decimal |
| selling_price | Decimal |
| minimum_stock | Decimal |
| expiry_date | Date, nullable |
| is_active | Boolean |

## 7.4 Customer

| Field | Type |
|---|---|
| id | UUID |
| store_id | UUID |
| name | String |
| phone | String |
| created_at | Timestamp |

Customer balances should be derived from ledger transactions or maintained using a carefully reconciled balance field.

## 7.5 Sale

| Field | Type |
|---|---|
| id | UUID |
| store_id | UUID |
| customer_id | UUID, nullable |
| total_amount | Decimal |
| discount | Decimal |
| paid_amount | Decimal |
| payment_status | String |
| created_at | Timestamp |

## 7.6 Sale Item

| Field | Type |
|---|---|
| id | UUID |
| sale_id | UUID |
| product_id | UUID |
| quantity | Decimal |
| unit_price | Decimal |
| total_price | Decimal |
| cost_price_snapshot | Decimal |

## 7.7 Customer Ledger

| Field | Type |
|---|---|
| id | UUID |
| customer_id | UUID |
| transaction_type | String |
| amount | Decimal |
| reference_id | UUID, nullable |
| description | String |
| created_at | Timestamp |

Transaction types should include credit sale, repayment, adjustment, and refund where applicable.

## 7.8 Expense

| Field | Type |
|---|---|
| id | UUID |
| store_id | UUID |
| category | String |
| amount | Decimal |
| description | String |
| created_at | Timestamp |

## 7.9 Supplier

| Field | Type |
|---|---|
| id | UUID |
| store_id | UUID |
| name | String |
| phone | String |
| address | String, nullable |

## 7.10 Purchase

| Field | Type |
|---|---|
| id | UUID |
| supplier_id | UUID |
| store_id | UUID |
| total_amount | Decimal |
| paid_amount | Decimal |
| created_at | Timestamp |

## 7.11 Reminder

| Field | Type |
|---|---|
| id | UUID |
| store_id | UUID |
| title | String |
| description | String |
| reminder_type | String |
| due_at | Timestamp |
| status | String |

## 7.12 Conversation

| Field | Type |
|---|---|
| id | UUID |
| user_id | UUID |
| store_id | UUID |
| role | String |
| message | Text |
| created_at | Timestamp |

---

# 8. API Requirements

The backend should expose APIs for all major business operations.

Suggested API structure:

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/auth/login` | User login |
| GET | `/api/dashboard` | Retrieve dashboard data |
| POST | `/api/assistant/message` | Process user text command |
| POST | `/api/assistant/voice` | Process audio command |
| POST | `/api/sales` | Create sale |
| GET | `/api/sales` | Retrieve sales history |
| GET | `/api/sales/{id}` | Retrieve sale details |
| GET | `/api/products` | Retrieve products |
| POST | `/api/products` | Add product |
| PATCH | `/api/products/{id}` | Update product |
| POST | `/api/inventory/adjust` | Adjust inventory |
| GET | `/api/inventory/low-stock` | Retrieve low-stock products |
| GET | `/api/customers` | Retrieve customers |
| POST | `/api/customers` | Add customer |
| GET | `/api/customers/{id}/ledger` | Retrieve customer ledger |
| POST | `/api/customers/{id}/payments` | Record customer repayment |
| GET | `/api/suppliers` | Retrieve suppliers |
| POST | `/api/suppliers` | Add supplier |
| POST | `/api/expenses` | Record expense |
| GET | `/api/analytics/summary` | Retrieve business summary |
| GET | `/api/reminders` | Retrieve reminders |
| POST | `/api/reminders` | Create reminder |

All endpoints should validate user authentication and store ownership.

The assistant should call these same backend operations through controlled function-calling interfaces instead of implementing separate business logic.

---

# 9. Suggested Technical Architecture

The following is a suggested architecture, not a mandatory technology choice.

## Frontend

- React or Next.js.
- TypeScript.
- Tailwind CSS.
- shadcn/ui or an equivalent component library.
- Recharts for analytics.
- Browser MediaRecorder API for voice capture.

## Backend

- Python FastAPI or Node.js.
- REST APIs.
- PostgreSQL.
- Supabase can be used for managed database and authentication.

## AI Services

- Speech-to-Text: Sarvam AI or another multilingual STT provider.
- LLM: A model supporting structured output and function calling.
- Text-to-Speech: Sarvam AI or another multilingual TTS provider.

The final provider should be selected after checking API access, language quality, pricing, latency, and hackathon rules.

## Deployment

- Frontend: Vercel or equivalent.
- Backend: Google Cloud Run, Render, or equivalent.
- Database: Supabase PostgreSQL or managed PostgreSQL.

## High-Level Architecture

```text
              SHOPKEEPER
                   |
          Voice / Text Input
                   |
              WEB FRONTEND
                   |
          Audio / Text Processing
                   |
             SPEECH-TO-TEXT
                   |
              LLM ENGINE
                   |
        Intent + Entity Extraction
                   |
           FUNCTION CALLING
                   |
          BACKEND VALIDATION
                   |
       BUSINESS LOGIC / SERVICES
                   |
              DATABASE
                   |
         RESPONSE GENERATION
                   |
              TEXT-TO-SPEECH
                   |
           VOICE + TEXT RESPONSE
```

---

# 10. UI/UX Design Requirements

The intended audience may not be familiar with complex software applications. The interface should therefore prioritize simplicity.

## Design Guidelines

- Use a clean and minimal design.
- Use large, readable text.
- Use clearly labelled icons.
- Make the microphone button prominent.
- Minimize the number of clicks required for common tasks.
- Avoid technical terminology.
- Use ₹ for Indian currency.
- Display dates in a familiar Indian format.
- Support responsive layouts.
- Provide clear success and error feedback.
- Make voice interaction available from every main page.

## Voice Assistant Design

The microphone should be one of the most prominent elements of the application.

The assistant interface should make it clear whether it is:

- Listening.
- Processing.
- Waiting for confirmation.
- Executing an action.
- Finished.
- Encountering an error.

Do not rely on voice alone for important actions. Always show the interpreted command and transaction details visually.

---

# 11. Security, Data Integrity & Error Handling

Because KaamSaathi handles financial and business information, reliability is essential.

## Security Requirements

- Secure authentication.
- Store-level data isolation.
- Role-based access where employee accounts are supported.
- Server-side input validation.
- Secure API credentials.
- HTTPS communication.
- Avoid exposing API keys in frontend code.

## Data Integrity Requirements

- Use database transactions for operations involving multiple records.
- A confirmed sale and its inventory deduction should succeed or fail together.
- Prevent duplicate transactions from repeated requests.
- Keep transaction history.
- Record who created or modified a transaction.
- Use decimal data types for financial values.
- Store transaction timestamps consistently.

## Error Handling

The system should handle:

- Unrecognized speech.
- Missing customer or product.
- Multiple matching customers.
- Insufficient inventory.
- Invalid quantities.
- Invalid payment amounts.
- Network failures.
- AI service failures.
- Database failures.

Example:

If the user says "Add 10 kg rice" but multiple rice products exist, the assistant should ask which product they mean rather than choosing arbitrarily.

---

# 12. Hackathon MVP — Recommended Implementation Scope

The hackathon prototype should demonstrate a small number of complete, working workflows.

## Must-Have Deliverables

### 1. Working Voice Assistant

- Microphone input.
- Speech-to-text.
- Hindi/Hinglish/English command support.
- Intent detection.
- Structured output or function calling.
- Text and voice response.
- Confirmation workflow.

### 2. Working Sales Management

- Record a sale through voice.
- Calculate the total.
- Save the transaction.
- Show the transaction in sales history.

### 3. Working Inventory Management

- Add products.
- Check stock.
- Update stock through voice.
- Automatically deduct stock after a confirmed sale.
- Display low-stock products.

### 4. Working Customer & Udhar Management

- Add customers.
- Record credit sales.
- Record repayments.
- Display customer balances.
- Display customer ledger.

### 5. Basic Dashboard

- Today's sales.
- Total expenses (if expense recording is implemented).
- Outstanding customer credit.
- Inventory status.
- Recent transactions.

## Suggested Demo Scenario

The hackathon demo should demonstrate the following sequence:

**Step 1: Add a customer**

"Add Ramesh as a customer."

**Step 2: Add inventory**

"Add 20 kg rice to inventory."

**Step 3: Record a sale**

"Ramesh bought 2 kg rice for cash."

**Step 4: Record a credit sale**

"Ramesh took 500 rupees worth of groceries on credit."

**Step 5: Record repayment**

"Ramesh paid 200 rupees."

**Step 6: Ask for business information**

"How much does Ramesh owe me?"

**Step 7: Ask for a business summary**

"Give me today's business summary."

The dashboard should reflect all these changes immediately.

This demo proves that the assistant is not just a chatbot: it actually understands commands, executes business operations, and maintains consistent records.

---

# 13. Acceptance Criteria

The following criteria can be used to determine whether the hackathon prototype is functional.

| Feature | Acceptance Criteria |
|---|---|
| Voice Input | User can record and submit a voice command |
| Transcription | Recognized text is displayed to the user |
| Intent Detection | Supported commands map to the correct business action |
| Confirmation | Financial and inventory changes require confirmation |
| Sales | Confirmed sales are saved and appear in history |
| Inventory | Confirmed sales update stock correctly |
| Customer Credit | Credit sales update customer outstanding balances |
| Repayment | Payments reduce outstanding balances correctly |
| Dashboard | Dashboard reflects saved transactions |
| Analytics | Summary values are calculated from stored records |
| Error Handling | Invalid or ambiguous commands produce clarification messages |
| Persistence | Data remains available after refreshing the website |
| Responsive Design | Main workflows work on mobile and desktop |

---

# 14. Important Product Decisions

The development team should follow these rules throughout implementation:

1. **The AI is an interface, not the source of truth.** All business information must come from the database.
2. **The backend owns business logic.** The LLM must not independently calculate or modify financial records.
3. **Transactions must be explicit.** Show a preview and request confirmation before committing important changes.
4. **Voice and text should work together.** Users must be able to correct transcriptions and use text input when necessary.
5. **Do not overcomplicate the MVP.** Complete core workflows are more valuable than many incomplete features.
6. **Use realistic sample data.** The prototype should contain believable products, customers, suppliers, and transactions.
7. **Keep the architecture extensible.** Future features should reuse the same backend services and database structure.

---

# 15. Final Product Vision

KaamSaathi should become a personal business assistant for every small shopkeeper.

A shopkeeper should be able to open the website, speak naturally, and manage daily business operations without needing to understand accounting software or navigate complicated menus.

The ultimate experience should feel like having a knowledgeable assistant who knows the shop's inventory, customers, sales, expenses, and pending tasks.

**Product tagline:**

"Your business, one conversation away."

**Core value proposition:**

"Speak naturally. Manage your business effortlessly."
/**
 * Every rupee that moved, signed, with the account it moved in: sales paid, repayments,
 * expenses, payments to suppliers, and drawer/bank entries. "cash" is the drawer, "bank" is
 * where UPI lands; mixed bills are paid in cash. Columns: at, account, amount, kind.
 * Plain SQL text, so the books (server) and the consistency checks (scripts) share it.
 */
export const FLOWS_SQL = `
  select created_at as at, case when payment_method = 'upi' then 'bank' else 'cash' end as account, paid_paise as amount, 'sales' as kind
    from sales where paid_paise > 0
  union all
  select created_at, case when method = 'upi' then 'bank' else 'cash' end, -amount_paise, 'repayments'
    from customer_ledger where type = 'repayment'
  union all
  select created_at, case when method = 'upi' then 'bank' else 'cash' end, -amount_paise,
         case when category in ('rent', 'salary', 'electricity') then 'fixed_costs' else 'expenses' end
    from expenses
  union all
  select created_at, case when method = 'upi' then 'bank' else 'cash' end, -paid_paise, 'suppliers'
    from purchases where paid_paise > 0
  union all
  select created_at, case when method = 'upi' then 'bank' else 'cash' end, -amount_paise, 'suppliers'
    from supplier_payments
  union all
  select created_at, account::text, amount_paise,
         case kind when 'deposit' then 'transfers' when 'owner_withdrawal' then 'owner' when 'opening' then 'opening' else 'other' end
    from cash_entries`;

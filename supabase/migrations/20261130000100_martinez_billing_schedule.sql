-- Inversiones Martínez Rosario SRL: initial schedule of its dedicated billing
-- account, and the open December 2026 invoice adjusted in place. Reference,
-- transfer reports and payment state are left untouched. No-op where the
-- company does not exist.

UPDATE yzy_contracts.billing_accounts a
SET due_day = 30,
    grace_days = 1,
    reminder_days_before_due = '{15,7,2}'
FROM yzy_contracts.companies c
WHERE c.id = a.company_id
  AND c.name = 'Inversiones Martínez Rosario SRL'
  AND c.archived_at IS NULL;

UPDATE yzy_contracts.billing_invoices i
SET due_on = yzy_contracts.billing_due_on(i.period, a.due_day),
    suspend_on = yzy_contracts.billing_due_on(i.period, a.due_day) + a.grace_days
FROM yzy_contracts.billing_accounts a
JOIN yzy_contracts.companies c ON c.id = a.company_id
WHERE i.account_id = a.id
  AND c.name = 'Inversiones Martínez Rosario SRL'
  AND c.archived_at IS NULL
  AND i.period = DATE '2026-12-01';

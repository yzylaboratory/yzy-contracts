-- Per-account membership schedule. Legacy accounts keep the historical schedule:
-- due on day 10 (null due_day), suspension 5 days after due (grace 5), one
-- reminder 3 days before due. Each invoice snapshots its due and suspension
-- dates when it is issued, so later schedule edits do not move issued invoices.

CREATE FUNCTION yzy_contracts.billing_reminder_days_valid(days smallint[])
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT days IS NOT NULL
    AND cardinality(days) <= 30
    AND NOT EXISTS (SELECT 1 FROM unnest(days) AS d WHERE d < 1 OR d > 30)
    AND (SELECT count(DISTINCT d) FROM unnest(days) AS d) = cardinality(days)
$$;

-- Due date of a period (first day of a month). Short months take their last day.
CREATE FUNCTION yzy_contracts.billing_due_on(period date, due_day smallint)
RETURNS date
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT LEAST(
    period + (COALESCE(due_day, 10) - 1),
    (period + interval '1 month')::date - 1
  )
$$;

ALTER TABLE yzy_contracts.billing_accounts
  ADD COLUMN due_day smallint CHECK (due_day BETWEEN 1 AND 31),
  ADD COLUMN grace_days smallint NOT NULL DEFAULT 5 CHECK (grace_days BETWEEN 1 AND 31),
  ADD COLUMN reminder_days_before_due smallint[] NOT NULL DEFAULT '{3}'
    CHECK (yzy_contracts.billing_reminder_days_valid(reminder_days_before_due)),
  ADD COLUMN billing_contact_email text
    CHECK (billing_contact_email IS NULL OR (
      length(billing_contact_email) <= 254
      AND billing_contact_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
    ));

-- Suspension snapshot: the day the workspace is suspended for this invoice.
-- Legacy invoices were suspended on period + 14 days.
ALTER TABLE yzy_contracts.billing_invoices ADD COLUMN suspend_on date;
UPDATE yzy_contracts.billing_invoices SET suspend_on = (period + interval '14 days')::date;
ALTER TABLE yzy_contracts.billing_invoices
  ALTER COLUMN suspend_on SET NOT NULL,
  ADD CONSTRAINT billing_invoices_suspend_after_due CHECK (suspend_on > due_on);

-- Same signature as before; suspension now follows each invoice's snapshot.
-- Paid invoices and invoices with a transfer in review stay excluded.
CREATE OR REPLACE FUNCTION yzy_contracts.billing_suspended_companies()
RETURNS TABLE (company_id uuid)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT DISTINCT l.company_id
  FROM yzy_contracts.billing_invoices i
  JOIN yzy_contracts.billing_invoice_lines l ON l.invoice_id = i.id
  WHERE i.paid_at IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM yzy_contracts.billing_transfer_reports r
      WHERE r.invoice_id = i.id AND r.approved IS DISTINCT FROM false
    )
    AND (CURRENT_TIMESTAMP AT TIME ZONE 'America/Santo_Domingo')::date >= i.suspend_on
$$;

REVOKE ALL ON FUNCTION yzy_contracts.billing_reminder_days_valid(smallint[]) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION yzy_contracts.billing_due_on(date, smallint) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION yzy_contracts.billing_reminder_days_valid(smallint[]) TO yzy_contracts_app;
GRANT EXECUTE ON FUNCTION yzy_contracts.billing_due_on(date, smallint) TO yzy_contracts_app;

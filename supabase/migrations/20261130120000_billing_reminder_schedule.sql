-- Billing notices follow each account's calendar (due_day, reminder_days_before_due
-- from 20261130000000): issued, one reminder per configured number of days before
-- due, due and overdue. Sent rows stay as history.
--
-- Deduplication: a reminder is unique per invoice and scheduled day, so an invoice
-- can have several. Issued, due and overdue stay unique per invoice.

ALTER TABLE yzy_contracts.billing_reminders
  ADD COLUMN dedup_key text,
  ADD COLUMN recipient_email text CHECK (length(recipient_email) BETWEEN 3 AND 320);

-- Legacy reminders were scheduled on day 7 (period + 6), which is also what the
-- default calendar (reminder 3 days before due on day 10) produces. Their keys
-- therefore match the new schedule and the daily job does not send them again.
UPDATE yzy_contracts.billing_reminders r
SET dedup_key = CASE
  WHEN r.kind = 'reminder' THEN r.invoice_id::text || ':reminder:' || to_char(i.period + 6, 'YYYY-MM-DD')
  ELSE r.invoice_id::text || ':' || r.kind
END
FROM yzy_contracts.billing_invoices i
WHERE i.id = r.invoice_id;

ALTER TABLE yzy_contracts.billing_reminders
  ALTER COLUMN dedup_key SET NOT NULL,
  DROP CONSTRAINT billing_reminders_invoice_id_kind_key,
  ADD CONSTRAINT billing_reminders_dedup_key_key UNIQUE (dedup_key);

-- Production only, once. DEV runs this same file with yzy_contracts renamed to
-- yzy_contracts_dev, so the schema check below is false there. The literal is
-- split so that rename cannot touch it.
DO $$
DECLARE
  dedicated_company uuid;
BEGIN
  IF (
    SELECT n.nspname::text
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.oid = 'yzy_contracts.billing_accounts'::regclass
  ) IS DISTINCT FROM ('yzy_' || 'contracts') THEN
    RETURN;
  END IF;

  SELECT c.id INTO dedicated_company
  FROM yzy_contracts.companies c
  WHERE c.name = 'Inversiones Martínez Rosario SRL'
    AND c.archived_at IS NULL;
  IF dedicated_company IS NULL THEN
    RAISE WARNING 'billing reminder recipient not set: Inversiones Martínez Rosario SRL not found';
    RETURN;
  END IF;

  UPDATE yzy_contracts.billing_accounts
  SET billing_contact_email = 'creditoycobrosmartinez@gmail.com'
  WHERE company_id = dedicated_company AND billing_contact_email IS NULL;

  -- An existing pending notice will use the configured account contact when
  -- claimed. Add an explicit notice only if there is no pending notice already.
  INSERT INTO yzy_contracts.billing_reminders
    (invoice_id, kind, scheduled_for, dedup_key, recipient_email)
  SELECT i.id, 'issued',
    (CURRENT_TIMESTAMP AT TIME ZONE 'America/Santo_Domingo')::date,
    CASE WHEN EXISTS (
      SELECT 1 FROM yzy_contracts.billing_reminders existing
      WHERE existing.invoice_id = i.id AND existing.kind = 'issued'
    ) THEN i.id::text || ':issued:explicit-recipient-2026-11-30'
      ELSE i.id::text || ':issued' END,
    'creditoycobrosmartinez@gmail.com'
  FROM yzy_contracts.billing_invoices i
  JOIN yzy_contracts.billing_accounts a ON a.id = i.account_id
  WHERE a.company_id = dedicated_company
    AND i.period = date '2026-12-01'
    AND i.paid_at IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM yzy_contracts.billing_reminders pending
      WHERE pending.invoice_id = i.id AND pending.kind = 'issued' AND pending.sent_at IS NULL
    )
    AND NOT EXISTS (
      SELECT 1 FROM yzy_contracts.billing_transfer_reports r
      WHERE r.invoice_id = i.id AND r.approved IS DISTINCT FROM false
    )
  ON CONFLICT (dedup_key) DO NOTHING;
END
$$;

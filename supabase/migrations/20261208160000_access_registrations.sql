-- Pre-registration lets a superadministrator allow a confirmed email before first sign-in.
CREATE TABLE yzy_contracts.access_registrations (
  email text PRIMARY KEY CHECK (email = lower(btrim(email)) AND length(email) BETWEEN 1 AND 254),
  name text CHECK (name IS NULL OR length(btrim(name)) BETWEEN 1 AND 200),
  enabled boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION yzy_contracts.access_identity_lock(normalized_email text)
RETURNS void LANGUAGE sql
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT pg_advisory_xact_lock(hashtext('yzy_contracts'), hashtext(normalized_email))
$$;

-- First sign-in and admin pre-registration share this lock and enrollment path.
CREATE FUNCTION yzy_contracts.enrol_access_identity(actor uuid, signed_email text)
RETURNS boolean LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  enabled boolean;
BEGIN
  UPDATE yzy_contracts.access_identities AS identity
  SET requested_at = COALESCE(identity.requested_at, now())
  WHERE identity.user_id = actor AND identity.email = signed_email
  RETURNING identity.enabled_at IS NOT NULL AND NOT identity.suspended INTO enabled;
  IF FOUND THEN
    RETURN enabled;
  END IF;

  PERFORM yzy_contracts.access_identity_lock(signed_email);

  WITH registration AS (
    DELETE FROM yzy_contracts.access_registrations AS pending
    WHERE pending.email = signed_email AND yzy_contracts.confirmed_identity_id(signed_email) = actor
    RETURNING pending.name, pending.enabled, pending.created_at
  )
  INSERT INTO yzy_contracts.access_identities AS identity
      (user_id, email, name, requested_at, enabled_at, created_at)
  SELECT actor, signed_email, registration.name, now(),
         CASE WHEN registration.enabled THEN now() END,
         COALESCE(registration.created_at, now())
  FROM (VALUES (1)) AS candidate(one) LEFT JOIN registration ON true
  ON CONFLICT (user_id) DO UPDATE SET
    email = EXCLUDED.email,
    requested_at = COALESCE(identity.requested_at, EXCLUDED.requested_at)
  RETURNING identity.enabled_at IS NOT NULL AND NOT identity.suspended INTO enabled;
  RETURN enabled;
END;
$$;

REVOKE ALL ON FUNCTION yzy_contracts.access_identity_lock(text),
  yzy_contracts.enrol_access_identity(uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION yzy_contracts.access_identity_lock(text),
  yzy_contracts.enrol_access_identity(uuid, text)
  TO yzy_contracts_app;

REVOKE ALL ON yzy_contracts.access_registrations
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON yzy_contracts.access_registrations TO yzy_contracts_app;

ALTER TABLE yzy_contracts.access_registrations ENABLE ROW LEVEL SECURITY;
CREATE POLICY app_access ON yzy_contracts.access_registrations
  FOR ALL TO yzy_contracts_app USING (true) WITH CHECK (true);

-- The three company profiles use the same second witness. Cresalva holds the
-- verified value. Match the checked row versions to preserve later edits.
WITH verified_witness AS (
  SELECT btrim(variable_values->>'empresa_testigo_usuario_cedula') AS identity
  FROM yzy_contracts.companies
  WHERE id = 'd19c3cd2-098d-427b-9615-11c21fff218f'
    AND updated_at = '2026-11-17 17:20:10.886759+00'::timestamptz
    AND archived_at IS NULL
    AND variable_values->>'empresa_testigo_usuario' ILIKE 'CINDY%DOM%CALZADO'
    AND btrim(variable_values->>'empresa_testigo_usuario_cedula') ~ '^[0-9]{3}-[0-9]{7}-[0-9]$'
  FOR SHARE
), affected(id, checked_at) AS (
  VALUES
    ('76e4d976-24cb-4b39-8888-0851b7266ade'::uuid, '2026-11-18 01:40:20.799545+00'::timestamptz),
    ('48a86928-4352-4060-901d-387c393d1b94'::uuid, '2026-11-16 23:35:49.795796+00'::timestamptz)
)
UPDATE yzy_contracts.companies AS company
SET variable_values = jsonb_set(
      company.variable_values,
      '{empresa_testigo_usuario_cedula}',
      to_jsonb(verified_witness.identity)
    ),
    updated_at = now()
FROM verified_witness, affected
WHERE company.id = affected.id
  AND company.updated_at = affected.checked_at
  AND company.archived_at IS NULL
  AND company.variable_values->>'empresa_testigo_usuario' ILIKE 'CINDY%DOM%CALZADO'
  AND company.variable_values->>'empresa_testigo_usuario_cedula' IS DISTINCT FROM verified_witness.identity;

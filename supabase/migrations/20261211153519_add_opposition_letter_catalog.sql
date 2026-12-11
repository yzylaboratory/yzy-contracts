-- Add the reviewed Word to the shared catalog. The corresponding DOCX is
-- staged in the environment's private object storage before publication.
DO $catalog$
DECLARE
  template_owner uuid;
  upload_id CONSTANT uuid := '65eba972-b89d-4913-9f49-83720f1e3a62';
  contract_id CONSTANT uuid := '8afd8d62-3040-40ac-ac4d-ccb4da09fc25';
  title CONSTANT text := 'Carta de oposición a la DGII';
  filename CONSTANT text := 'carta-oposicion-dgii.docx';
  word_mime CONSTANT text := 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  word_size CONSTANT integer := 13439;
  word_etag CONSTANT text := '"593746537f7eb80e7998dc3e21052d04"';
  storage_key text;
  markers jsonb;
BEGIN
  SELECT owner_id INTO template_owner
  FROM yzy_contracts.contracts
  WHERE catalog_key = 'levantamiento_oposicion' AND deleted_at IS NULL;

  IF template_owner IS NULL THEN
    RETURN;
  END IF;

  storage_key := format('users/%s/uploads/%s.docx', template_owner, upload_id);
  SELECT jsonb_agg(jsonb_build_object('key', marker, 'occurrences', 1) ORDER BY position)
  INTO markers
  FROM unnest(ARRAY[
    'fecha_firma', 'empresa_oposicion_autorizado_nombre',
    'empresa_oposicion_autorizado_nacionalidad', 'empresa_oposicion_autorizado_ocupacion',
    'empresa_oposicion_autorizado_cedula', 'vehiculo_garantia', 'cliente_tratamiento',
    'cliente_nombre', 'cliente_nacionalidad', 'cliente_ocupacion', 'cliente_cedula',
    'empresa_representante_nombre_firma', 'empresa_representante_cargo'
  ]) WITH ORDINALITY AS fields(marker, position);

  INSERT INTO yzy_contracts.file_uploads
    (id, owner_id, object_key, original_file_name, mime_type, declared_size_bytes, register_before, consumed_at)
  VALUES (upload_id, template_owner, storage_key, filename, word_mime, word_size, now(), now());

  INSERT INTO yzy_contracts.contracts
    (id, owner_id, upload_id, catalog_key, name, original_file_name, mime_type, size_bytes, object_key, object_etag, status)
  VALUES (contract_id, template_owner, upload_id, 'carta_oposicion', title, filename, word_mime, word_size, storage_key, word_etag, 'converted');

  INSERT INTO yzy_contracts.templates
    (id, contract_id, owner_id, name, content_markdown, native_variables)
  VALUES ('d4fe546f-d08f-4fa6-acc8-495e19d21294', contract_id, template_owner, title, '', markers);
END;
$catalog$;

-- The reviewed letter names the same authorized person already recorded in
-- these company profiles. Leave any separately configured authorization intact.
UPDATE yzy_contracts.companies
SET variable_values = jsonb_build_object(
    'empresa_oposicion_autorizado_nombre', btrim(variable_values->>'empresa_testigo_richard'),
    'empresa_oposicion_autorizado_cedula', btrim(variable_values->>'empresa_testigo_richard_cedula'),
    'empresa_oposicion_autorizado_nacionalidad', 'dominicano',
    'empresa_oposicion_autorizado_ocupacion', 'Comerciante'
  ) || variable_values
WHERE id IN (
    '76e4d976-24cb-4b39-8888-0851b7266ade',
    '48a86928-4352-4060-901d-387c393d1b94',
    'd19c3cd2-098d-427b-9615-11c21fff218f'
  )
  AND archived_at IS NULL
  AND NOT variable_values ?| ARRAY[
    'empresa_oposicion_autorizado_nombre', 'empresa_oposicion_autorizado_cedula',
    'empresa_oposicion_autorizado_nacionalidad', 'empresa_oposicion_autorizado_ocupacion'
  ]
  AND btrim(variable_values->>'empresa_testigo_richard') ILIKE 'RICHARD ANTONIO MEJIA ROSARIO'
  AND btrim(variable_values->>'empresa_testigo_richard_cedula') ~ '^[0-9]{3}-[0-9]{7}-[0-9]$';

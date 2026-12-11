-- Publish the updated Word under a new object key and retain the catalog
-- contract and template IDs. Previously generated artifacts are immutable.
DO $catalog$
DECLARE
  target yzy_contracts.contracts%ROWTYPE;
  new_upload_id CONSTANT uuid := 'aa1aeda6-c1ac-414d-9f98-2b73fad292be';
  title CONSTANT text := 'Carta de autorización y designación';
  filename CONSTANT text := 'carta-autorizacion-designacion.docx';
  word_etag CONSTANT text := '"d6be5fca323c07bd939b601808ecdf4e"';
  word_size CONSTANT integer := 11963;
  storage_key text;
  markers jsonb;
BEGIN
  SELECT c.* INTO target FROM yzy_contracts.contracts c
  WHERE c.catalog_key = 'autorizacion_desembolso' AND c.deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF target.status <> 'converted'
    OR trim(both '"' from target.object_etag) <> 'd84c3adecf9b8f3b24a2515651dcecb7' THEN
    RAISE EXCEPTION 'The reviewed disbursement Word changed before replacement';
  END IF;

  storage_key := format('users/%s/uploads/%s.docx', target.owner_id, new_upload_id);
  SELECT jsonb_agg(jsonb_build_object('key', marker, 'occurrences', occurrences) ORDER BY first_pos)
  INTO markers
  FROM (
    SELECT marker, count(*) AS occurrences, min(position) AS first_pos
    FROM unnest(ARRAY[
      'cliente_tratamiento', 'cliente_nombre', 'cliente_nacionalidad', 'cliente_ocupacion',
      'cliente_cedula', 'empresa_razon_social', 'empresa_rnc', 'empresa_direccion',
      'fecha_financiamiento', 'capital_desembolso', 'monto_cheque_desembolso',
      'cheque_beneficiario', 'cheque_entrega', 'monto_gps_desembolso',
      'remanente_desembolso', 'cliente_nombre', 'vehiculo_garantia'
    ]) WITH ORDINALITY AS fields(marker, position)
    GROUP BY marker
  ) counts;

  INSERT INTO yzy_contracts.file_uploads
    (id, owner_id, object_key, original_file_name, mime_type, declared_size_bytes, register_before, consumed_at)
  VALUES (new_upload_id, target.owner_id, storage_key, filename, target.mime_type, word_size, now(), now());

  UPDATE yzy_contracts.contracts c
  SET upload_id = new_upload_id, name = title, original_file_name = filename,
      object_key = storage_key, object_etag = word_etag, size_bytes = word_size
  WHERE c.id = target.id;

  UPDATE yzy_contracts.templates t
  SET name = title, native_variables = markers
  WHERE t.contract_id = target.id AND t.owner_id = target.owner_id AND t.content_markdown = '';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Native template missing for disbursement authorization %', target.id;
  END IF;
END;
$catalog$;

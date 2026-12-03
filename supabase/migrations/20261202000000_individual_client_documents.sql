ALTER TABLE yzy_contracts.generated_documents
  ADD COLUMN client_id uuid REFERENCES yzy_contracts.clients (id) ON DELETE RESTRICT,
  DROP CONSTRAINT generated_documents_document_type_scope,
  ADD CONSTRAINT generated_documents_document_type_scope CHECK (
    document_type IS NULL OR (
      (operation_id IS NOT NULL OR client_id IS NOT NULL)
      AND document_type ~ '^[a-z][a-z0-9_]{0,63}$'
    )
  ),
  ADD CONSTRAINT generated_documents_individual_scope CHECK (
    client_id IS NULL OR (
      operation_id IS NULL
      AND company->>'id' IS NOT NULL
      AND document_type IS NOT DISTINCT FROM 'carta_saldo'
      AND format IN ('docx', 'pdf')
      AND artifact IS NOT NULL
    )
  );

CREATE INDEX generated_documents_client_created_idx
  ON yzy_contracts.generated_documents (client_id, created_at DESC, id DESC)
  WHERE client_id IS NOT NULL;

ALTER TABLE yzy_contracts.generated_documents
  DROP CONSTRAINT generated_documents_individual_scope,
  ADD CONSTRAINT generated_documents_individual_scope CHECK (
    client_id IS NULL OR (
      operation_id IS NULL
      AND company->>'id' IS NOT NULL
      AND document_type IS NOT NULL
      AND format IN ('docx', 'pdf')
      AND artifact IS NOT NULL
    )
  );

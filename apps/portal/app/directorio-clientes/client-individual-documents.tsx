"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/arc/button/button";
import { LoadingContent } from "@/components/loading/loading-ui";
import { downloadBlob } from "@/app/contratos/document-export";
import { getGeneratedArtifact, listGeneratedDocuments, type GeneratedDocumentMetadata } from "@/app/contratos/generated-documents-api";
import { isActiveAccount } from "@/lib/api";
import { expedienteDocumentLabel, generatedDocumentDownloadFilename } from "@/app/clientes/expediente-document-label";
import { DocumentsRowsSkeleton } from "@/app/clientes/clients-skeleton";
import styles from "@/app/clientes/clients.module.css";

const pageSize = 20;
const dateFormat = new Intl.DateTimeFormat("es-DO", { dateStyle: "medium", timeZone: "America/Santo_Domingo" });
const formatLabel = { pdf: "PDF", docx: "Word", email: "Correo" };

export function ClientIndividualDocuments({ accountId, clientId, clientName }: { accountId: string; clientId: string; clientName: string }) {
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ page: number; attempt: number; data: Awaited<ReturnType<typeof listGeneratedDocuments>> | null }>();
  const current = result?.page === page && result.attempt === attempt ? result : undefined;

  useEffect(() => {
    const controller = new AbortController();
    listGeneratedDocuments(accountId, { page, perPage: pageSize, search: "", format: "all", period: "any", clientId }, controller.signal)
      .then(data => { if (!controller.signal.aborted) setResult({ page, attempt, data }); })
      .catch(() => { if (!controller.signal.aborted) setResult({ page, attempt, data: null }); });
    return () => controller.abort();
  }, [accountId, attempt, clientId, page]);

  return (
    <section className={styles.panel} aria-labelledby="individual-documents-title">
      <div className={styles.header}>
        <h2 id="individual-documents-title">Documentos individuales</h2>
        <Link className={styles.directoryAction} href="/docs-generados">Ver en documentos generados</Link>
      </div>
      {current
        ? <DocumentList accountId={accountId} clientName={clientName} data={current.data} page={page} onPageChange={setPage} onRetry={() => setAttempt(value => value + 1)} />
        : <LoadingContent label="Cargando documentos individuales…"><DocumentsRowsSkeleton /></LoadingContent>}
    </section>
  );
}

function DocumentList({ accountId, clientName, data, page, onPageChange, onRetry }: {
  accountId: string;
  clientName: string;
  data: Awaited<ReturnType<typeof listGeneratedDocuments>> | null;
  page: number;
  onPageChange: (page: number) => void;
  onRetry: () => void;
}) {
  if (!data) return <div className={styles.header}>
    <p className={styles.failure} role="alert">No se pudieron cargar los documentos individuales.</p>
    <Button type="button" variant="secondary" onClick={onRetry}>Reintentar</Button>
  </div>;
  if (!data.items.length) return <p className={styles.muted}>Aún no hay documentos individuales para este cliente.</p>;

  const lastPage = Math.ceil(data.total / pageSize);
  return <>
    <ul className={styles.rows} role="list">
      {data.items.map(record => <DocumentRow key={record.id} accountId={accountId} clientName={clientName} record={record} />)}
    </ul>
    {lastPage > 1 && <nav className={styles.pagination} aria-label="Páginas de documentos individuales">
      <Button type="button" variant="secondary" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>Anterior</Button>
      <span className={styles.muted} role="status">Página {page} de {lastPage}</span>
      <Button type="button" variant="secondary" disabled={page >= lastPage} onClick={() => onPageChange(page + 1)}>Siguiente</Button>
    </nav>}
  </>;
}

function DocumentRow({ accountId, clientName, record }: { accountId: string; clientName: string; record: GeneratedDocumentMetadata }) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(false);
  const title = expedienteDocumentLabel(record.contractName);
  async function download() {
    setBusy(true);
    setFailure(false);
    try {
      const blob = await getGeneratedArtifact(accountId, record.id);
      if (await isActiveAccount(accountId)) {
        downloadBlob(blob, generatedDocumentDownloadFilename({ ...record, clientName: record.clientName ?? clientName }));
      }
    } catch {
      setFailure(true);
    } finally {
      setBusy(false);
    }
  }

  return <li className={styles.documentStageEntry}>
    <div>
      <span className={styles.documentName}>{title}</span>
      <div className={styles.documentStageMeta}>
        <span className={styles.documentFormat} data-format={record.format}>{formatLabel[record.format]}</span>
        <time dateTime={record.createdAt}>{dateFormat.format(new Date(record.createdAt))}</time>
      </div>
      {failure && <p className={styles.failure} role="alert">No se pudo descargar el documento. Intenta de nuevo.</p>}
    </div>
    <Button type="button" variant="secondary" aria-label={`Descargar ${title}`} loading={busy} disabled={busy}
      onClick={() => void download()}>Descargar</Button>
  </li>;
}

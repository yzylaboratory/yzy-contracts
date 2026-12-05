"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/arc/button/button";
import { LoadingContent } from "@/components/loading/loading-ui";
import { PortalShell } from "@/components/portal-shell/portal-shell";
import { usePortalAccess } from "@/lib/portal-access";
import { expedienteDetails, expedienteDocumentsHref, expedienteHref, oneAllianceExpedienteHref } from "./client-paths";
import { clientErrorMessage, getClient, getExpediente, type Client, type Operation } from "./clients-api";
import { DocumentOptionsSkeleton, OperationDocumentPicker } from "./operation-document-picker";
import { oneAllianceTitle } from "./one-alliance-fields";
import { OneAllianceForm } from "./one-alliance-form";
import styles from "./clients.module.css";

export function ExpedienteDocumentGeneration({ clientId, expedienteId, oneAlliance }: { clientId: string; expedienteId: string; oneAlliance: boolean }) {
  const { state } = usePortalAccess();
  const accountId = state.kind === "ready" && state.identity.role === "member" && state.identity.access === "active" ? state.identity.id : undefined;
  return <PortalShell currentPage="/clientes" title={oneAlliance ? oneAllianceTitle : "Generar Documento"}
    loadingFallback={<LoadingContent label="Cargando tipos de documento…"><DocumentOptionsSkeleton /></LoadingContent>}
    backLink={oneAlliance ? { href: expedienteDocumentsHref(clientId, expedienteId), label: "Volver a los documentos del expediente" }
      : { href: expedienteHref(clientId, expedienteId), label: "Volver al expediente", tour: "expediente-return" }}>
    {accountId && <GenerationOptions key={`${accountId}:${clientId}:${expedienteId}:${oneAlliance}`} accountId={accountId} clientId={clientId} expedienteId={expedienteId} oneAlliance={oneAlliance} />}
  </PortalShell>;
}

function GenerationOptions({ accountId, clientId, expedienteId, oneAlliance }: { accountId: string; clientId: string; expedienteId: string; oneAlliance: boolean }) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<({ operation: Operation; client?: Client } | { message: string; retryable: boolean }) & { attempt: number }>();
  const current = result?.attempt === attempt ? result : undefined;

  useEffect(() => {
    const controller = new AbortController();
    getExpediente(accountId, expedienteId, controller.signal).then(async operation => {
      if (controller.signal.aborted) return;
      if (operation.client_id !== clientId) {
        setResult({ attempt, message: "El expediente no está disponible.", retryable: false });
        return;
      }
      const client = oneAlliance ? await getClient(accountId, clientId, controller.signal) : undefined;
      if (!controller.signal.aborted) setResult({ attempt, operation, client });
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ attempt, message: clientErrorMessage(error, "No se pudo cargar el expediente."), retryable: true });
    });
    return () => controller.abort();
  }, [accountId, attempt, clientId, expedienteId, oneAlliance]);

  if (!current) return <LoadingContent label="Cargando expediente…"><DocumentOptionsSkeleton /></LoadingContent>;
  if ("message" in current) return <div className={styles.panel}>
    <p className={styles.failure} role="alert">{current.message}</p>
    {current.retryable && <Button className={styles.alignStart} type="button" variant="secondary" onClick={() => setAttempt(value => value + 1)}>Reintentar</Button>}
  </div>;

  return <section className={styles.panel} aria-labelledby="generation-options-title">
    <h2 id="generation-options-title">{expedienteDetails(current.operation).label}</h2>
    {current.client ? <OneAllianceForm accountId={accountId} client={current.client} /> : <>
      <div className={styles.directoryRow}>
        <strong>{oneAllianceTitle}</strong>
        <Link className={styles.expedienteLink} href={oneAllianceExpedienteHref(clientId, expedienteId)}>Completar formulario</Link>
      </div>
      <OperationDocumentPicker accountId={accountId} operation={current.operation} />
    </>}
  </section>;
}

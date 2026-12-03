"use client";

import Link from "next/link";
import { FileText } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/arc/button/button";
import { Select } from "@/components/arc/select/select";
import { LoadingContent } from "@/components/loading/loading-ui";
import { PortalShell } from "@/components/portal-shell/portal-shell";
import { usePortalAccess, canManageCompanyBilling, type AccessCompany } from "@/lib/portal-access";
import { clientDirectoryRecordHref, generateFromClientHref } from "@/app/clientes/client-paths";
import { clientErrorMessage, getClient, type Client } from "@/app/clientes/clients-api";
import { listDocumentTemplates, resolveDocumentTemplate } from "@/app/clientes/operation-templates";
import { DocumentsRowsSkeleton } from "@/app/clientes/clients-skeleton";
import styles from "@/app/clientes/clients.module.css";

export function ClientIndividualDocumentGeneration({ clientId }: { clientId: string }) {
  const { state, activeCompany } = usePortalAccess();
  const identity = state.kind === "ready" && state.identity.role === "member" && state.identity.access === "active" ? state.identity : undefined;
  return (
    <PortalShell
      currentPage="/directorio-clientes"
      title="Generar documento"
      loadingFallback={<LoadingContent label="Cargando opciones…"><DocumentsRowsSkeleton /></LoadingContent>}
      backLink={{ href: clientDirectoryRecordHref(clientId), label: "Volver a la ficha del cliente" }}
    >
      {identity && (
        <GenerationOptions key={`${identity.id}:${clientId}`} accountId={identity.id} clientId={clientId}
          companies={identity.companies} activeCompanyId={activeCompany?.id} />
      )}
    </PortalShell>
  );
}

function GenerationOptions({ accountId, clientId, companies, activeCompanyId }: {
  accountId: string; clientId: string; companies: AccessCompany[]; activeCompanyId?: string;
}) {
  const router = useRouter();
  const failureNotice = useRef<HTMLParagraphElement>(null);
  const { state: accessState } = usePortalAccess();
  const [clientAttempt, setClientAttempt] = useState(0);
  const [client, setClient] = useState<Client>();
  const [clientFailure, setClientFailure] = useState<string>();
  const [request, setRequest] = useState(false);
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>();
  const [failure, setFailure] = useState<{ message: string; missingTemplate?: boolean }>();
  const companyId = companies.find(company => company.id === (selectedCompanyId ?? activeCompanyId))?.id
    ?? (companies.length === 1 ? companies[0].id : undefined);
  const canUploadTemplates = companyId && canManageCompanyBilling(accessState.kind === "ready" ? accessState.identity : null, companyId);

  useEffect(() => {
    const controller = new AbortController();
    getClient(accountId, clientId, controller.signal)
      .then(record => {
        if (!controller.signal.aborted) setClient(record);
      })
      .catch(error => {
        if (!controller.signal.aborted) {
          setClientFailure(clientErrorMessage(error, "No se pudo cargar el cliente."));
        }
      });
    return () => controller.abort();
  }, [accountId, clientAttempt, clientId]);

  useEffect(() => {
    if (!request || !companyId || !client) return;
    const controller = new AbortController();
    listDocumentTemplates(accountId, companyId, "carta_saldo", controller.signal)
      .then(templates => {
        if (controller.signal.aborted) return;
        const resolved = resolveDocumentTemplate(templates, accountId, companyId, "carta_saldo");
        if (resolved.kind === "ready") {
          router.push(generateFromClientHref(resolved.contract.id, companyId, client.id, "carta_saldo"));
          return;
        }
        setFailure(resolved.kind === "missing"
          ? { message: "La empresa necesita una plantilla de Word compatible con la carta de saldo.", missingTemplate: true }
          : { message: "Hay varias plantillas compatibles. Revisa las plantillas de la empresa para identificar la carta de saldo." });
        setRequest(false);
      })
      .catch(error => {
        if (!controller.signal.aborted) {
          setFailure({ message: clientErrorMessage(error, "No se pudo cargar la plantilla de Word.") });
          setRequest(false);
        }
      });
    return () => controller.abort();
  }, [accountId, client, companyId, request, router]);

  useEffect(() => {
    if (failure) failureNotice.current?.focus();
  }, [failure]);

  if (clientFailure) {
    return (
      <div className={styles.panel}>
        <p className={styles.failure} role="alert">{clientFailure}</p>
        <Button type="button" variant="secondary" onClick={() => { setClientFailure(undefined); setClientAttempt(value => value + 1); }}>Reintentar</Button>
      </div>
    );
  }

  if (!client) {
    return <LoadingContent label="Cargando cliente…"><DocumentsRowsSkeleton /></LoadingContent>;
  }

  return (
    <section className={styles.panel} aria-labelledby="individual-docs-title">
      <h2 id="individual-docs-title">Documento para {client.name}</h2>
      <Select label="Empresa emisora" name="company_id" value={companyId ?? ""} placeholder="Selecciona una empresa…"
        options={companies.map(company => ({ value: company.id, label: company.name }))} disabled={request}
        onValueChange={value => { setSelectedCompanyId(value); setFailure(undefined); }} />
      {failure && <p ref={failureNotice} className={styles.failure} role="alert" tabIndex={-1}>{failure.message}</p>}
      {canUploadTemplates && failure?.missingTemplate && (
        <Link className={styles.directoryAction} href={`/contratos/nuevo?${new URLSearchParams({ company_id: companyId })}`}>
          Cargar plantilla de Word
        </Link>
      )}
      <ul className={styles.rows} role="list">
        <li className={styles.directoryRow}>
          <div className={styles.directoryIdentity}>
            <FileText size={18} aria-hidden="true" />
            <strong>Carta de saldo</strong>
          </div>
          <Button type="button" loading={request} disabled={request || !companyId} onClick={() => { setFailure(undefined); setRequest(true); }}>
            {failure ? "Reintentar" : "Completar carta"}
          </Button>
        </li>
      </ul>
    </section>
  );
}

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
import { DOCUMENT_TYPES, type DocumentType } from "@/app/contratos/document-catalog";
import { expedienteDocumentGroups } from "@/app/clientes/expediente-document-groups";
import { ExpedienteDocumentAccordion } from "@/app/clientes/expediente-document-accordion";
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
  const [request, setRequest] = useState<DocumentType>();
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
    listDocumentTemplates(accountId, companyId, request, controller.signal)
      .then(templates => {
        if (controller.signal.aborted) return;
        const resolved = resolveDocumentTemplate(templates, accountId, companyId, request);
        if (resolved.kind === "ready") {
          router.push(generateFromClientHref(resolved.contract.id, companyId, client.id, request));
          return;
        }
        setFailure(resolved.kind === "missing"
          ? { message: "La empresa necesita una plantilla de Word compatible con este documento.", missingTemplate: true }
          : { message: "Hay varias plantillas compatibles. Revisa las plantillas de la empresa para identificar este documento." });
        setRequest(undefined);
      })
      .catch(error => {
        if (!controller.signal.aborted) {
          setFailure({ message: clientErrorMessage(error, "No se pudo cargar la plantilla de Word.") });
          setRequest(undefined);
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
        options={companies.map(company => ({ value: company.id, label: company.name }))} disabled={Boolean(request)}
        onValueChange={value => { setSelectedCompanyId(value); setFailure(undefined); }} />
      {failure && <p ref={failureNotice} className={styles.failure} role="alert" tabIndex={-1}>{failure.message}</p>}
      {canUploadTemplates && failure?.missingTemplate && (
        <Link className={styles.directoryAction} href={`/contratos/nuevo?${new URLSearchParams({ company_id: companyId })}`}>
          Cargar plantilla de Word
        </Link>
      )}
      <ExpedienteDocumentAccordion items={expedienteDocumentGroups.map(group => {
        const documents = DOCUMENT_TYPES.filter(document => group.types.includes(document.id)
          || (document.id === "venta_condicional_seguro" && group.types.includes("acto_seguro")));
        const includesApplication = group.types.includes("solicitud_prestamo");
        return {
          title: group.title,
          count: documents.length + Number(includesApplication),
          content: <ul className={styles.rows}>
            {includesApplication && <li className={styles.directoryRow}>
              <div className={styles.directoryIdentity}>
                <strong>Solicitud de préstamo</strong>
                <span>Disponible desde un expediente.</span>
              </div>
              <Link className={styles.expedienteLink} href="/clientes">Ir a Expedientes</Link>
            </li>}
            {documents.map(({ id, label }) => id === "carta_oposicion" || id === "autorizacion_desembolso" ? (
              <li key={id} className={styles.directoryRow}>
                <div className={styles.directoryIdentity}>
                  <strong>{label}</strong>
                  <span>Disponible desde un expediente.</span>
                </div>
                <Link className={styles.expedienteLink} href="/clientes">Ir a Expedientes</Link>
              </li>
            ) : <li key={id} className={styles.directoryRow}>
              <div className={styles.directoryIdentity}>
                <FileText size={18} aria-hidden="true" />
                <strong>{label}</strong>
              </div>
              <Button type="button" variant="secondary" loading={request === id} disabled={Boolean(request) || !companyId}
                aria-label={`Completar ${label}`}
                onClick={() => { setFailure(undefined); setRequest(id); }}>
                Completar
              </Button>
            </li>)}
          </ul>,
        };
      })} />
    </section>
  );
}

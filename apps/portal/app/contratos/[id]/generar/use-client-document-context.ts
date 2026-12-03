"use client";

import { useEffect, useState } from "react";
import { clientErrorMessage, getClient, type Client } from "@/app/clientes/clients-api";
import { usePortalAccess } from "@/lib/portal-access";

import type { DocumentType } from "@/app/contratos/document-catalog";

export type ClientDocumentSelection = { companyId: string; clientId: string; type: DocumentType };
export type ClientDocumentContext = { client: Client; companyId: string; type: DocumentType; standalone: true };

type Result = { kind: "ready"; data: ClientDocumentContext } | { kind: "error"; message: string };

export function useClientDocumentContext(selection: ClientDocumentSelection | null, accountId?: string) {
  const { state } = usePortalAccess();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; result: Result }>();
  const authorized = Boolean(selection && state.kind === "ready" && state.identity.id === accountId && state.identity.access === "active" &&
    state.identity.companies.some(company => company.id === selection.companyId));
  const key = JSON.stringify([accountId, selection, attempt]);

  useEffect(() => {
    if (!authorized || !accountId || !selection) return;
    const { companyId, clientId, type } = selection;
    const controller = new AbortController();
    getClient(accountId, clientId, controller.signal)
      .then(client => {
        if (controller.signal.aborted) return;
        setResult({ key, result: { kind: "ready", data: { client, companyId, type, standalone: true } } });
      })
      .catch(error => {
        if (!controller.signal.aborted) {
          setResult({ key, result: { kind: "error", message: clientErrorMessage(error, "No se pudo cargar el cliente.") } });
        }
      });
    return () => controller.abort();
  }, [accountId, authorized, key, selection]);

  const reload = () => setAttempt(value => value + 1);
  if (!selection) return { kind: "manual" as const };
  if (!accountId || state.kind === "loading") return { kind: "loading" as const };
  if (!authorized) return { kind: "invalid" as const, message: "Este cliente no está disponible para tu cuenta." };
  return result?.key === key ? { ...result.result, reload } : { kind: "loading" as const };
}

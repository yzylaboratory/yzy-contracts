import type { DocumentType } from "@/app/contratos/document-catalog";
import type { Operation } from "./clients-api";

const contractDates = new Intl.DateTimeFormat("es-DO", { dateStyle: "medium", timeZone: "UTC" });

function directoryHref(path: string, page: number | undefined, create: boolean) {
  const params = new URLSearchParams();
  if (page !== undefined) params.set("page", String(page));
  if (create) params.set("nuevo", "1");
  return params.size ? `${path}?${params}` : path;
}

export function clientsHref(page?: number, newExpediente = false) {
  return directoryHref("/clientes", page, newExpediente);
}

export function clientDirectoryHref(page?: number, create = false) {
  return directoryHref("/directorio-clientes", page, create);
}

export function clientDirectoryRecordHref(clientId: string, editing = false) {
  return `/directorio-clientes/${encodeURIComponent(clientId)}${editing ? "?editar=1" : ""}`;
}

export function clientDirectoryGenerateHref(clientId: string) {
  return `${clientDirectoryRecordHref(clientId)}/generar`;
}

export function clientHref(clientId: string) {
  return `/clientes/${encodeURIComponent(clientId)}`;
}

export function newClientExpedienteHref(clientId: string) {
  return `${clientHref(clientId)}?nuevo=1`;
}

export function expedienteHref(clientId: string, expedienteId: string) {
  return `${clientHref(clientId)}?${new URLSearchParams({ expediente: expedienteId })}`;
}

export function expedienteDocumentsHref(clientId: string, expedienteId: string) {
  return `${clientHref(clientId)}/generar?${new URLSearchParams({ expediente: expedienteId })}`;
}

export function oneAllianceExpedienteHref(clientId: string, expedienteId: string) {
  return `${expedienteDocumentsHref(clientId, expedienteId)}&formulario=one-alliance`;
}

export function expedienteDetails(operation: Pick<Operation, "id" | "reference" | "contract_date" | "vehicle">) {
  const { registration_number, plate, make, model } = operation.vehicle;
  const vehicle = [make, model, plate ?? registration_number].filter(Boolean).join(" · ");
  const date = operation.contract_date && contractDates.format(new Date(`${operation.contract_date}T00:00:00Z`));
  const label = operation.reference || vehicle || `Expediente ${operation.id.slice(0, 8).toUpperCase()}`;
  return { label, vehicle, date };
}

export function generateFromOperationHref(contractId: string, companyId: string, clientId: string, operationId: string, documentType: DocumentType) {
  const params = new URLSearchParams({ company_id: companyId, client_id: clientId, operation_id: operationId, document_type: documentType });
  return `/contratos/${encodeURIComponent(contractId)}/generar?${params}`;
}

export function generateFromClientHref(contractId: string, companyId: string, clientId: string, documentType: DocumentType) {
  const params = new URLSearchParams({ company_id: companyId, client_id: clientId, document_type: documentType });
  return `/contratos/${encodeURIComponent(contractId)}/generar?${params}`;
}

export function isRecordId(value: string | undefined): value is string {
  return Boolean(value && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value));
}

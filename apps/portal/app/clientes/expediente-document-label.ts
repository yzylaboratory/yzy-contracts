import type { GeneratedFormat } from "@/app/contratos/generated-documents-api";

const storedExtension = /\.(?:docx|pdf|eml|zip)$/i;

const unsafeDownloadCharacters = /[\\/:*?"<>|\p{Cc}]/gu;

// Leave room for the copy number the expediente adds to duplicate ZIP entries.
const maxDownloadFilenameBytes = 240;
const filenameEncoder = new TextEncoder();

export function sanitizeDownloadFilename(filename: string) {
  const safe = filename.normalize("NFC").replace(unsafeDownloadCharacters, "_").replace(/_{2,}/g, "_").trim();
  if (filenameEncoder.encode(safe).length <= maxDownloadFilenameBytes) return safe;

  const extension = safe.match(storedExtension)?.[0] ?? "";
  const base = extension ? safe.slice(0, -extension.length) : safe;
  let byteCount = extension.length;
  let trimmed = "";
  for (const character of base) {
    byteCount += filenameEncoder.encode(character).length;
    if (byteCount > maxDownloadFilenameBytes) break;
    trimmed += character;
  }
  return trimmed.trimEnd() + extension;
}

export function expedienteDocumentLabel(value: string, filename = false) {
  const extension = filename ? value.match(/\.(?:docx|pdf|eml)$/i)?.[0] ?? "" : "";
  const name = extension ? value.slice(0, -extension.length) : value;
  if (name === "DECLARACION JURADA DE PERSONA FISICA") return `Declaración jurada de persona física${extension}`;
  if (name === "PODER ESPECIAL PARA LEVANTAMIENTO DE OPOSICION EN LA DGII") return `Poder especial para levantamiento de oposición en la DGII${extension}`;
  if (name === "ENTREGA DE VEHICULO") return `Entrega de vehículo${extension}`;
  if (name === "ENTREGA DE VEHICULO CON FINES DE SALDO") return `Entrega de vehículo con fines de saldo${extension}`;
  if (name !== name.toLocaleUpperCase("es")) return value;

  return name.toLocaleLowerCase("es").replace(/^\p{L}|\b(?:gps|dgii)\b|\(seguro\)/gui, word => word.toLocaleUpperCase("es")) + extension;
}

export type DownloadFileExtension = "docx" | "pdf" | "eml" | "zip";

function downloadBase(contractName: string, clientName?: string | null) {
  const label = expedienteDocumentLabel(contractName);
  const base = label.replace(storedExtension, "").trim() || "documento";
  const client = clientName?.trim();
  return client ? `${base} de ${client}` : base;
}

export function expedienteDownloadFilename(contractName: string, extension: DownloadFileExtension, clientName?: string | null) {
  const full = `${downloadBase(contractName, clientName)}.${extension}`;
  return sanitizeDownloadFilename(full);
}

export function generatedDocumentDownloadFilename(
  record: { contractName: string; filename: string; format: GeneratedFormat; clientName?: string | null },
  attachmentFormat?: DownloadFileExtension,
) {
  const extension: DownloadFileExtension = record.format === "email"
    ? (attachmentFormat ?? "pdf")
    : record.format;
  const title = record.contractName?.trim() || record.filename;
  return expedienteDownloadFilename(title, extension, record.clientName);
}

export function loanApplicationDisplayFilename(format: "pdf" | "docx", clientName?: string | null) {
  return expedienteDownloadFilename("Solicitud de préstamo", format, clientName);
}

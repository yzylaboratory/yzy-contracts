import { parseAmountMinor } from "@/app/clientes/amount-input";
import { formatCedula } from "@/app/clientes/client-masks";
import type { OperationWrite } from "@/app/clientes/clients-api";
import { notarialMoney } from "./expediente-fields";
import { parseCalendarDate } from "./template-fields";

import { authorizationGpsKey } from "@/app/configuracion/empresas/company-fields";
export const defaultAuthorizationGpsMinor = 2_000_000;
export const chequeInputKeys = [
  "cheque_beneficiario", "cheque_entrega_tipo", "cheque_entrega_nombre",
  "cheque_entrega_identificacion", "cheque_entrega_representante", "cheque_entrega_representante_cedula",
] as const;

export type ChequeInputKey = (typeof chequeInputKeys)[number];
export type DisbursementCheque = Partial<Record<ChequeInputKey, string>>;
type Issue = { key: string; message: string };

const cedulaPattern = /^(?:\d{11}|\d{3}-\d{7}-\d)$/;
const rncPattern = /^(?:\d{9}|\d{3}-\d{5}-\d)$/;

function formatRnc(value: string) {
  return value.replaceAll("-", "").replace(/^(\d{3})(\d{5})(\d)$/, "$1-$2-$3");
}

function wordName(value: string | undefined) {
  return (value ?? "").trim().toLocaleUpperCase("es");
}

function validName(value: string) {
  return value && !/\p{Cc}/u.test(value) && Array.from(value).length <= 1000;
}

export function resolveDisbursementCheque(clientName: string, draft: DisbursementCheque) {
  const issues: Issue[] = [];
  const kind = draft.cheque_entrega_tipo;
  const recipient = wordName(draft.cheque_entrega_nombre);
  const beneficiary = wordName(draft.cheque_beneficiario) || wordName(clientName);
  if (!validName(beneficiary)) issues.push({ key: "cheque_beneficiario", message: "Escribe el nombre de quien figura en el cheque." });

  if (kind !== "dealer" && kind !== "persona") {
    issues.push({ key: "cheque_entrega_tipo", message: "Selecciona a quién se le entrega el cheque." });
    return { values: { cheque_beneficiario: beneficiary, cheque_entrega: "" }, issues };
  }

  const identity = draft.cheque_entrega_identificacion?.trim() ?? "";
  const dealer = kind === "dealer";
  if (!validName(recipient)) issues.push({ key: "cheque_entrega_nombre", message: dealer ? "Escribe la razón social del dealer." : "Escribe el nombre de la persona." });
  const identityPattern = dealer ? rncPattern : cedulaPattern;
  if (!identityPattern.test(identity)) {
    issues.push({ key: "cheque_entrega_identificacion", message: dealer ? "Escribe un RNC de 9 dígitos." : "Escribe una cédula de 11 dígitos." });
  }

  const representative = wordName(draft.cheque_entrega_representante);
  const representativeId = draft.cheque_entrega_representante_cedula?.trim() ?? "";
  if (dealer) {
    if (!validName(representative)) issues.push({ key: "cheque_entrega_representante", message: "Escribe el nombre del representante." });
    if (!cedulaPattern.test(representativeId)) issues.push({ key: "cheque_entrega_representante_cedula", message: "Escribe una cédula de 11 dígitos." });
  }

  const party = issues.length ? "" : dealer
    ? `${recipient}, RNC: ${formatRnc(identity)}, representado por ${representative}, cédula No. ${formatCedula(representativeId)}`
    : `${recipient}, cédula No. ${formatCedula(identity)}`;
  return { values: { cheque_beneficiario: beneficiary, cheque_entrega: party }, issues };
}

export function resolveDisbursementAmounts(operation: OperationWrite, companyValues: Record<string, string> | undefined) {
  const issues: Issue[] = [];
  const dates = [operation.contract_date, operation.signature_date];
  const date = dates.find(value => value && parseCalendarDate(value)) ?? "";
  const capital = operation.financing?.final_principal.amount_minor;
  const requested = operation.application?.requested_amount_minor;
  const configuredGps = companyValues?.[authorizationGpsKey]?.trim();
  const gps = configuredGps ? parseAmountMinor(configuredGps) : defaultAuthorizationGpsMinor;
  const validCapital = typeof capital === "number" && Number.isSafeInteger(capital) && capital > 0;
  const validRequested = typeof requested === "number" && Number.isSafeInteger(requested) && requested > 0;
  const remainder = validCapital && validRequested && gps !== undefined ? capital - requested - gps : undefined;
  if (!date) issues.push({ key: "fecha_financiamiento", message: "Guarda la fecha del financiamiento en el expediente." });
  if (!validCapital) issues.push({ key: "capital_desembolso", message: "Completa la última cuota de capital en el plan de pagos." });
  if (!validRequested) issues.push({ key: "monto_cheque_desembolso", message: "Completa el monto solicitado en el expediente." });
  if (gps === undefined) issues.push({ key: authorizationGpsKey, message: "Configura un monto válido para el GPS en la ficha de empresa." });
  if (remainder !== undefined && remainder < 0) {
    issues.push({ key: "remanente_desembolso", message: "El monto solicitado y el GPS superan la última cuota de capital. Revisa el plan de pagos y el monto de GPS." });
  }

  return { values: {
    fecha_financiamiento: date,
    capital_desembolso: validCapital ? notarialMoney(capital) : "",
    monto_cheque_desembolso: validRequested ? notarialMoney(requested) : "",
    monto_gps_desembolso: gps === undefined ? "" : notarialMoney(gps),
    remanente_desembolso: remainder !== undefined && remainder >= 0 ? notarialMoney(remainder) : "",
  }, issues };
}

export function resolveDisbursementAuthorization(
  operation: OperationWrite,
  clientName: string,
  companyValues: Record<string, string> | undefined,
  draft: DisbursementCheque,
) {
  const amounts = resolveDisbursementAmounts(operation, companyValues);
  const cheque = resolveDisbursementCheque(clientName, draft);
  return {
    values: { ...amounts.values, ...cheque.values },
    issues: [...amounts.issues, ...cheque.issues],
  };
}

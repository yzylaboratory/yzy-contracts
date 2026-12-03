"use client";

import { useMemo, useState } from "react";
import { parseAmountMinor } from "@/app/clientes/amount-input";
import type { Client } from "@/app/clientes/clients-api";
import { formatCedula } from "@/app/clientes/client-masks";
import { cedulaWords, resolveExpedienteFields } from "@/app/contratos/expediente-fields";
import type { DocumentType } from "@/app/contratos/document-catalog";
import { Input } from "@/components/arc/input/input";
import styles from "./generate-document.module.css";

const balanceKeys = ["saldo_confirmado", "fecha_saldo"];
const identityKeys = ["cliente_cedula", "cliente_cedula_numeros", "cliente_cedula_letras", "cedula_del_cliente"];
const emptyValues: Record<string, string> = {};
const emptyIssues: { key: string; message: string }[] = [];

export function useStandaloneDocumentContext({ client, type, fieldKeys, errors, onChange }: {
  client?: Client;
  type?: DocumentType;
  fieldKeys: readonly string[];
  errors: Record<string, string>;
  onChange: (key: string) => void;
}) {
  const [identity, setIdentity] = useState("");
  const [balance, setBalance] = useState("");
  const [balanceDate, setBalanceDate] = useState("");
  const needsIdentity = Boolean(client && !cedulaWords(client.identity) && fieldKeys.some(key => identityKeys.includes(key)));
  const balanceFields = type === "carta_saldo";
  const documentInputs = useMemo(
    () => new Set([...(needsIdentity ? identityKeys : []), ...(balanceFields ? balanceKeys : [])]),
    [needsIdentity, balanceFields],
  );
  const resolved = useMemo(() => client && type && resolveExpedienteFields(
    type,
    { ...client, identity: needsIdentity ? identity : client.identity },
    { vehicle: {} },
    { confirmedBalanceMinor: parseAmountMinor(balance), balanceDate },
  ), [balance, balanceDate, client, identity, needsIdentity, type]);

  return {
    values: resolved ? Object.fromEntries(Object.entries(resolved.values).filter(([key]) =>
      key.startsWith("cliente_") || ["nombre_completo_del_cliente", "nacionalidad_del_cliente", "ocupacion_del_cliente", "cedula_del_cliente", "domicilio_del_cliente"].includes(key)
        || (balanceFields && (key.startsWith("saldo_confirmado") || key === "fecha_saldo")))) : emptyValues,
    issues: resolved?.issues.filter(issue => documentInputs.has(issue.key)).map(issue =>
      issue.key === "cliente_cedula" ? { ...issue, message: "Escribe la cédula del cliente con 11 dígitos." } : issue
    ) ?? emptyIssues,
    documentInputs,
    waiting: false,
    issuerTrigger: undefined,
    renderControls: (_compact: boolean, _review: React.ReactNode, busy: boolean) => client && (
      <div className={styles.contextFields}>
        {needsIdentity && (
          <Input label="Cédula del cliente" name="expediente-cliente_cedula" inputMode="numeric" autoComplete="off"
            value={identity} error={identityKeys.map(key => errors[`expediente-${key}`]).find(Boolean)} disabled={busy} required
            onChange={event => { setIdentity(formatCedula(event.target.value)); identityKeys.forEach(onChange); }} />
        )}
        {balanceFields && <>
        <Input label="Saldo confirmado (RD$)" name="expediente-saldo_confirmado" inputMode="decimal" autoComplete="off"
          value={balance} error={errors["expediente-saldo_confirmado"]} disabled={busy} required
          onChange={event => { setBalance(event.target.value); onChange("saldo_confirmado"); }} />
        <Input label="Fecha del saldo confirmado" name="expediente-fecha_saldo" type="date"
          value={balanceDate} error={errors["expediente-fecha_saldo"]} disabled={busy} required
          onChange={event => { setBalanceDate(event.target.value); onChange("fecha_saldo"); }} />
        </>}
      </div>
    ),
  };
}

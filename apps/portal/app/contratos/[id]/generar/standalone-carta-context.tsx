"use client";

import { useMemo, useState } from "react";
import { parseAmountMinor } from "@/app/clientes/amount-input";
import type { Client } from "@/app/clientes/clients-api";
import { formatCedula } from "@/app/clientes/client-masks";
import { cedulaWords, resolveExpedienteFields } from "@/app/contratos/expediente-fields";
import { Input } from "@/components/arc/input/input";
import styles from "./generate-document.module.css";

const balanceKeys = ["saldo_confirmado", "fecha_saldo"];
const identityKeys = ["cliente_cedula", "cliente_cedula_numeros", "cliente_cedula_letras"];
const emptyValues: Record<string, string> = {};
const emptyIssues: { key: string; message: string }[] = [];

export function useStandaloneCartaContext({ client, errors, onChange }: {
  client?: Client;
  errors: Record<string, string>;
  onChange: (key: string) => void;
}) {
  const [identity, setIdentity] = useState("");
  const [balance, setBalance] = useState("");
  const [balanceDate, setBalanceDate] = useState("");
  const needsIdentity = Boolean(client && !cedulaWords(client.identity));
  const documentInputs = useMemo(
    () => new Set(needsIdentity ? [...identityKeys, ...balanceKeys] : balanceKeys),
    [needsIdentity],
  );
  const resolved = useMemo(() => client && resolveExpedienteFields(
    "carta_saldo",
    { ...client, identity: needsIdentity ? identity : client.identity },
    { vehicle: {} },
    { confirmedBalanceMinor: parseAmountMinor(balance), balanceDate },
  ), [balance, balanceDate, client, identity, needsIdentity]);

  return {
    values: resolved?.values ?? emptyValues,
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
            value={identity} error={errors["expediente-cliente_cedula"]} disabled={busy} required
            onChange={event => { setIdentity(formatCedula(event.target.value)); onChange("cliente_cedula"); }} />
        )}
        <Input label="Saldo confirmado (RD$)" name="expediente-saldo_confirmado" inputMode="decimal" autoComplete="off"
          value={balance} error={errors["expediente-saldo_confirmado"]} disabled={busy} required
          onChange={event => { setBalance(event.target.value); onChange("saldo_confirmado"); }} />
        <Input label="Fecha del saldo confirmado" name="expediente-fecha_saldo" type="date"
          value={balanceDate} error={errors["expediente-fecha_saldo"]} disabled={busy} required
          onChange={event => { setBalanceDate(event.target.value); onChange("fecha_saldo"); }} />
      </div>
    ),
  };
}

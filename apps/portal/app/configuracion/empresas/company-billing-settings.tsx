"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/arc/button/button";
import { Input } from "@/components/arc/input/input";
import { Select } from "@/components/arc/select/select";
import {
  billingError,
  getDedicatedBillingAccount,
  saveBillingAccount,
  type BillingAccount,
} from "@/app/facturacion/billing-api";
import {
  billingSettingsDraft,
  billingAccountBody,
  defaultDueDay,
  defaultGraceDays,
  defaultOption,
  parseBillingSettings,
  type BillingSettingsDraft,
  type BillingSettingsErrors,
} from "@/app/facturacion/billing-account-settings";
import { BillingDialog } from "@/app/facturacion/billing-presentation";
import styles from "@/app/facturacion/billing.module.css";
import type { Company } from "./companies-api";
import local from "./company-billing-settings.module.css";

type Load = { kind: "loading" } | { kind: "ready"; account: BillingAccount } | { kind: "missing" } | { kind: "error"; message: string };

const dueDayOptions = [
  { value: defaultOption, label: `Día ${defaultDueDay} (predeterminado)` },
  ...Array.from({ length: 31 }, (_, index) => ({ value: String(index + 1), label: `Día ${index + 1}` })),
];

export function CompanyBillingSettings({ accountId, company, onClose, onSaved }: {
  accountId: string;
  company: Company;
  onClose: () => void;
  onSaved: (account: BillingAccount) => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<Load>({ kind: "loading" });

  useEffect(() => {
    const request = new AbortController();
    getDedicatedBillingAccount(accountId, company.id, request.signal)
      .then(account => {
        if (request.signal.aborted) return;
        setLoad(account ? { kind: "ready", account } : { kind: "missing" });
      })
      .catch((failure: unknown) => {
        if (!request.signal.aborted) setLoad({ kind: "error", message: billingError(failure, "No se pudo cargar la facturación de la empresa. Intenta de nuevo.") });
      });
    return () => request.abort();
  }, [accountId, company.id, attempt]);

  return (
    <BillingDialog title={`Facturación de ${company.name}`} busy={false} onClose={onClose}>
      {load.kind === "loading" && <BillingSkeleton />}
      {load.kind === "missing" && <p className={styles.muted} role="status">Esta empresa no tiene una cuenta de facturación dedicada.</p>}
      {load.kind === "error" && <div className={styles.retry}>
        <p className={styles.error} role="alert">{load.message}</p>
        <Button type="button" variant="secondary" onClick={() => { setLoad({ kind: "loading" }); setAttempt(value => value + 1); }}>Reintentar</Button>
      </div>}
      {load.kind === "ready" && <BillingSettingsForm key={load.account.id} accountId={accountId} account={load.account} onClose={onClose} onSaved={onSaved} />}
    </BillingDialog>
  );
}

function BillingSettingsForm({ accountId, account, onClose, onSaved }: {
  accountId: string;
  account: BillingAccount;
  onClose: () => void;
  onSaved: (account: BillingAccount) => void;
}) {
  const [draft, setDraft] = useState<BillingSettingsDraft>(() => billingSettingsDraft(account));
  const [errors, setErrors] = useState<BillingSettingsErrors>({});
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const [dueDayPortal, setDueDayPortal] = useState<HTMLDialogElement | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const sending = useRef(false);
  const dueDayTrigger = useCallback((trigger: HTMLButtonElement | null) => {
    setDueDayPortal(trigger?.closest("dialog") ?? null);
  }, []);

  function change(patch: Partial<BillingSettingsDraft>, key: keyof BillingSettingsDraft) {
    setDraft(current => ({ ...current, ...patch }));
    setFailure("");
    setErrors(current => ({ ...current, [key]: undefined }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    const result = parseBillingSettings(draft);
    if ("errors" in result) {
      setErrors(result.errors);
      const first = Object.keys(result.errors)[0];
      const control = first ? form.current?.elements.namedItem(first) : null;
      if (control instanceof HTMLElement) control.focus();
      return;
    }
    sending.current = true;
    setBusy(true);
    setFailure("");
    try {
      onSaved(await saveBillingAccount(accountId, account.id, billingAccountBody(account, result.value)));
    } catch (error) {
      setFailure(billingError(error, "No se pudo guardar la facturación. Intenta de nuevo."));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <form ref={form} className={styles.form} onSubmit={event => void submit(event)} noValidate aria-label="Configuración de facturación">
      <div className={local.fields}>
        <Select
          ref={dueDayTrigger} portalContainer={dueDayPortal}
          name="due_day" label="Día de vencimiento" required disabled={busy}
          value={draft.dueDay} options={dueDayOptions} error={errors.dueDay}
          description="Día del mes en que vence la factura."
          onValueChange={value => change({ dueDay: value }, "dueDay")}
        />
        <Input
          name="grace_days" label="Días de gracia" inputMode="numeric" autoComplete="off" maxLength={2} required disabled={busy}
          value={draft.graceDays} error={errors.graceDays}
          description={`Días entre el vencimiento y la suspensión. Predeterminado: ${defaultGraceDays}.`}
          onChange={event => change({ graceDays: event.target.value }, "graceDays")}
        />
        <div className={local.wide}>
          <Input
            name="reminder_days_before_due" label="Recordatorios (días antes del vencimiento)" inputMode="numeric"
            autoComplete="off" disabled={busy} value={draft.reminderDays} error={errors.reminderDays}
            description="Números del 1 al 30 separados por coma, por ejemplo 15, 7, 2. Déjalo vacío para no enviar recordatorios."
            onChange={event => change({ reminderDays: event.target.value }, "reminderDays")}
          />
        </div>
        <div className={local.wide}>
          <Input
            name="billing_contact_email" label="Correo de facturación" type="email" autoComplete="off"
            maxLength={254} disabled={busy} value={draft.contactEmail} error={errors.contactEmail}
            description="Opcional. Recibe copia de los avisos de cobro."
            onChange={event => change({ contactEmail: event.target.value }, "contactEmail")}
          />
        </div>
      </div>
      {failure && <p className={styles.error} role="alert">{failure}</p>}
      <div className={styles.actions}>
        <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>Cancelar</Button>
        <Button type="submit" loading={busy} disabled={busy}>Guardar facturación</Button>
      </div>
    </form>
  );
}

function BillingSkeleton() {
  return <div className={local.skeleton} aria-busy="true">
    <span className={local.srOnly} role="status">Cargando configuración de facturación…</span>
    <div className={local.fields} aria-hidden="true">
      <span className={local.bar} />
      <span className={local.bar} />
      <span className={`${local.bar} ${local.wide}`} />
      <span className={`${local.bar} ${local.wide}`} />
    </div>
  </div>;
}

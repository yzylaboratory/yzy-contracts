import { useCallback, useId, useRef, useState, type Ref } from "react";
import { Button } from "@/components/arc/button/button";
import { Input } from "@/components/arc/input/input";
import { Select } from "@/components/arc/select/select";
import { resolveDisbursementCheque, type ChequeInputKey, type DisbursementCheque } from "./disbursement-authorization";
import styles from "./disbursement-cheque-fields.module.css";

const recipientOptions = [
  { value: "dealer", label: "Dealer" },
  { value: "persona", label: "Persona física" },
];

export function DisbursementChequeFields({ clientName, draft, onChange, errors, busy, prefix = "", recipientTrigger, portalContainer }: {
  clientName: string;
  draft: DisbursementCheque;
  onChange: (key: ChequeInputKey, value: string) => void;
  errors?: Record<string, string>;
  busy?: boolean;
  prefix?: string;
  recipientTrigger?: Ref<HTMLButtonElement>;
  portalContainer?: HTMLElement | null;
}) {
  const selectId = useId();
  const dealer = draft.cheque_entrega_tipo === "dealer";

  function input(key: ChequeInputKey, label: string, inputMode?: "numeric", maxLength = 1000) {
    return <Input label={label} name={prefix + key} autoComplete="off" disabled={busy}
      inputMode={inputMode} maxLength={maxLength} value={draft[key] ?? ""} error={errors?.[prefix + key]}
      onChange={event => onChange(key, event.target.value)} required />;
  }

  return <fieldset className={styles.chequeFields}>
    <legend>Datos del cheque</legend>
    <div className={styles.grid}>
      <Input label="Cheque a nombre de" name={prefix + "cheque_beneficiario"} autoComplete="off"
        disabled={busy} maxLength={1000} value={draft.cheque_beneficiario ?? clientName}
        error={errors?.[prefix + "cheque_beneficiario"]} onChange={event => onChange("cheque_beneficiario", event.target.value)} />
      <Select id={selectId} ref={recipientTrigger} label="Entregar cheque a" name={prefix + "cheque_entrega_tipo"}
        portalContainer={portalContainer} options={recipientOptions} value={draft.cheque_entrega_tipo ?? ""}
        placeholder="Selecciona el receptor" disabled={busy} error={errors?.[prefix + "cheque_entrega_tipo"]} required
        onValueChange={value => {
          onChange("cheque_entrega_tipo", value);
          onChange("cheque_entrega_identificacion", "");
        }} />
      {draft.cheque_entrega_tipo && <>
        {input("cheque_entrega_nombre", dealer ? "Razón social del dealer" : "Nombre de la persona")}
        {input("cheque_entrega_identificacion", dealer ? "RNC del dealer" : "Cédula de la persona", "numeric", dealer ? 11 : 13)}
      </>}
      {dealer && <>
        {input("cheque_entrega_representante", "Nombre del representante")}
        {input("cheque_entrega_representante_cedula", "Cédula del representante", "numeric", 13)}
      </>}
    </div>
  </fieldset>;
}

export function DisbursementChequePrompt({ clientName, initial, onSubmit, onCancel, cancelLabel }: {
  clientName: string;
  initial?: DisbursementCheque;
  onSubmit: (cheque: DisbursementCheque) => void;
  onCancel: () => void;
  cancelLabel: string;
}) {
  const [draft, setDraft] = useState<DisbursementCheque>(initial ?? {});
  const [validated, setValidated] = useState(false);
  const [portalContainer, setPortalContainer] = useState<HTMLDialogElement | null>(null);
  const formRef = useCallback((form: HTMLFormElement | null) => {
    setPortalContainer(form?.closest("dialog") ?? null);
  }, []);
  const recipientTrigger = useRef<HTMLButtonElement>(null);
  const { issues } = resolveDisbursementCheque(clientName, draft);
  const errors = validated ? Object.fromEntries(issues.map(issue => [issue.key, issue.message])) : {};

  return <form ref={formRef} className={styles.prompt} noValidate onSubmit={event => {
    event.preventDefault();
    const first = issues[0];
    if (!first) { onSubmit(draft); return; }
    setValidated(true);
    const input = first.key === "cheque_entrega_tipo" ? recipientTrigger.current : event.currentTarget.elements.namedItem(first.key);
    if (input instanceof HTMLElement) input.focus();
  }}>
    <DisbursementChequeFields clientName={clientName} draft={draft} errors={errors}
      recipientTrigger={recipientTrigger} portalContainer={portalContainer}
      onChange={(key, value) => setDraft(current => ({ ...current, [key]: value }))} />
    <div className={styles.actions}>
      <Button type="button" variant="secondary" onClick={onCancel}>{cancelLabel}</Button>
      <Button type="submit">Continuar</Button>
    </div>
  </form>;
}

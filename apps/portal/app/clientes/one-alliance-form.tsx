"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { downloadBlob } from "@/app/contratos/document-export";
import { Button } from "@/components/arc/button/button";
import { Input } from "@/components/arc/input/input";
import { Select } from "@/components/arc/select/select";
import { isActiveAccount } from "@/lib/api";
import type { Client } from "./clients-api";
import { expedienteDownloadFilename } from "./expediente-document-label";
import { oneAllianceClientValues, oneAllianceErrors, oneAllianceFieldVisible, oneAllianceSections, type OneAllianceValues } from "./one-alliance-fields";
import styles from "./clients.module.css";

export function OneAllianceForm({ client, accountId }: { client: Client; accountId: string }) {
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const pending = useRef(false);
  const [values, setValues] = useState(() => oneAllianceClientValues(client));
  const [errors, setErrors] = useState<OneAllianceValues>({});
  const [message, setMessage] = useState("");
  const [downloaded, setDownloaded] = useState(false);
  const [generating, setGenerating] = useState(false);

  function showErrors(next: OneAllianceValues) {
    setErrors(next);
    const first = Object.keys(next)[0];
    if (first) document.getElementById(`${id}-${first}`)?.focus();
  }

  function change(key: string, value: string) {
    setValues(current => ({ ...current, [key]: value }));
    setErrors(current => {
      const next = { ...current };
      delete next[key];
      return next;
    });
    setDownloaded(false);
  }

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    setMessage("");
    setDownloaded(false);
    const validation = oneAllianceErrors(values);
    showErrors(validation);
    if (Object.keys(validation).length) return;
    pending.current = true;
    setGenerating(true);
    try {
      const { fillOneAlliancePdf, oneAllianceTemplateUrl, OneAllianceFieldError } = await import("./one-alliance-pdf");
      const response = await fetch(oneAllianceTemplateUrl);
      if (!response.ok) throw new Error("Template unavailable");
      const template = await response.arrayBuffer();
      let pdf: Uint8Array;
      try {
        pdf = await fillOneAlliancePdf(template, values);
      } catch (error) {
        if (!(error instanceof OneAllianceFieldError)) throw error;
        if (form.current) {
          setGenerating(false);
          requestAnimationFrame(() => showErrors({ [error.field]: error.message }));
        }
        return;
      }
      if (await isActiveAccount(accountId) && form.current) {
        downloadBlob(new Blob([new Uint8Array(pdf)], { type: "application/pdf" }),
          expedienteDownloadFilename("Formulario de conocimiento · One Alliance", "pdf", client.name));
        setDownloaded(true);
      }
    } catch {
      if (form.current) setMessage("No se pudo generar el PDF. Intenta de nuevo.");
    } finally {
      pending.current = false;
      if (form.current) setGenerating(false);
    }
  }

  return (
    <form ref={form} className={styles.stack} onSubmit={generate} noValidate>
      <p className={styles.muted}>Verifica los datos precargados y completa los campos pendientes. Las firmas se añaden en el PDF.</p>
      {oneAllianceSections.map(({ title, fields }) => (
        <fieldset key={title} className={`${styles.formFields} ${styles.alignTop}`} disabled={generating}>
          <legend>{title}</legend>
          {fields.filter(field => oneAllianceFieldVisible(field, values)).map(field => {
            const props = { id: `${id}-${field.id}`, name: field.id, label: field.label, value: values[field.id] ?? "", error: errors[field.id] };
            return field.kind === "choice"
              ? <Select key={field.id} {...props} required placeholder="Selecciona una opción…"
                  options={field.options.map(([label]) => ({ value: label, label }))} onValueChange={value => change(field.id, value)} />
              : <Input key={field.id} {...props} required type={field.kind} maxLength={1000} autoComplete="off"
                  min={field.kind === "date" ? "0001-01-01" : undefined} max={field.kind === "date" ? "9999-12-31" : undefined}
                  onChange={event => change(field.id, event.target.value)} />;
          })}
        </fieldset>
      ))}
      {message && <p className={styles.failure} role="alert">{message}</p>}
      {downloaded && <p role="status">PDF generado.</p>}
      <div className={styles.actions}>
        <Button type="submit" loading={generating}>{generating ? "Generando PDF…" : "Generar PDF"}</Button>
      </div>
    </form>
  );
}

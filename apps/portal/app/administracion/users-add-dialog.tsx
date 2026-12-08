"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/arc/button/button";
import { Input } from "@/components/arc/input/input";
import { adminErrorMessage, createAdminUser, type AdminUser } from "./admin-api";
import styles from "./admin.module.css";

type Props = {
  accountId: string;
  onClose: () => void;
  onCreated: (user: AdminUser) => void;
};

export function UsersAddDialog({ accountId, onClose, onCreated }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const emailRef = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);

  useEffect(() => {
    const dialog = ref.current;
    const trigger = document.activeElement;
    dialog?.showModal();
    emailRef.current?.focus();
    return () => {
      dialog?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || busy) return;
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      const created = await createAdminUser(accountId, { email: email.trim(), name: name.trim() || null, enabled });
      onCreated(created);
      onClose();
    } catch (failure) {
      setError(adminErrorMessage(failure));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <dialog
      className={styles.dialog}
      ref={ref}
      aria-labelledby={heading}
      onCancel={event => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <h2 id={heading}>Agregar usuario</h2>
      <form className={styles.form} onSubmit={event => void submit(event)}>
        <p className={styles.hint}>
          El acceso habilitado cubre todas las empresas activas. Para su primer inicio de sesión, la persona debe entrar con Google usando el correo registrado.
        </p>
        <Input
          ref={emailRef}
          label="Correo"
          name="email"
          type="email"
          autoComplete="email"
          required
          maxLength={254}
          value={email}
          onChange={event => setEmail(event.target.value)}
          disabled={busy}
        />
        <Input
          label="Nombre (opcional)"
          name="name"
          type="text"
          autoComplete="name"
          maxLength={200}
          value={name}
          onChange={event => setName(event.target.value)}
          disabled={busy}
        />
        <label className={styles.checkbox}>
          <input
            type="checkbox"
            checked={enabled}
            disabled={busy}
            onChange={event => setEnabled(event.target.checked)}
          />
          Habilitar acceso
        </label>
        {error ? <p className={styles.error} role="alert">{error}</p> : null}
        <div className={styles.actions}>
          <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" loading={busy}>Agregar</Button>
        </div>
      </form>
    </dialog>
  );
}

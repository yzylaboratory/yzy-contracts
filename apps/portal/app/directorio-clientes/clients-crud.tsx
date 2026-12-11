"use client";

import Link from "next/link";
import { Eye, FileText, FolderPlus, Pencil, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { AdminPagination } from "@/app/administracion/admin-pagination";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { Input } from "@/components/arc/input/input";
import { useToastStack } from "@/components/arc/toast-stack/toast-stack";
import { ExpandingButtonGroup } from "@/components/arc/expanding-button-group/expanding-button-group";
import { CaseApplicationSummary } from "@/components/case-application/case-application";
import { LoadingContent } from "@/components/loading/loading-ui";
import { PortalShell } from "@/components/portal-shell/portal-shell";
import { usePortalAccess } from "@/lib/portal-access";
import { ClientEditor } from "../clientes/client-editor";
import { displayClientIdentity, displayClientPhone } from "../clientes/client-masks";
import { clientScope, directoryLocations, useClientDirectoryRevision } from "../clientes/client-navigation";
import { clientDirectoryGenerateHref, clientDirectoryHref, clientDirectoryRecordHref, newClientExpedienteHref } from "../clientes/client-paths";
import { ClientIndividualDocuments } from "./client-individual-documents";
import { clientErrorMessage, deleteClient, getClient, listClients, type Client, type ClientPage } from "../clientes/clients-api";
import { ClientRowsSkeleton } from "../clientes/clients-skeleton";
import { useUnsavedChanges } from "../clientes/use-unsaved-changes";
import styles from "../clientes/clients.module.css";
import { ProspectsPanel } from "./prospects-panel";

const pageSize = 10;
const newClientTitleId = "client-directory-new-title";
const editClientTitleId = "client-directory-edit-title";

export function ClientsCrudDirectory({ page, creating }: { page?: number; creating: boolean }) {
  const { state, activeCompany } = usePortalAccess();
  const identity = state.kind === "ready" && state.identity.role === "member" && state.identity.access === "active" ? state.identity : null;
  const accountId = identity?.id;
  return <DirectoryView key={accountId ?? "signed-out"} accountId={accountId} companyId={activeCompany?.id} page={page} creating={creating} />;
}

function DirectoryView({ accountId, companyId, page, creating }: { accountId?: string; companyId?: string; page?: number; creating: boolean }) {
  const changes = useUnsavedChanges();
  const [creatingClient, setCreatingClient] = useState(() => Boolean(creating && accountId));
  const title = creatingClient ? "Nuevo cliente" : "Clientes";

  return (
    <PortalShell
      currentPage="/directorio-clientes"
      title={title}
      titleId={creatingClient ? newClientTitleId : undefined}
      description={creatingClient ? undefined : "Directorio global de clientes para tu cuenta."}
      confirmNavigation={changes.confirmNavigation}
      backLink={creatingClient ? {
        href: clientDirectoryHref(),
        label: "Volver atrás",
        onSelect: () => setCreatingClient(false),
      } : undefined}
    >
      {accountId && (
        <ClientCrudList
          accountId={accountId}
          companyId={companyId}
          requestedPage={page}
          creatingClient={creatingClient}
          setCreatingClient={setCreatingClient}
          changes={changes}
        />
      )}
    </PortalShell>
  );
}

function ClientCrudList({ accountId, companyId, requestedPage, creatingClient, setCreatingClient, changes }: {
  accountId: string;
  companyId?: string;
  requestedPage?: number;
  creatingClient: boolean;
  setCreatingClient: (creating: boolean) => void;
  changes: ReturnType<typeof useUnsavedChanges>;
}) {
  const router = useRouter();
  const { toast } = useToastStack();
  const scope = clientScope(accountId);
  const locationScope = `${scope}:crud`;
  const [initialLocation] = useState(() => directoryLocations.get(locationScope));
  const page = requestedPage ?? initialLocation?.page ?? 1;
  const [search, setSearch] = useState(initialLocation?.search ?? "");
  const [attempt, setAttempt] = useState(0);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [result, setResult] = useState<{ key: string; data: ClientPage } | { key: string; message: string }>();
  const addButton = useRef<HTMLButtonElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const resettingPage = useRef(false);
  const revision = useClientDirectoryRevision(scope);
  const key = JSON.stringify([page, search, attempt, revision]);
  const current = result?.key === key ? result : undefined;

  useEffect(() => {
    if (resettingPage.current && page !== 1) return;
    resettingPage.current = false;
    const controller = new AbortController();
    directoryLocations.set(locationScope, { page, search });
    listClients(accountId, { page, perPage: pageSize, search }, controller.signal)
      .then(data => {
        if (controller.signal.aborted) return;
        const lastPage = Math.max(1, Math.ceil(data.total / data.per_page));
        if (page > lastPage) {
          router.replace(clientDirectoryHref(lastPage), { scroll: false });
          return;
        }
        setResult({ key, data });
      })
      .catch(error => {
        if (!controller.signal.aborted) {
          setResult({ key, message: clientErrorMessage(error, "No se pudieron cargar los clientes.") });
        }
      });
    return () => controller.abort();
  }, [accountId, key, locationScope, page, router, search]);

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextSearch = searchField.current?.value.trim() ?? "";
    directoryLocations.set(locationScope, { page: 1, search: nextSearch });
    setSearch(nextSearch);
    if (page !== 1) {
      resettingPage.current = true;
      router.replace(clientDirectoryHref(1), { scroll: false });
    }
  }

  async function remove(client: Client) {
    if (deleting || !window.confirm(`¿Eliminar el cliente “${client.name}”? Esta acción no se puede deshacer.`)) return;
    setDeleting(client.id);
    try {
      await deleteClient(accountId, client.id);
      toast({ type: "success", title: "Cliente eliminado", description: client.name });
      setAttempt(value => value + 1);
    } catch (error) {
      toast({
        type: "error",
        title: "No se pudo eliminar el cliente",
        description: clientErrorMessage(error, "No se pudo eliminar el cliente. Vuelve a intentarlo."),
      });
    } finally {
      setDeleting(null);
    }
  }

  if (creatingClient) {
    return (
      <ClientEditor
        accountId={accountId}
        pageTitleId={newClientTitleId}
        onDirty={changes.setDirty}
        onBack={() => {
          setCreatingClient(false);
          requestAnimationFrame(() => addButton.current?.focus());
        }}
        onSaved={client => {
          setCreatingClient(false);
          toast({ type: "success", title: client.is_draft ? "Borrador guardado" : "Cliente guardado", description: client.name });
          router.push(clientDirectoryRecordHref(client.id));
        }}
      />
    );
  }

  return (
    <>
    <ProspectsPanel key={companyId ?? "no-company"} accountId={accountId} companyId={companyId} search={search} />
    <section className={styles.panel} aria-labelledby="client-crud-list-title">
      <div className={styles.header}>
        <h2 id="client-crud-list-title">Listado de clientes</h2>
        <Button type="button" ref={addButton} onClick={() => setCreatingClient(true)}>Nuevo cliente</Button>
      </div>
      <form className={styles.search} onSubmit={submitSearch}>
        <Input ref={searchField} name="search" type="search" label="Buscar clientes"
          placeholder="Nombre o cédula…" defaultValue={search} autoComplete="off" maxLength={200} />
        <Button type="submit" variant="secondary">Buscar</Button>
      </form>
      {!current ? <LoadingContent label="Cargando clientes…"><ClientRowsSkeleton withActions /></LoadingContent> : "message" in current ? (
        <div className={styles.header}>
          <p className={styles.failure} role="alert">{current.message}</p>
          <Button type="button" variant="secondary" onClick={() => setAttempt(value => value + 1)}>Reintentar</Button>
        </div>
      ) : (
        <>
          {current.data.items.length > 0 ? (
            <ul className={styles.rows} role="list">
              {current.data.items.map(client => (
                <ClientCrudRow
                  key={client.id}
                  client={client}
                  disableDelete={deleting !== null}
                  onDelete={() => remove(client)}
                />
              ))}
            </ul>
          ) : (
            <p className={styles.muted} role="status">
              {search ? "No hay clientes que coincidan con la búsqueda." : "Aún no hay clientes registrados."}
            </p>
          )}
          {current.data.total > 0 && (
            <AdminPagination
              page={page}
              perPage={current.data.per_page}
              total={current.data.total}
              label="Páginas de clientes"
              onPage={nextPage => {
                directoryLocations.set(locationScope, { page: nextPage, search });
                router.push(clientDirectoryHref(nextPage), { scroll: false });
              }}
            />
          )}
        </>
      )}
    </section>
    </>
  );
}

function ClientCrudRow({ client, disableDelete, onDelete }: {
  client: Client;
  disableDelete: boolean;
  onDelete: () => Promise<void>;
}) {
  const router = useRouter();
  const record = clientDirectoryRecordHref(client.id);
  return (
    <li className={styles.directoryRow}>
      <div className={styles.directoryIdentity}>
        <div className={styles.actions}>
          <strong>{client.name}</strong>
          {client.is_draft && <Badge size="sm">Borrador</Badge>}
        </div>
        {client.identity && <span translate="no">{displayClientIdentity(client.identity)}</span>}
        {client.phone && <span className={styles.muted}>{client.phone}</span>}
      </div>
      <ExpandingButtonGroup size="sm" label={`Acciones para ${client.name}`} defaultExpanded={client.is_draft ? "edit" : "view"} items={[
        { id: "case", label: "Expediente", icon: <FolderPlus />, onSelect: () => router.push(newClientExpedienteHref(client.id)) },
        { id: "document", label: "Documento", icon: <FileText />, onSelect: () => router.push(clientDirectoryGenerateHref(client.id)) },
        { id: "view", label: "Ver cliente", icon: <Eye />, onSelect: () => router.push(record) },
        { id: "edit", label: "Editar", icon: <Pencil />, onSelect: () => router.push(clientDirectoryRecordHref(client.id, true)) },
        { id: "delete", label: "Eliminar", icon: <Trash2 />, tone: "danger", disabled: disableDelete, onSelect: onDelete },
      ]} />
    </li>
  );
}

export function ClientsCrudRecord({ clientId, editing }: { clientId: string; editing: boolean }) {
  const { state } = usePortalAccess();
  const identity = state.kind === "ready" && state.identity.role === "member" && state.identity.access === "active" ? state.identity : null;
  const accountId = identity?.id;
  return <RecordView key={`${accountId ?? "signed-out"}:${clientId}`} accountId={accountId} clientId={clientId} editing={editing} />;
}

function RecordView({ accountId, clientId, editing }: { accountId?: string; clientId: string; editing: boolean }) {
  const router = useRouter();
  const { toast } = useToastStack();
  const changes = useUnsavedChanges();
  const [attempt, setAttempt] = useState(0);
  const [client, setClient] = useState<Client>();
  const [failure, setFailure] = useState<string>();

  useEffect(() => {
    if (!accountId) return;
    const controller = new AbortController();
    getClient(accountId, clientId, controller.signal)
      .then(data => {
        if (!controller.signal.aborted) setClient(data);
      })
      .catch(error => {
        if (!controller.signal.aborted) {
          setFailure(clientErrorMessage(error, "No se pudo cargar el cliente."));
        }
      });
    return () => controller.abort();
  }, [accountId, attempt, clientId]);

  const title = client?.name ?? "Cliente";

  return (
    <PortalShell
      currentPage="/directorio-clientes"
      title={title}
      titleId={client && editing ? editClientTitleId : undefined}
      confirmNavigation={editing ? changes.confirmNavigation : undefined}
      backLink={{ href: clientDirectoryHref(), label: "Volver al directorio" }}
    >
      {!accountId ? null : failure ? (
        <div className={styles.header}>
          <p className={styles.failure} role="alert">{failure}</p>
          <Button type="button" variant="secondary" onClick={() => { setFailure(undefined); setAttempt(value => value + 1); }}>Reintentar</Button>
        </div>
      ) : !client ? (
        <LoadingContent label="Cargando cliente…"><ClientRowsSkeleton /></LoadingContent>
      ) : editing ? (
        <ClientEditor
          accountId={accountId}
          client={client}
          pageTitleId={editClientTitleId}
          onDirty={changes.setDirty}
          onCancel={() => {
            router.push(clientDirectoryHref());
            return true;
          }}
          onSaved={saved => {
            setClient(saved);
            toast({ type: "success", title: saved.is_draft ? "Borrador guardado" : "Cliente actualizado", description: saved.name });
            router.replace(clientDirectoryRecordHref(saved.id));
          }}
        />
      ) : (
        <>
          <ClientDetails client={client} />
          <ClientIndividualDocuments accountId={accountId} clientId={client.id} clientName={client.name} />
        </>
      )}
    </PortalShell>
  );
}

function ClientDetails({ client }: { client: Client }) {
  const fields = [
    ["Cédula", displayClientIdentity(client.identity ?? "")],
    ["Teléfono", displayClientPhone(client.phone ?? "")],
    ["Correo electrónico", client.email],
    ["Dirección", client.address],
    ["Origen de los ingresos", client.income_source],
  ];
  return (
    <section className={styles.panel} aria-labelledby="client-details-title">
      <div className={styles.header}>
        <h2 id="client-details-title">Datos del cliente</h2>
        {client.is_draft && <div className={styles.actions}>
          <Badge size="sm">Borrador</Badge>
          <Link className={styles.directoryAction} href={clientDirectoryRecordHref(client.id, true)}>Completar datos</Link>
        </div>}
      </div>
      <dl className={`${styles.sectionFields} ${styles.summary}`}>
        {fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || "—"}</dd></div>)}
      </dl>
      {client.profile && <CaseApplicationSummary data={client.profile} />}
    </section>
  );
}

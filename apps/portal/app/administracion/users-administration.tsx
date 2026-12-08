"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/arc/button/button";
import { Input } from "@/components/arc/input/input";
import { Select } from "@/components/arc/select/select";
import { LoadingContent } from "@/components/loading/loading-ui";
import { ApiError } from "@/lib/api";
import { useToastStack } from "@/components/arc/toast-stack/toast-stack";
import {
  adminErrorMessage,
  getAdminUsers,
  setRegistrationAccess,
  setUserAccess,
  setUserBilling,
  userStatuses,
  type AdminUser,
  type AdminUsersPage,
  type UserStatus,
} from "./admin-api";
import { AdminPagination } from "./admin-pagination";
import { UsersAddDialog } from "./users-add-dialog";
import { UsersAdministrationRow, usersAdministrationRowKey } from "./users-administration-row";
import { UsersTableSkeleton } from "./users-table-skeleton";
import styles from "./admin.module.css";

type UsersRequest = { query: string; status: UserStatus | ""; page: number };
type UsersResult = { request: UsersRequest; data: AdminUsersPage } | { request: UsersRequest; error: string };

const usersPerPage = 10;
const statusOptions = [
  { value: "all", label: "Todos" },
  { value: "pending", label: userStatuses.pending },
  { value: "active", label: userStatuses.active },
  { value: "suspended", label: userStatuses.suspended },
];

export function UsersAdministration({ accountId }: { accountId: string }) {
  const { toast } = useToastStack();
  const [request, setRequest] = useState<UsersRequest>({ query: "", status: "", page: 1 });
  const [result, setResult] = useState<UsersResult | null>(null);
  const [searchText, setSearchText] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const current = result?.request === request ? result : null;
  const data = current && "data" in current ? current.data : null;
  const items = data?.items;
  const lastData = result && "data" in result && result.request.query === request.query && result.request.status === request.status
    ? result.data
    : null;

  useEffect(() => {
    const controller = new AbortController();
    getAdminUsers(accountId, request.query, request.status, controller.signal, { page: request.page, perPage: usersPerPage })
      .then(data => {
        if (controller.signal.aborted) return;
        const lastPage = Math.max(1, Math.ceil(data.total / data.per_page));
        if (request.page > lastPage) {
          setRequest(current => current === request ? { ...request, page: lastPage } : current);
          return;
        }
        setResult({ request, data });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setResult({ request, error: adminErrorMessage(error) });
      });
    return () => controller.abort();
  }, [accountId, request]);

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = String(new FormData(event.currentTarget).get("query") ?? "").trim();
    setRequest(current => ({ ...current, query, page: 1 }));
  }

  function refresh() {
    setRequest(current => ({ ...current }));
  }

  function onUserCreated(user: AdminUser) {
    setSearchText(user.email);
    setRequest({ query: user.email, status: "", page: 1 });
    toast({
      type: "success",
      title: user.status === "active" ? "Usuario agregado con acceso" : "Usuario agregado",
      description: user.name ?? user.email,
    });
  }

  async function changeAccess(user: AdminUser, enabled: boolean) {
    setBusyKey(usersAdministrationRowKey(user));
    try {
      if (user.id) {
        await setUserAccess(accountId, user.id, enabled);
      } else {
        await setRegistrationAccess(accountId, user.email, enabled);
      }
      refresh();
      toast({ type: "success", title: enabled ? "Acceso habilitado" : "Acceso deshabilitado", description: user.name ?? user.email });
    } catch (error) {
      if (!user.id && error instanceof ApiError && error.code === "ACCESS_USER_NOT_FOUND") {
        refresh();
        toast({ type: "error", title: "El registro cambió", description: "Comprueba la fila actualizada e intenta de nuevo." });
      } else {
        toast({ type: "error", title: "No se pudo cambiar el acceso", description: adminErrorMessage(error) });
      }
    } finally {
      setBusyKey(null);
    }
  }

  async function changeBilling(user: AdminUser & { id: string }, managesBilling: boolean) {
    setBusyKey(user.id);
    try {
      await setUserBilling(accountId, user.id, managesBilling);
      refresh();
      toast({
        type: "success",
        title: managesBilling ? "Responsable de facturación asignado" : "Responsable de facturación retirado",
        description: user.name ?? user.email,
      });
    } catch (error) {
      toast({ type: "error", title: "No se pudo cambiar la facturación", description: adminErrorMessage(error) });
    } finally {
      setBusyKey(null);
    }
  }

  const listLoading = !current;
  const listBusy = busyKey !== null;

  return (
    <section className={styles.panel} aria-labelledby="users-title">
      <div className={styles.header}>
        <h2 id="users-title">Acceso de usuarios</h2>
        <div className={styles.actions}>
          <Button type="button" variant="primary" aria-haspopup="dialog" disabled={listBusy} onClick={() => setAddOpen(true)}>
            Agregar usuario
          </Button>
          <Button type="button" variant="secondary" loading={listLoading} disabled={listBusy} onClick={refresh}>Actualizar</Button>
        </div>
      </div>
      <p className={styles.hint}>
        Agrega personas por correo y habilita su acceso a todas las empresas activas. También aparecen aquí al iniciar sesión. Marca quiénes son responsables de facturación cuando ya tengan cuenta vinculada.
      </p>
      <form className={styles.filters} role="search" aria-label="Usuarios" onSubmit={search}>
        <Input
          label="Buscar por nombre o correo"
          name="query"
          type="search"
          maxLength={254}
          autoComplete="off"
          spellCheck={false}
          value={searchText}
          onChange={event => setSearchText(event.target.value)}
        />
        <Select label="Estado" value={request.status || "all"} options={statusOptions}
          onValueChange={value => setRequest(current => ({ ...current, status: value === "all" ? "" : value as UserStatus, page: 1 }))} />
        <Button type="submit" variant="secondary">Buscar</Button>
      </form>
      {listLoading && (
        <LoadingContent label="Cargando usuarios…">
          <UsersTableSkeleton />
        </LoadingContent>
      )}
      {current && "error" in current && (
        <div className={styles.retry}>
          <p className={styles.error} role="alert">{current.error}</p>
          <Button type="button" variant="secondary" onClick={refresh}>Reintentar</Button>
        </div>
      )}
      {items && (items.length ? (
        <div className={styles.tableScroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">Usuario</th>
                <th scope="col">Estado</th>
                <th scope="col">Registro</th>
                <th scope="col">Facturación</th>
                <th scope="col">Acceso</th>
              </tr>
            </thead>
            <tbody>
              {items.map(user => (
                <UsersAdministrationRow
                  key={usersAdministrationRowKey(user)}
                  user={user}
                  listBusy={listBusy}
                  rowBusy={busyKey === usersAdministrationRowKey(user)}
                  onToggleAccess={(row, enabled) => void changeAccess(row, enabled)}
                  onToggleBilling={(row, billing) => void changeBilling(row, billing)}
                />
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className={styles.hint} role="status">{request.query || request.status ? "No se encontraron usuarios." : "No hay usuarios registrados todavía."}</p>
      ))}
      {lastData && (
        <AdminPagination page={data?.page ?? lastData.page} perPage={lastData.per_page} total={lastData.total}
          onPage={page => setRequest(current => ({ ...current, page }))} label="Paginación de usuarios" disabled={!current} />
      )}
      {addOpen ? (
        <UsersAddDialog
          accountId={accountId}
          onClose={() => setAddOpen(false)}
          onCreated={onUserCreated}
        />
      ) : null}
    </section>
  );
}

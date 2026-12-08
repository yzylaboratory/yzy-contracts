import { Button } from "@/components/arc/button/button";
import { userStatuses, type AdminUser } from "./admin-api";
import styles from "./admin.module.css";

const dateFormat = new Intl.DateTimeFormat("es-DO", { dateStyle: "medium" });

export function UsersAdministrationRow({
  user,
  listBusy,
  rowBusy,
  onToggleAccess,
  onToggleBilling,
}: {
  user: AdminUser;
  listBusy: boolean;
  rowBusy: boolean;
  onToggleAccess: (user: AdminUser, enabled: boolean) => void;
  onToggleBilling: (user: AdminUser & { id: string }, managesBilling: boolean) => void;
}) {
  const { id } = user;
  const enabled = user.status === "active";
  const awaitingSignIn = id === null && user.registered;

  return (
    <tr>
      <th scope="row">
        <strong>{user.name ?? user.email}</strong>
        {user.name ? <span className={styles.delivery}>{user.email}</span> : null}
        {awaitingSignIn && <span className={styles.delivery}>Sin iniciar sesión</span>}
      </th>
      <td><span className={styles.status}>{userStatuses[user.status]}</span></td>
      <td>{dateFormat.format(new Date(user.created_at))}</td>
      <td>
        {id ? (
          <label className={styles.checkbox}>
            <input
              type="checkbox"
              checked={user.manages_billing}
              disabled={listBusy || !enabled}
              aria-label={`Responsable de facturación: ${user.name ?? user.email}`}
              onChange={event => onToggleBilling({ ...user, id }, event.target.checked)}
            />
            Responsable
          </label>
        ) : <span className={styles.hint}>Sin cuenta vinculada</span>}
      </td>
      <td>
        {id || awaitingSignIn ? (
          <Button
            type="button"
            size="sm"
            variant={enabled ? "secondary" : "primary"}
            loading={rowBusy}
            disabled={listBusy && !rowBusy}
            aria-label={`${enabled ? "Deshabilitar" : "Habilitar"} acceso de ${user.name ?? user.email}`}
            onClick={() => onToggleAccess(user, !enabled)}
          >
            {enabled ? "Deshabilitar" : "Habilitar"}
          </Button>
        ) : <span className={styles.hint}>Sin cuenta</span>}
      </td>
    </tr>
  );
}

export function usersAdministrationRowKey(user: AdminUser): string {
  return user.id ?? user.email;
}

import { LoadingBlock } from "@/components/loading/loading-ui";
import styles from "./admin.module.css";

const rows = [0, 1, 2, 3, 4];

export function UsersTableSkeleton() {
  return (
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
          {rows.map(row => (
            <tr key={row}>
              <th scope="row"><LoadingBlock width="70%" height={18} /></th>
              <td><LoadingBlock width={88} height={24} /></td>
              <td><LoadingBlock width={100} height={14} /></td>
              <td><LoadingBlock width={120} height={18} /></td>
              <td><LoadingBlock width={96} height={32} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
import { LoadingBlock, PortalLoading } from "@/components/loading/loading-ui";
import styles from "@/app/clientes/clients.module.css";

export default function ClientIndividualDocumentLoading() {
  return (
    <PortalLoading currentPage="/directorio-clientes" title="Generar documento" label="Cargando opciones de documento…">
      <div className={styles.panel}>
        <LoadingBlock width={220} height={22} />
        <LoadingBlock width={260} height={40} />
        <LoadingBlock width="100%" height={64} />
      </div>
    </PortalLoading>
  );
}

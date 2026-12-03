import type { Metadata } from "next";
import { ClientsCrudRecord } from "../clients-crud";

export const metadata: Metadata = { title: "Cliente | YZY Contracts" };

export default async function ClientRecordPage({ params, searchParams }: PageProps<"/directorio-clientes/[id]">) {
  const [{ id }, { editar }] = await Promise.all([params, searchParams]);
  return <ClientsCrudRecord clientId={id} editing={editar === "1"} />;
}
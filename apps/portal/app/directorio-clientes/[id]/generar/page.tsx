import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { clientDirectoryHref, isRecordId } from "@/app/clientes/client-paths";
import { ClientIndividualDocumentGeneration } from "../../client-individual-document-generation";

export const metadata: Metadata = { title: "Generar documento | YZY Contracts" };

export default async function ClientIndividualDocumentPage({ params }: PageProps<"/directorio-clientes/[id]/generar">) {
  const { id } = await params;
  if (!isRecordId(id)) redirect(clientDirectoryHref());
  return <ClientIndividualDocumentGeneration clientId={id} />;
}
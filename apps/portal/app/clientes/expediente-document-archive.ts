type ArchiveDocument = () => Promise<{ filename: string; blob: Blob }>;

function availableFilename(filename: string, used: Set<string>) {
  const safe = filename.replace(/[\\/:*?"<>|\p{Cc}]/gu, "_").normalize("NFC");
  const extension = safe.match(/\.(?:docx|pdf)$/i)?.[0] ?? "";
  const base = (extension ? safe.slice(0, -extension.length) : safe).replace(/^[.\s]+|[.\s]+$/g, "") || "documento";
  let candidate = base + extension;
  for (let copy = 2; used.has(candidate.toLowerCase()); copy++) {
    candidate = `${base} (${copy})${extension}`;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

export async function expedienteDocumentArchive(documents: readonly ArchiveDocument[], signal: AbortSignal) {
  const { Zip, ZipPassThrough } = await import("fflate");
  const chunks: BlobPart[] = [];
  const filenames = new Set<string>();
  const archive = new Zip((error, chunk) => {
    if (error) throw error;
    chunks.push(new Uint8Array(chunk));
  });
  try {
    for (const load of documents) {
      signal.throwIfAborted();
      const { filename, blob } = await load();
      const bytes = new Uint8Array(await blob.arrayBuffer());
      signal.throwIfAborted();
      const entry = new ZipPassThrough(availableFilename(filename, filenames));
      archive.add(entry);
      entry.push(bytes, true);
    }
    archive.end();
    return new Blob(chunks, { type: "application/zip" });
  } catch (error) {
    archive.terminate();
    throw error;
  }
}

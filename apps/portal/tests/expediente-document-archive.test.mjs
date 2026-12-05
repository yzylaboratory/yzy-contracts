import assert from "node:assert/strict";
import test from "node:test";
import { unzipSync } from "fflate";
import { expedienteDocumentArchive } from "../app/clientes/expediente-document-archive.ts";

test("archives the selected files with unique, flat names and preserves their bytes", async () => {
  const files = [
    ["Carta/saldo.pdf", "primer PDF"],
    ["carta_saldo.pdf", "segundo PDF"],
    ["Solicitud de préstamo.docx", "Word"],
  ];
  const blob = await expedienteDocumentArchive(files.map(([filename, content]) => async () => ({
    filename,
    blob: new Blob([content]),
  })), new AbortController().signal);

  assert.equal(blob.type, "application/zip");
  const entries = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  assert.deepEqual(Object.fromEntries(Object.entries(entries).map(([name, bytes]) => [
    name, new TextDecoder().decode(bytes),
  ])), {
    "Carta_saldo.pdf": "primer PDF",
    "carta_saldo (2).pdf": "segundo PDF",
    "Solicitud de préstamo.docx": "Word",
  });
});

test("a failed attachment stops the archive instead of silently omitting the file", async () => {
  const fail = new Error("Attachment unavailable");
  await assert.rejects(expedienteDocumentArchive([
    async () => ({ filename: "Primero.pdf", blob: new Blob(["PDF"]) }),
    async () => { throw fail; },
  ], new AbortController().signal), fail);
});

test("does not load more files after leaving the expediente", async () => {
  const controller = new AbortController();
  const next = test.mock.fn(() => Promise.resolve({ filename: "Otro.pdf", blob: new Blob(["PDF"]) }));
  await assert.rejects(expedienteDocumentArchive([
    async () => {
      controller.abort();
      return { filename: "Primero.pdf", blob: new Blob(["PDF"]) };
    },
    next,
  ], controller.signal), { name: "AbortError" });
  assert.equal(next.mock.callCount(), 0);
});

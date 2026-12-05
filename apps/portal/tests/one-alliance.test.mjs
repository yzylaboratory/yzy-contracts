import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import test from "node:test";
import { PDFDocument } from "pdf-lib";

registerHooks({
  resolve(specifier, context, nextResolve) {
    try { return nextResolve(specifier, context); }
    catch (error) {
      if (error.code !== "ERR_MODULE_NOT_FOUND" || !specifier.startsWith(".")) throw error;
      return nextResolve(`${specifier}.ts`, context);
    }
  },
});
const { oneAllianceExpedienteHref } = await import("../app/clientes/client-paths.ts");
const { oneAllianceClientValues, oneAllianceErrors } = await import("../app/clientes/one-alliance-fields.ts");
const { fillOneAlliancePdf } = await import("../app/clientes/one-alliance-pdf.ts");

const client = {
  name: "María Ejemplo García", identity: "001-0000000-1", phone: "809-555-0100",
  address: "Calle de Prueba 12", email: "maria@example.test",
  profile: {
    nationality: "Dominicana", employer: "Empresa Sintética", position: "Analista",
    work_address: "Calle del Trabajo 25", work_phone: "829-555-0134",
    other_income: "0", other_income_source: "No aplica",
  },
};
const supplemental = {
  role: "Asegurado", branch: "Sucursal de prueba", identityExpiry: "2030-12-31",
  sex: "Femenino", birthDate: "1988-02-29", birthCity: "Santiago", birthProvince: "Santiago",
  profession: "Contadora", workCity: "Santiago", workProvince: "Santiago", city: "Santiago",
  province: "Santiago", country: "República Dominicana", mobile: "849-555-0101", sector: "Sector de prueba",
  contact: "Correo electrónico", activity: "Otro", activityOther: "Servicios a empresas",
  incomeRange: "RD$50 mil a RD$100 mil", publicResources: "Sí", publicResourcesDetail: "Detalle sintético",
  publicOffice: "No", publicFamily: "No", insurance: "Otro", insuranceOther: "Ramo de prueba",
  date: "2026-12-05", verifierCode: "PRUEBA-01",
};
const template = () => readFile(new URL("../public/formularios/one-alliance-persona-fisica.pdf", import.meta.url));

test("the One Alliance form opens inside the selected expediente", () => {
  assert.equal(oneAllianceExpedienteHref("cliente", "expediente"),
    "/clientes/cliente/generar?expediente=expediente&formulario=one-alliance");
});

test("ask for missing information without guessing declarations or consent", () => {
  const values = oneAllianceClientValues(client);
  assert.equal(values.identityType, "Cédula");
  assert.equal(values.workAddress, client.profile.work_address);
  assert.equal(values.otherIncome, "0");
  assert.equal(oneAllianceClientValues({ ...client, identity: "PASAPORTE-123" }).identityType, "");
  const missing = oneAllianceErrors(values);
  for (const key of ["mobile", "identityExpiry", "publicResources", "contact", "verifierCode"]) assert.ok(missing[key]);
  for (const key of ["name", "phone", "otherIncome", "publicResourcesDetail"]) assert.equal(missing[key], undefined);
  const required = oneAllianceErrors({ ...values, ...supplemental, publicResourcesDetail: "", insuranceOther: "", date: "2026-02-29" });
  assert.deepEqual(Object.keys(required), ["publicResourcesDetail", "insuranceOther", "date"]);
  assert.deepEqual(oneAllianceErrors({ ...values, ...supplemental }), {});
});

test("the generated PDF keeps the original page size and rejects incomplete or oversized input", async () => {
  const source = await template();
  const values = { ...oneAllianceClientValues(client), ...supplemental };
  await assert.rejects(fillOneAlliancePdf(source, { ...values, branch: "" }), error => error.field === "branch");
  await assert.rejects(fillOneAlliancePdf(source, { ...values, branch: "M".repeat(300) }), error => error.field === "branch");
  const generated = await fillOneAlliancePdf(source, values);
  const [original, filled] = await Promise.all([PDFDocument.load(source), PDFDocument.load(generated)]);
  assert.equal(filled.getPageCount(), 1);
  assert.deepEqual(filled.getPage(0).getSize(), original.getPage(0).getSize());
  assert.equal(filled.getAuthor(), undefined);
});

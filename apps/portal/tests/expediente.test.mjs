import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { unzipSync } from "fflate";

const root = new URL("../", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    const path = specifier.startsWith("@/") ? new URL(specifier.slice(2), root).href : specifier;
    try {
      return nextResolve(path, context);
    } catch (error) {
      if (error.code !== "ERR_MODULE_NOT_FOUND" || !/^(?:\.|file:)/.test(path)) throw error;
      return nextResolve(`${path}.ts`, context);
    }
  },
});

const { DOCUMENT_TYPES, INITIAL_EXPEDIENTE_DOCUMENT_TYPES, INSURANCE_DOCUMENT_TYPES, POST_CLOSING_DOCUMENT_TYPES, getDocumentType, hasDocumentTemplateFields, hasInsuranceCompanyNameInText, initialExpedienteDocumentTypes, isInsuranceCompanyName, isInsuranceDocumentType } =
  await import("../app/contratos/document-catalog.ts");
const { caseVehicleKeys, missingVehicleMessage, expedienteExtraordinaryPayments, extraordinaryPaymentDate, extraordinaryPaymentDates, extraordinaryPaymentValues, isExpedienteField, notarialActDate, resolveExpedienteFields, usesNotarialDocumentStyle, usesUppercaseDocumentData } = await import("../app/contratos/expediente-fields.ts");

process.env.NEXT_PUBLIC_API_URL = "http://127.0.0.1:8080";
process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "synthetic-key";
const { buildCompanySnapshot, buildContractTemplateFields, isInsuranceIssuerField, resolveCompanyAndDerivedValues } = await import("../app/contratos/contract-template-fields.ts");
const { extractSalesCommitment, formatWordTemplateValue, pagareDateRuns, reviewedReferenceValues, wordVehicleIdentifierValue } = await import("../app/contratos/native-document.ts");
const { missingLoanVehicleFields, vehicleWrite } = await import("../app/clientes/vehicle-fields.ts");
const { getClient, listClients, listClientTimeline, listOperations, saveClient, saveOperation } =
  await import("../app/clientes/clients-api.ts");
const { listGeneratedDocuments, saveGeneratedArtifact } = await import("../app/contratos/generated-documents-api.ts");
const { clientHref, clientsHref, expedienteHref, generateFromOperationHref } = await import("../app/clientes/client-paths.ts");
const { displayClientIdentity, displayClientPhone } = await import("../app/clientes/client-masks.ts");
const { supabase } = await import("../lib/supabase.ts");
const { matchDocumentTemplate } = await import("../app/clientes/document-template-match.ts");
const { hasOperationCompanyScope, resolveDocumentTemplate } = await import("../app/clientes/operation-templates.ts");
const {
  companyClauseDefaults,
  companyDraftDefaults,
  companyContractClauseKeys,
  companyFieldGroups,
  companyProfileValue,
  companyWitnessField,
  isCompanyContractClauseField,
} = await import("../app/configuracion/empresas/company-fields.ts");
const { calculateMonthlyPayments, installmentDraft, validateMonthlyPayments } = await import("../app/clientes/monthly-payment-plan.ts");

test("edited installments keep their amounts and dates in both contracts", () => {
  const generated = calculateMonthlyPayments("2027-01-31", 750_000, 3, 30_000_000);
  assert.deepEqual(generated, [
    { date: "2027-02-28", amount_minor: 750_000 },
    { date: "2027-03-31", amount_minor: 750_000 },
    { date: "2027-04-30", amount_minor: 30_750_000 },
  ]);
  const rows = generated.map(installmentDraft);
  rows[0] = { date: "2027-02-25", amount: "8000.25" };
  rows[2] = { date: "2027-04-29", amount: "310000.00" };
  const { plan, total } = validateMonthlyPayments(rows);
  assert.equal(total, 32_550_025);
  const financing = { ...plan, extraordinary_payments: [] };
  const updated = { ...operation, financing };
  const sale = resolveExpedienteFields("venta_condicional", client, updated, {}).values;
  const note = resolveExpedienteFields("pagare_autentico", client, updated, {}).values;
  assert.match(sale.cuotas_intereses_fechas, /25\/02\/2027/);
  assert.match(sale.cuotas_intereses_montos, /8,000\.25/);
  assert.match(note.cuotas_intereses, /VEINTICINCO \(25\) DE FEBRERO DEL AÑO DOS MIL VEINTISIETE \(2027\)/);
  assert.match(note.cuotas_intereses, /8,000\.25/);
  for (const values of [sale, note]) {
    assert.equal(values.fecha_cuota_final_capital, "2027-04-29");
    assert.match(values.cuota_final_capital_monto, /310,000\.00/);
  }
  rows[1] = { date: "2027-02-25", amount: "0" };
  const invalid = validateMonthlyPayments(rows);
  assert.equal(invalid.plan, undefined);
  assert.ok(invalid.errors[1].date);
  assert.ok(invalid.errors[1].amount);
});

test("legacy identification and phone values remain readable without truncation", () => {
  assert.equal(displayClientIdentity("PAS-ABCD"), "PAS-ABCD");
  assert.equal(displayClientIdentity("00000000001"), "000-0000000-1");
  assert.equal(displayClientPhone("+34 000 000 000 ext. 123"), "+34 000 000 000 ext. 123");
  assert.equal(displayClientPhone("18090000000"), "809-000-0000");
});

const client = {
  name: "Cliente Sintético",
  identity: "00000000001",
  address: "Calle de Prueba",
};
const operation = {
  contract_id: "synthetic-contract",
  contract_date: "2024-08-30",
  signature_date: "2024-09-01",
  reference: "PRUEBA-001",
  vehicle: { registration_number: "MAT-DEMO", make: "Marca Demo" },
  financing: {
    interest_installments: [
      { date: "2024-09-30", amount_minor: 1 },
      { date: "2024-10-31", amount_minor: 234_567 },
    ],
    final_principal: { date: "2025-10-31", amount_minor: 5_000_000 },
    extraordinary_payments: [
      { date: "2024-10-31", amount_minor: 111_111 },
      { date: "2025-02-28", amount_minor: 222_222 },
      { date: "2025-06-30", amount_minor: 333_333 },
    ],
  },
};

test("client routes are global and each expediente has its own company, history, and documents", async t => {
  const accountId = "synthetic-admin";
  const companyId = "synthetic-company";
  const clientId = "synthetic-client";
  const operationId = "synthetic-operation";
  t.mock.method(supabase.auth, "getSession", async () => ({
    data: { session: { user: { id: accountId }, access_token: "synthetic-token" } },
  }));
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push([new URL(url).pathname + new URL(url).search, init.method, init.body ? JSON.parse(init.body) : null]);
    return Response.json({ items: [], total: 0 });
  });
  const { signal } = new AbortController();
  await listClients(accountId, { page: 2, perPage: 20, search: "demo" }, signal);
  await getClient(accountId, clientId, signal);
  await saveClient(accountId, undefined, { name: "Cliente Sintético" });
  await saveClient(accountId, undefined, { name: "Cliente Sintético", is_draft: true });
  await saveClient(accountId, clientId, { name: "Cliente Sintético", is_draft: false });
  await listClientTimeline(accountId, clientId, 1, signal);
  await listClientTimeline(accountId, clientId, 2, signal, operationId);
  await listGeneratedDocuments(accountId, { page: 2, perPage: 20, search: "", format: "all", period: "any", operationId }, signal);
  await listOperations(accountId, clientId, signal);
  await saveOperation(accountId, companyId, clientId, undefined, operation);
  await saveOperation(accountId, companyId, clientId, undefined, { vehicle: {} });
  await saveOperation(accountId, companyId, clientId, operationId, { reference: "DEMO" });
  await saveOperation(accountId, companyId, clientId, operationId, { contract_id: null });
  assert.deepEqual(requests, [
    ["/api/v1/clients?page=2&per_page=20&q=demo", "GET", null],
    [`/api/v1/clients/${clientId}`, "GET", null],
    ["/api/v1/clients", "POST", { name: "Cliente Sintético" }],
    ["/api/v1/clients", "POST", { name: "Cliente Sintético", is_draft: true }],
    [`/api/v1/clients/${clientId}`, "PATCH", { name: "Cliente Sintético", is_draft: false }],
    [`/api/v1/clients/${clientId}/timeline?page=1&per_page=20`, "GET", null],
    [`/api/v1/clients/${clientId}/timeline?page=2&per_page=20&operation_id=${operationId}`, "GET", null],
    [`/api/v1/generated-documents?page=2&per_page=20&operation_id=${operationId}`, "GET", null],
    [`/api/v1/clients/${clientId}/operations`, "GET", null],
    [`/api/v1/clients/${clientId}/operations`, "POST", { ...operation, company_id: companyId }],
    [`/api/v1/clients/${clientId}/operations`, "POST", { vehicle: {}, company_id: companyId }],
    [`/api/v1/companies/${companyId}/clients/${clientId}/operations/${operationId}`, "PATCH", { reference: "DEMO" }],
    [`/api/v1/companies/${companyId}/clients/${clientId}/operations/${operationId}`, "PATCH", { contract_id: null }],
  ]);
  assert.equal(clientsHref(2), "/clientes?page=2");
  assert.equal(clientHref(clientId), `/clientes/${clientId}`);
  assert.equal(expedienteHref(clientId, operationId), `/clientes/${clientId}?expediente=${operationId}`);
  const link = new URL(generateFromOperationHref("synthetic-contract", companyId, clientId, operationId, "venta_condicional"), "http://localhost");
  assert.equal(link.searchParams.get("company_id"), companyId);
});

test("the calendar preserves the anchor day after a shorter month", () => {
  assert.equal(extraordinaryPaymentDate("2023-10-31", 1), "2024-02-29");
  assert.equal(extraordinaryPaymentDate("2023-10-31", 2), "2024-06-30");
  assert.equal(extraordinaryPaymentDate("2023-10-31", 3), "2024-10-31");
  assert.equal(extraordinaryPaymentDate("2024-02-30", 0), undefined);
  assert.equal(extraordinaryPaymentDate("9999-12-31", 1), undefined);
});

test("sale totals use interest plus final principal and keep extraordinary payments separate", () => {
  const { values, issues } = resolveExpedienteFields("venta_condicional", client, operation, {});
  assert.deepEqual(issues, []);
  assert.equal(values.total_financiamiento, "RD$52,345.68");
  assert.equal(values.cliente_cedula, "000-0000000-1");
  assert.ok(values.cliente_nombre);
  assert.ok(values.cliente_direccion_transito);
  assert.equal(values.fecha_contrato, operation.signature_date);
  assert.equal(values.fecha_firma, operation.signature_date);
  assert.match(values.abonos_extraordinarios, /1 de mayo de 2025, RD\$2,222\.22/);
  assert.equal(values.cuotas_intereses_numeros, "1\n2");
  assert.equal(values.cuotas_intereses_fechas, "30/09/2024\n31/10/2024");
  assert.equal(values.cuotas_intereses_montos, "RD$0.01\nRD$2,345.67");
  assert.equal(values.fecha_abono_extraordinario_3, "2025-09-01");
});

test("only a vehicle imported with a bill of lading can be sold without plate or registration", () => {
  const unregistered = { ...operation.vehicle };
  delete unregistered.plate;
  delete unregistered.registration_number;
  const missing = resolveExpedienteFields("venta_condicional", client, { ...operation, vehicle: unregistered }, {});
  assert.deepEqual(missing.issues.map(issue => issue.key), ["vehiculo_matricula"]);
  const imported = { ...operation, vehicle: { ...unregistered, source_document: "bill_of_lading" } };
  assert.deepEqual(resolveExpedienteFields("venta_condicional", client, imported, {}).issues, []);
  const insurance = resolveExpedienteFields("venta_condicional_seguro", client, imported, { insuranceSaleInstallmentMinor: 100 });
  assert.ok(!insurance.issues.some(issue => issue.key === "placa_del_vehiculo"), JSON.stringify(insurance.issues));
});

test("every document generates with a registered vehicle and with one imported by bill of lading", () => {
  const vehicleKeys = [
    "vehiculo_garantia", "vehiculo_descripcion", "vehiculo_tipo", "vehiculo_marca", "vehiculo_modelo", "vehiculo_anio", "vehiculo_ano",
    "vehiculo_color", "vehiculo_matricula", "vehiculo_chasis", "vehiculo_placa", "vehiculo_motor",
    "tipo_del_vehiculo", "marca_del_vehiculo", "modelo_del_vehiculo", "anio_del_vehiculo", "color_del_vehiculo",
    "placa_del_vehiculo", "numero_de_chasis_del_vehiculo", "numero_de_serie_del_motor",
  ];
  const optional = new Set(["vehiculo_tipo", "vehiculo_matricula", "vehiculo_placa", "vehiculo_motor",
    "tipo_del_vehiculo", "placa_del_vehiculo", "numero_de_serie_del_motor"]);
  const imported = { make: "HONDA", model: "CR-V", year: "2021", color: "GRIS", chassis_number: "7FARW1H57ME023296" };
  const scenarios = {
    registration: { ...imported, vehicle_type: "JEEP", plate: "G563979", registration_number: "G563979", engine_number: "071688", source_document: "vehicle_registration" },
    unmarked: { ...imported, vehicle_type: "JEEP", plate: "G563979", engine_number: "071688" },
    bill_of_lading: { ...imported, source_document: "bill_of_lading" },
  };
  const variables = vehicleKeys.map(key => ({ key, occurrences: 1 }));
  for (const { id: type } of DOCUMENT_TYPES) {
    for (const [scenario, vehicle] of Object.entries(scenarios)) {
      const label = `${type} / ${scenario}`;
      const { values, issues } = resolveExpedienteFields(type, client, { ...operation, vehicle }, { insuranceSaleInstallmentMinor: 100 });
      const vehicleIssues = issues.filter(issue => vehicleKeys.includes(issue.key));
      assert.deepEqual(vehicleIssues, [], label);
      const { fields } = buildContractTemplateFields("", variables, type, vehicle);
      const blocked = fields.filter(field => field.required && !values[field.key]?.trim()).map(field => field.key);
      assert.deepEqual(blocked, [], label);
      for (const key of ["marca_del_vehiculo", "numero_de_chasis_del_vehiculo", "vehiculo_garantia"]) assert.ok(values[key], `${label}: ${key}`);
      if (scenario === "bill_of_lading") {
        assert.deepEqual(fields.filter(field => !field.required && vehicleKeys.includes(field.key)).map(field => field.key).sort(), [...optional].sort(), label);
        assert.doesNotMatch(values.vehiculo_garantia, /placa|tipo|motor/i, label);
      } else {
        assert.equal(fields.filter(field => vehicleKeys.includes(field.key)).every(field => field.required), true, label);
      }
    }
  }
  const missing = resolveExpedienteFields("venta_condicional", client, { ...operation, vehicle: imported }, {});
  assert.match(missing.issues.find(issue => issue.key === "vehiculo_matricula").message, /Bill of lading \(importado\)/);
});

test("missing vehicle data points to the case file and to the bill of lading only when it would help", () => {
  assert.ok(["vehiculo_matricula", "vehiculo_motor", "placa_del_vehiculo", "vehiculo_garantia"].every(key => caseVehicleKeys.has(key)));
  assert.equal(
    missingVehicleMessage([{ key: "vehiculo_matricula", label: "Vehículo matrícula" }, { key: "vehiculo_motor", label: "Vehículo motor" }]),
    "Completa en el expediente: Vehículo matrícula, Vehículo motor. Si el vehículo es importado, elige «Bill of lading (importado)» en Documento del vehículo.",
  );
  assert.equal(missingVehicleMessage([{ key: "vehiculo_marca", label: "Vehículo marca" }]), "Completa en el expediente: Vehículo marca.");
});

test("templates make the vehicle type, plate, registration and engine optional only for a bill of lading", () => {
  const keys = ["vehiculo_marca", "vehiculo_tipo", "vehiculo_placa", "vehiculo_matricula", "vehiculo_motor",
    "tipo_del_vehiculo", "placa_del_vehiculo", "numero_de_serie_del_motor"];
  const variables = keys.map(key => ({ key, occurrences: 1 }));
  for (const type of ["venta_condicional", "venta_condicional_seguro", "gps"]) {
    const imported = buildContractTemplateFields("", variables, type, { source_document: "bill_of_lading" });
    assert.deepEqual(imported.fields.filter(field => field.required).map(field => field.key), ["vehiculo_marca"]);
    const registered = buildContractTemplateFields("", variables, type, { source_document: "vehicle_registration" });
    assert.deepEqual(registered.fields.filter(field => field.required).map(field => field.key), keys);
  }
});

test("a bill of lading leaves only the vehicle type, plate and engine optional", () => {
  const vehicle = { make: "HONDA", model: "CR-V", year: "2021", color: "GRAY", chassis_number: "7FARW1H57ME023296" };
  assert.deepEqual(missingLoanVehicleFields(vehicle), ["Tipo de vehículo", "Placa", "Motor o número de serie"]);
  assert.deepEqual(missingLoanVehicleFields({ ...vehicle, source_document: "bill_of_lading" }), []);
  assert.deepEqual(missingLoanVehicleFields({ source_document: "bill_of_lading", make: "HONDA" }), ["Modelo", "Año", "Color", "Chasis"]);
  assert.deepEqual(vehicleWrite({ ...vehicle, plate: " ", source_document: "bill_of_lading" }), { ...vehicle, source_document: "bill_of_lading" });
});

test("invalid calendars and an unsafe sum block generation", () => {
  const financing = {
    ...operation.financing,
    interest_installments: [...operation.financing.interest_installments].reverse(),
    extraordinary_payments: [
      operation.financing.extraordinary_payments[0],
      { date: "2025-03-01", amount_minor: 200 },
    ],
  };
  const badSchedule = resolveExpedienteFields("venta_condicional", client, { ...operation, financing }, {});
  assert.deepEqual(badSchedule.issues.map(issue => issue.key), ["cuotas_intereses", "total_financiamiento"]);
  assert.equal(badSchedule.values.abono_extraordinario_1_monto, "RD$0.00");
  const excessive = {
    ...operation.financing,
    interest_installments: [{ date: "2024-09-30", amount_minor: Number.MAX_SAFE_INTEGER }],
  };
  const badTotal = resolveExpedienteFields("venta_condicional", client, { ...operation, financing: excessive }, {});
  assert.deepEqual(badTotal.issues.map(issue => issue.key), ["total_financiamiento"]);
});

test("the promissory note writes identity and every payment in numbers and words", () => {
  const { values, issues } = resolveExpedienteFields("pagare_autentico", client, operation, {
    salesCommitmentParagraph: "se compromete a pagar las cuotas pactadas",
  });
  // The prose can list different amounts, but the reviewed note requires one repeated amount.
  assert.deepEqual(issues.map(issue => issue.key), ["cuota_intereses_monto", "cuota_intereses_monto_letras"]);
  assert.equal(values.cliente_cedula_letras, "CERO CERO CERO GUION CERO CERO CERO CERO CERO CERO CERO GUION UNO");
  assert.equal(
    resolveExpedienteFields("pagare_autentico", { ...client, identity: "001-1465695-2" }, operation, {
      salesCommitmentParagraph: "se compromete a pagar las cuotas pactadas",
    }).values.cliente_cedula_letras,
    "CERO CERO UNO GUION UN MILLÓN CUATROCIENTOS SESENTA Y CINCO MIL SEISCIENTOS NOVENTA Y CINCO GUION DOS",
  );
  assert.equal(
    resolveExpedienteFields("pagare_autentico", { ...client, identity: "402-0964456-2" }, operation, {
      salesCommitmentParagraph: "se compromete a pagar las cuotas pactadas",
    }).values.cliente_cedula_letras,
    "CUATROCIENTOS DOS GUION CERO NOVECIENTOS SESENTA Y CUATRO MIL CUATROCIENTOS CINCUENTA Y SEIS GUION DOS",
  );
  assert.equal(
    resolveExpedienteFields("pagare_autentico", { ...client, identity: "001-0309071-8" }, operation, {
      salesCommitmentParagraph: "se compromete a pagar las cuotas pactadas",
    }).values.cliente_cedula_letras,
    "CERO CERO UNO GUION CERO TRESCIENTOS NUEVE MIL SETENTA Y UNO GUION OCHO",
  );
  assert.equal(values.cantidad_cuotas, "3");
  assert.equal(values.cantidad_cuotas_letras, "TRES");
  assert.match(values.cuotas_intereses, /CERO PESOS CON 01\/100 CENTAVOS DOMINICANOS \(RD\$0\.01\)/);
  assert.match(values.cuotas_intereses, /DOS MIL TRESCIENTOS CUARENTA Y CINCO PESOS CON 67\/100 CENTAVOS DOMINICANOS \(RD\$2,345\.67\)/);
  assert.match(values.cuota_final_capital, /TREINTA Y UNO \(31\) DE OCTUBRE DEL AÑO DOS MIL VEINTICINCO \(2025\)/);
  assert.match(values.cuota_final_capital, /CINCUENTA MIL PESOS CON 00\/100 CENTAVOS DOMINICANOS \(RD\$50,000\.00\)/);
  assert.equal(values.total_financiamiento_letras, "CINCUENTA Y DOS MIL TRESCIENTOS CUARENTA Y CINCO PESOS CON 68/100 CENTAVOS DOMINICANOS");
});

test("the company profile stores the witness fields used by the promissory note and declaration", () => {
  const group = companyFieldGroups.find(({ label }) => label === "Testigos");
  const markers = ["testigo_richard", "testigo_richard_cedula", "testigo_usuario", "testigo_usuario_cedula", "testigo_usuario_estado_civil", "testigo_usuario_nacionalidad"];
  assert.deepEqual(new Set(group.fields.map(field => field.key)), new Set([
    ...markers.map(marker => companyWitnessField(marker).key),
    "empresa_testigo_usuario_nombre_declaracion",
  ]));
  assert.equal(companyWitnessField("testigo_richard_cedula").identity, true);
  assert.equal(companyWitnessField("testigo_usuario_cedula").identity, true);
  assert.equal(companyWitnessField("testigo_otro"), undefined);
});

test("uniform interest keeps every due date and displays the shared amount once", () => {
  const financing = {
    ...operation.financing,
    interest_installments: operation.financing.interest_installments.map(payment => ({ ...payment, amount_minor: 100 })),
  };
  const { values } = resolveExpedienteFields("pagare_autentico", client, { ...operation, financing }, {});
  assert.equal(
    values.cuotas_intereses,
    "DOS (2) CUOTAS DE UN PESO CON 00/100 CENTAVOS DOMINICANOS (RD$1.00) CADA UNA. VENCIMIENTOS EL TREINTA (30) DE SEPTIEMBRE DEL AÑO DOS MIL VEINTICUATRO (2024) y TREINTA Y UNO (31) DE OCTUBRE DEL AÑO DOS MIL VEINTICUATRO (2024)",
  );
});

test("the balance letter accepts confirmed zero and never derives the balance from the plan", () => {
  const missing = resolveExpedienteFields("carta_saldo", client, operation, {});
  assert.deepEqual(missing.issues.map(issue => issue.key), ["saldo_confirmado", "fecha_saldo"]);
  const { values, issues } = resolveExpedienteFields("carta_saldo", client, operation, {
    confirmedBalanceMinor: 0, balanceDate: "2024-09-02",
  });
  assert.deepEqual(issues, []);
  assert.equal(values.saldo_confirmado, "RD$0.00");
  assert.equal(values.operacion_referencia, "PRUEBA-001");
  assert.equal(values.vehiculo_garantia, "Marca Marca Demo, Matrícula MAT-DEMO");
});

test("the full commitment preserves the original case and internal text and resolves only markers in the range", () => {
  const sale = "Inicio {{ignorado}}. SE COMPROMETE en las fechas pactadas y se compromete a pagar {{cuotas_intereses}} pactadas. Fin";
  assert.equal(
    extractSalesCommitment([sale], { cuotas_intereses: "cuotas sintéticas" }),
    "SE COMPROMETE en las fechas pactadas y se compromete a pagar cuotas sintéticas pactadas",
  );
  assert.throws(() => extractSalesCommitment([sale, sale], {}), /más de una cláusula/);
  assert.throws(() => extractSalesCommitment([sale], {}), /Completa el marcador/);
  assert.throws(() => extractSalesCommitment(["se compromete", "pactadas"], {}), /No se encontró/);
});

test("the insurance issuer match requires the complete legal name and the count can be adjusted", () => {
  assert.equal(isInsuranceCompanyName("Inversiones Martínez Rosario, S. R. L."), true);
  assert.equal(isInsuranceCompanyName("Inversiones Indriago Martínez, SRL"), false);
  assert.equal(isInsuranceCompanyName("Inversiones Martínez Rosarios, SRL"), false);
  assert.equal(hasInsuranceCompanyNameInText("Acto de INVERSIONES MARTINEZ ROSARIO, SRL. Continúa."), true);
  assert.equal(hasInsuranceCompanyNameInText("Acto de XINVERSIONES MARTINEZ ROSARIO, SRL."), false);
  const context = { insuranceCompanyName: "INVERSIONES MARTINEZ ROSARIO, SRL" };
  assert.equal(resolveExpedienteFields("acto_seguro", client, operation, context).values.cantidad_cuotas_seguro, "10");
  const fromExpediente = resolveExpedienteFields("pagare_seguro", client, {
    ...operation,
    financing: { ...operation.financing, insurance_installment_count: 24 },
  }, context);
  assert.deepEqual(fromExpediente.issues, []);
  assert.equal(fromExpediente.values.cantidad_cuotas_seguro, "24");
  assert.equal(fromExpediente.values.cantidad_cuotas_seguro_letras, "VEINTICUATRO");
  const edited = resolveExpedienteFields("pagare_seguro", client, operation, { ...context, insuranceInstallmentCount: 21 });
  assert.deepEqual(edited.issues, []);
  assert.equal(edited.values.cantidad_cuotas_seguro_letras, "VEINTIUNO");
  assert.equal(edited.values.empresa_seguro_nombre, context.insuranceCompanyName);
});

test("the percentage installment starts a calendar month after signing, independently of extraordinary payments", () => {
  const missing = resolveExpedienteFields("venta_condicional", client, { ...operation, signature_date: null }, {});
  assert.equal(missing.values.fecha_ancla_cuota_extraordinaria, "");
  assert.equal(missing.values.fecha_contrato, "");
  assert.ok(missing.issues.some(issue => issue.key === "fecha_firma"));
  assert.ok(!missing.issues.some(issue => issue.key === "fecha_contrato"));
  const receipt = resolveExpedienteFields("entrega_documentos", client, operation, {});
  assert.equal(receipt.values.fecha_contrato, operation.signature_date);
  const { values } = resolveExpedienteFields("venta_condicional", client, operation, {});
  assert.equal(values.fecha_ancla_cuota_extraordinaria, "2024-10-01");
  const leapYear = resolveExpedienteFields("venta_condicional", client, { ...operation, signature_date: "2028-01-31" }, {});
  assert.equal(leapYear.values.fecha_ancla_cuota_extraordinaria, "2028-02-29");
  const nonLeapYear = resolveExpedienteFields("venta_condicional", client, { ...operation, signature_date: "2027-01-31" }, {});
  assert.equal(nonLeapYear.values.fecha_ancla_cuota_extraordinaria, "2027-02-28");
  assert.equal(values.fecha_abono_extraordinario_1, "2025-01-01");
  assert.equal(values.total_financiamiento, missing.values.total_financiamiento);
  assert.equal(extractSalesCommitment([
    "se compromete a pagar desde {{fecha_ancla_cuota_extraordinaria}} las cuotas pactadas",
  ], values), "se compromete a pagar desde 1 de octubre de 2024 las cuotas pactadas");
});

test("the promissory note uses the case signature for both date markers", () => {
  const { values } = resolveExpedienteFields("pagare_autentico", client, operation, {});
  assert.equal(values.fecha_firma, operation.signature_date);
  assert.equal(values.fecha_contrato, operation.signature_date);

  const missing = resolveExpedienteFields("pagare_autentico", client, { ...operation, signature_date: null }, {});
  assert.equal(missing.values.fecha_firma, "");
  assert.equal(missing.values.fecha_contrato, "");
  assert.ok(missing.issues.some(issue => issue.key === "fecha_firma"));
});

test("extraordinary installments use the signing day every four months before the final installment", () => {
  assert.deepEqual(extraordinaryPaymentDates("2027-10-31", "2029-02-28"), ["2028-02-29", "2028-06-30", "2028-10-31"]);
  assert.deepEqual(extraordinaryPaymentDates("2027-10-31", "2028-02-29"), []);
  assert.deepEqual(extraordinaryPaymentDates(null, "2029-02-28"), []);
  const values = extraordinaryPaymentValues([{ date: "2028-02-29", amount_minor: 0 }, { date: "2028-06-30", amount_minor: 123_456 }]);
  assert.equal(values.fecha_abono_extraordinario_1, "2028-02-29");
  assert.equal(values.abono_extraordinario_1_monto, "RD$0.00");
  assert.match(values.abonos_extraordinarios, /30 de junio de 2028, RD\$1,234\.56/);
});

test("extraordinary payments default to two and preserve added or funded legacy rows", () => {
  const signature_date = "2027-10-31";
  const financing = {
    final_principal: { date: "2029-10-31", amount_minor: 25_000_000 },
    extraordinary_from_signature: true,
    extraordinary_payments: extraordinaryPaymentDates(signature_date, "2029-10-31")
      .map(date => ({ date, amount_minor: 0 })),
  };
  assert.equal(expedienteExtraordinaryPayments({ signature_date, financing }).length, 2);
  assert.equal(expedienteExtraordinaryPayments({ signature_date, financing: { ...financing, extraordinary_payment_count: 3 } }).length, 3);
  financing.extraordinary_payments[3].amount_minor = 250_000;
  assert.equal(expedienteExtraordinaryPayments({ signature_date, financing }).at(-1).amount_minor, 250_000);
});

test("both documents use case amounts, including the amounts substituted into the Pagaré clause", () => {
  const signed = {
    ...operation, signature_date: "2027-10-31",
    financing: {
      ...operation.financing,
      final_principal: { date: "2028-10-31", amount_minor: 5_000_000 },
      extraordinary_from_signature: true,
      extraordinary_payments: [
        { date: "2028-02-29", amount_minor: 1_234_500 },
        { date: "2028-06-30", amount_minor: 2_500_000 },
      ],
    },
  };
  const sale = resolveExpedienteFields("venta_condicional", client, signed, {}).values;
  const clause = extractSalesCommitment([
    "Se compromete a abonar {{abono_extraordinario_1_monto}} el {{fecha_abono_extraordinario_1}} y {{abono_extraordinario_2_monto}} el {{fecha_abono_extraordinario_2}}, según las cuotas pactadas.",
  ], sale);
  const note = resolveExpedienteFields("pagare_autentico", client, signed, { salesCommitmentParagraph: clause }).values;
  for (const index of [1, 2]) {
    const key = `abono_extraordinario_${index}_monto`;
    assert.equal(note[key], sale[key]);
    assert.ok(note.parrafo_compromiso_pago.includes(sale[key]));
  }
  assert.match(note.parrafo_compromiso_pago, /29 de febrero de 2028/);
  assert.match(note.parrafo_compromiso_pago, /30 de junio de 2028/);
});

test("conditional sales resolve legal identity data from the client profile", () => {
  const { values } = resolveExpedienteFields("venta_condicional", { ...client, profile: {
    treatment: " Señor ", nationality: "DOMINICANA", marital_status: "SOLTERO",
  } }, operation, {});
  assert.equal(values.cliente_tratamiento, "Señor");
  assert.equal(values.cliente_nacionalidad, "dominicana");
  assert.equal(values.cliente_estado_civil, "soltero");
});

test("the insurance act uses explicit rows, aligned Word columns, and an exact total", () => {
  const context = {
    insuranceCompanyName: "INVERSIONES MARTINEZ ROSARIO, SRL", insuranceInstallmentCount: 2,
    insuranceInstallments: [
      { date: "2024-11-10", amount_minor: 1000 },
      { date: "2025-01-24", amount_minor: 2501 },
    ],
  };
  const { values, issues } = resolveExpedienteFields("acto_seguro", client, operation, context);
  assert.deepEqual(issues, []);
  for (const [key, expected] of Object.entries({
    cuotas_seguro_numeros: "1\n2",
    cuotas_seguro_fechas: "10/11/2024\n24/01/2025",
    cuotas_seguro_montos: "RD$10.00\nRD$25.01",
  })) {
    assert.equal(values[key], expected);
    assert.equal(formatWordTemplateValue({ key, label: key, kind: "text", required: true }, values[key]), expected);
  }
  assert.equal(values.monto_total_seguro, "RD$35.01");
  assert.equal(values.monto_total_seguro_letras, "TREINTA Y CINCO PESOS CON 01/100 CENTAVOS DOMINICANOS");
  assert.equal(hasDocumentTemplateFields("acto_seguro", getDocumentType("acto_seguro").requiredFields.filter(key => key !== "cuotas_seguro_montos")), false);
  const note = resolveExpedienteFields("pagare_seguro", client, operation, context);
  assert.equal(note.values.cuotas_seguro_fechas, undefined);
  assert.deepEqual(note.issues, []);

  const missingRegisteredAmount = resolveExpedienteFields("acto_seguro", client, operation, {
    insuranceCompanyName: "INVERSIONES MARTINEZ ROSARIO, SRL",
  });
  assert.deepEqual(missingRegisteredAmount.issues.map(issue => issue.key), ["monto_de_cada_cuota"]);
  assert.equal(missingRegisteredAmount.values.monto_total_seguro, undefined);

  const registeredAct = resolveExpedienteFields("acto_seguro", client, {
    ...operation,
    signature_date: "2028-01-31",
    insurance_installment_minor: 750050,
  }, {
    insuranceCompanyName: "INVERSIONES MARTINEZ ROSARIO, SRL",
  });
  assert.deepEqual(registeredAct.issues, []);
  assert.equal(registeredAct.values.cantidad_cuotas_seguro, "10");
  assert.equal(registeredAct.values.cantidad_cuotas_seguro_letras, "DIEZ");
  assert.equal(registeredAct.values.cuotas_seguro_numeros, "1\n2\n3\n4\n5\n6\n7\n8\n9\n10");
  assert.match(registeredAct.values.cuotas_seguro_fechas, /^29\/02\/2028\n31\/03\/2028/);
  assert.match(registeredAct.values.cuotas_seguro_fechas, /\n30\/11\/2028$/);
  assert.equal(registeredAct.values.cuotas_seguro_montos, Array(10).fill("RD$7,500.50").join("\n"));
  assert.equal(registeredAct.values.monto_total_seguro, "RD$75,005.00");
  assert.equal(registeredAct.values.monto_total_seguro_letras, "SETENTA Y CINCO MIL CINCO PESOS CON 00/100 CENTAVOS DOMINICANOS");
});

test("company contract clauses keep the model defaults for the seller company", () => {
  assert.deepEqual([...companyContractClauseKeys], [
    "empresa_mora_diaria_porcentaje",
    "empresa_hora_limite_pago",
    "empresa_dias_gracia",
    "empresa_porcentaje_uso_rescision",
    "empresa_ciudad_tribunal",
    "empresa_periodo_revision_tasa_meses",
    "empresa_dias_aviso_revision_tasa",
  ]);
  for (const key of companyContractClauseKeys) {
    assert.equal(isCompanyContractClauseField(key), true);
    assert.equal(companyProfileValue({}, key), companyClauseDefaults[key]);
  }
  assert.equal(companyProfileValue({ empresa_mora_diaria_porcentaje: "4%" }, "empresa_mora_diaria_porcentaje"), "4%");
  assert.equal(isCompanyContractClauseField("empresa_rnc"), false);
  assert.equal(isCompanyContractClauseField("hora_limite_para_el_pago"), true);
  assert.equal(companyProfileValue({ empresa_hora_limite_pago: "5:00 p. m." }, "hora_limite_para_el_pago"), "5:00 p. m.");
  assert.equal(companyProfileValue({}, "porcentaje_de_mora_diaria_sobre_la_cuota"), "6%");
  assert.equal(companyProfileValue({}, "porcentaje_por_uso_del_vehiculo_al_rescindir"), "5%");
  const financing = companyFieldGroups.find(group => group.label === "Financiamiento");
  const other = companyFieldGroups.find(group => group.label === "Otros datos");
  assert.deepEqual(financing.fields.map(field => field.key), ["empresa_mora_diaria_porcentaje"]);
  assert.deepEqual(other.fields.map(field => field.key), [
    "empresa_hora_limite_pago",
    "empresa_dias_gracia",
    "empresa_porcentaje_uso_rescision",
    "empresa_ciudad_tribunal",
    "empresa_periodo_revision_tasa_meses",
    "empresa_dias_aviso_revision_tasa",
  ]);
});

test("new company profiles start with shared clauses and witnesses and need their own creditor identity", () => {
  assert.equal(companyDraftDefaults.empresa_direccion, undefined);
  assert.equal(Object.keys(companyDraftDefaults).some(key => key.startsWith("empresa_representante_")), false);
  assert.equal(companyDraftDefaults.empresa_notario_nombre, companyClauseDefaults.empresa_notario_nombre);
  assert.equal(companyDraftDefaults.empresa_testigo_usuario, companyClauseDefaults.empresa_testigo_usuario);
  for (const key of companyContractClauseKeys) assert.equal(companyDraftDefaults[key], companyClauseDefaults[key]);
});

test("existing and future companies select the same catalog contract ahead of local or remembered copies", () => {
  const type = "venta_condicional";
  const official = { id: "official", catalog_key: type, company_id: null, shared_company_ids: null };
  const local = { id: "local", company_id: "existing" };
  const shared = { id: "shared", company_id: null, shared_company_ids: ["existing"] };
  const privateContract = { id: "private", company_id: null };
  const keys = getDocumentType(type).requiredFields;
  assert.equal(matchDocumentTemplate(type, "Modelo común", keys, type), "matching");
  assert.equal(matchDocumentTemplate(type, "Venta condicional", keys, "pagare_seguro"), undefined);
  const previousWindow = globalThis.window;
  globalThis.window = { localStorage: { getItem: () => local.id } };
  try {
    for (const companyId of ["existing", "future"]) {
      const candidates = [local, shared, official, privateContract].filter(c => hasOperationCompanyScope(c, companyId));
      assert.deepEqual(candidates.map(c => c.id), companyId === "existing" ? ["local", "shared", "official"] : ["official"]);
      assert.equal(resolveDocumentTemplate({ matching: candidates, compatible: [] }, "member", companyId, type).contract.id, official.id);
    }
    assert.equal(resolveDocumentTemplate({ matching: [local, shared], compatible: [] }, "member", "existing", type).contract.id, local.id);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test("the insurance sale selects its own template and uses the signature and insurance amount", () => {
  const type = "venta_condicional_seguro";
  const keys = getDocumentType(type).requiredFields;
  assert.equal(matchDocumentTemplate(type, "Venta condicional de vehículo con financiamiento de seguro", keys), "matching");
  assert.equal(matchDocumentTemplate("venta_condicional", "Venta condicional de vehículo con financiamiento de seguro", keys), undefined);
  assert.equal(matchDocumentTemplate(type, "Venta condicional", keys), undefined);
  const signed = { ...operation, signature_date: "2028-01-31", vehicle: { ...operation.vehicle, plate: "PLACA-TEST" } };
  const missingAmount = resolveExpedienteFields(type, client, signed, {
    insuranceCompanyName: "Inversiones Martínez Rosario SRL",
  });
  assert.deepEqual(missingAmount.issues.map(issue => issue.key), ["monto_de_cada_cuota"]);
  assert.equal(missingAmount.values.monto_de_cada_cuota, undefined);

  const savedAmount = resolveExpedienteFields(type, client, { ...signed, insurance_installment_minor: 750050 }, {
    insuranceCompanyName: "Inversiones Martínez Rosario SRL",
  });
  assert.deepEqual(savedAmount.issues, []);
  assert.equal(savedAmount.values.monto_de_cada_cuota, "RD$7,500.50");
  assert.equal(savedAmount.values.monto_total_financiado, "RD$75,005.00");

  const { values } = resolveExpedienteFields(type, client, { ...signed, insurance_installment_minor: 750050 }, {
    insuranceCompanyName: "Inversiones Martínez Rosario SRL",
    insuranceCompanyValues: { empresa_razon_social: "Inversiones Martínez Rosario SRL", empresa_rnc: "000000000" },
    insuranceSaleInstallmentMinor: 919800,
  });
  assert.equal(values.fecha_de_firma, "2028-01-31");
  assert.equal(values.nombre_completo_del_cliente, "Cliente Sintético");
  assert.equal(values.cedula_del_cliente, "000-0000000-1");
  assert.equal(values.domicilio_del_cliente, "CALLE DE PRUEBA");
  assert.equal(values.empresa_razon_social, "INVERSIONES MARTÍNEZ ROSARIO SRL");
  assert.equal(values.empresa_nombre, "INVERSIONES MARTÍNEZ ROSARIO SRL");
  assert.equal(values.empresa_seguro_nombre, "INVERSIONES MARTÍNEZ ROSARIO SRL");
  assert.equal(values.emisor_seguro_nombre, "INVERSIONES MARTÍNEZ ROSARIO SRL");
  assert.equal(values.fecha_de_vencimiento_de_la_cuota_1, "2028-02-29");
  assert.equal(values.fecha_de_vencimiento_de_la_cuota_2, "2028-03-31");
  assert.equal(values.fecha_de_vencimiento_de_la_cuota_10, "2028-11-30");
  assert.equal(values.placa_del_vehiculo, "PLACA-TEST");
  assert.equal(values.monto_de_cada_cuota, "RD$9,198.00");
  assert.equal(values.monto_total_financiado, "RD$91,980.00");
  assert.equal(values.empresa_rnc, "000000000");
});

test("the insurance act reports the first incomplete row and blocks unsafe totals", () => {
  const context = {
    insuranceCompanyName: "INVERSIONES MARTINEZ ROSARIO, SRL", insuranceInstallmentCount: 2,
  };
  const incomplete = resolveExpedienteFields("acto_seguro", client, operation, {
    ...context, insuranceInstallments: [{ date: "2024-11-10", amount_minor: 1000 }, { date: "2025-02-30", amount_minor: 0 }],
  });
  assert.deepEqual(incomplete.issues.map(issue => issue.key), ["cuota_seguro_2_fecha", "cuota_seguro_2_monto"]);
  assert.equal(incomplete.values.monto_total_seguro, undefined);
  const overflow = resolveExpedienteFields("acto_seguro", client, operation, {
    ...context, insuranceInstallments: [{ date: "2024-11-10", amount_minor: Number.MAX_SAFE_INTEGER }, { date: "2025-01-10", amount_minor: 1 }],
  });
  assert.deepEqual(overflow.issues.map(issue => issue.key), ["monto_total_seguro"]);
  assert.equal(overflow.values.monto_total_seguro, undefined);
});

test("the downloadable demonstration Word files contain all required markers", () => {
  for (const [type, name] of [["carta_saldo", "carta-saldo"], ["entrega_documentos", "entrega-documentos"]]) {
    const archive = unzipSync(readFileSync(new URL(`public/plantillas-demo/${name}.docx`, root)));
    const xml = new TextDecoder().decode(archive["word/document.xml"]);
    assert.match(xml, /MODELO DE DEMOSTRACIÓN/);
    const keys = Array.from(xml.matchAll(/\{\{([a-z_]+)\}\}/g), match => match[1]);
    assert.ok(hasDocumentTemplateFields(type, keys));
  }
  assert.equal(DOCUMENT_TYPES.length, 19);
  assert.equal(getDocumentType("desembolso"), undefined);
});

test("initial expediente generation excludes post-closing document types and omits insurance types when insurancePaid is true", () => {
  assert.deepEqual([...POST_CLOSING_DOCUMENT_TYPES], [
    "entrega_vehiculo_fines_saldo",
    "entrega_documentos",
    "carta_saldo",
  ]);
  assert.deepEqual([...INSURANCE_DOCUMENT_TYPES], [
    "venta_condicional_seguro",
    "acto_seguro",
    "pagare_seguro",
    "acuerdo_seguro",
    "autorizacion_asegurar_vehiculo",
  ]);
  assert.equal(INITIAL_EXPEDIENTE_DOCUMENT_TYPES.length, 15);
  assert.equal(INITIAL_EXPEDIENTE_DOCUMENT_TYPES.includes("venta_condicional_seguro"), false);
  assert.equal(getDocumentType("acto_seguro").label, "CONTRATO DE VENTA CONDICIONAL DE MUEBLES (SEGURO)");
  for (const excluded of POST_CLOSING_DOCUMENT_TYPES) {
    assert.equal(INITIAL_EXPEDIENTE_DOCUMENT_TYPES.includes(excluded), false);
  }
  const combined = new Set([...INITIAL_EXPEDIENTE_DOCUMENT_TYPES, ...POST_CLOSING_DOCUMENT_TYPES]);
  assert.equal(combined.size, DOCUMENT_TYPES.length - 1);

  assert.deepEqual(initialExpedienteDocumentTypes({ insurancePaid: false }), [...INITIAL_EXPEDIENTE_DOCUMENT_TYPES]);
  const paidTypes = initialExpedienteDocumentTypes({ insurancePaid: true });
  assert.equal(paidTypes.length, 11);
  for (const excluded of INSURANCE_DOCUMENT_TYPES) {
    assert.equal(isInsuranceDocumentType(excluded), true);
    assert.equal(paidTypes.includes(excluded), false);
  }
  assert.deepEqual(paidTypes, [
    "venta_condicional",
    "pagare_autentico",
    "entrega_voluntaria",
    "declaracion_jurada",
    "gps",
    "autorizacion_data",
    "autorizacion_desembolso",
    "designacion_cuenta",
    "carta_oposicion",
    "levantamiento_oposicion",
    "entrega_vehiculo",
  ]);
});

test("insurance promissory note resolves installment amounts, totals, due dates, and issuer representative", () => {
  const signed = { ...operation, signature_date: "2028-01-31", insurance_installment_minor: 500_025 };
  const resolved = resolveExpedienteFields("pagare_seguro", client, signed, {
    insuranceCompanyName: "INVERSIONES MARTINEZ ROSARIO, SRL",
    insuranceInstallmentCount: 4,
    insuranceCompanyValues: {
      empresa_representante_nombre: "Representante Seguro Demo",
    },
  });
  assert.deepEqual(resolved.issues, []);
  assert.equal(resolved.values.monto_cuota_seguro, "RD$5,000.25");
  assert.equal(resolved.values.monto_cuota_seguro_letras, "CINCO MIL PESOS CON 25/100 CENTAVOS DOMINICANOS");
  assert.equal(resolved.values.monto_total_seguro, "RD$20,001.00");
  assert.equal(resolved.values.monto_total_seguro_letras, "VEINTE MIL UN PESOS CON 00/100 CENTAVOS DOMINICANOS");
  assert.equal(resolved.values.fecha_primera_cuota_seguro, "2028-02-29");
  assert.equal(resolved.values.fecha_ultima_cuota_seguro, "2028-05-31");
  assert.equal(resolved.values.representante_seguro_nombre, "Representante Seguro Demo");

  assert.equal(isExpedienteField("monto_cuota_seguro", "pagare_seguro"), true);
  assert.equal(isExpedienteField("fecha_primera_cuota_seguro", "pagare_seguro"), true);
  assert.equal(isExpedienteField("monto_cuota_seguro", "venta_condicional"), false);
  assert.equal(isInsuranceIssuerField("representante_seguro_nombre"), true);

  const templateFields = [
    { key: "representante_seguro_nombre", label: "Representante del seguro", kind: "text", required: true },
    { key: "monto_cuota_seguro", label: "Monto cuota seguro", kind: "text", required: true },
  ];
  const merged = resolveCompanyAndDerivedValues(
    templateFields,
    { values: { empresa_representante_nombre: "Empresa Vendedora Demo" } },
    resolved.values,
    key => isExpedienteField(key, "pagare_seguro") || isInsuranceIssuerField(key),
  );
  assert.equal(merged.representante_seguro_nombre, "Representante Seguro Demo");
  assert.equal(merged.monto_cuota_seguro, "RD$5,000.25");
});

test("guided tour copy adapts across intake sub-stages and pre-generated expediente documents", async () => {
  const { tourCopy } = await import("../components/product-tour/tour-steps.ts");
  const placeholder = /** @type {HTMLElement} */ ({});

  const step2 = tourCopy("operation-form", { "operation-form": placeholder });
  assert.match(step2.title, /solicitud de préstamo/i);
  assert.match(step2.description, /fecha de firma/i);
  assert.match(step2.description, /cuotas del seguro/i);

  const step3 = tourCopy("operation-form", { "operation-form": placeholder, "operation-plan": placeholder });
  assert.match(step3.title, /plan de pagos/i);
  assert.match(step3.description, /abonos extraordinarios/i);

  const step4 = tourCopy("operation-form", { "operation-form": placeholder, "operation-review": placeholder });
  assert.match(step4.title, /Revisa y emite/i);
  assert.match(step4.description, /generar automáticamente/i);

  const readyDocs = tourCopy("prepare", { "document-prepare": placeholder, "expediente-documents-ready": placeholder });
  assert.equal(readyDocs.target, "document-prepare");
  assert.match(readyDocs.description, /ya están listos/i);
  assert.equal(readyDocs.next?.step, "done");
});

test("payment plan masks RD$ currency values and parses typed and settled amounts", async () => {
  const { formatMoneyInput, parseAmountMinor } = await import("../app/clientes/amount-input.ts");
  assert.equal(formatMoneyInput(2_000_050), "RD$20,000.50");
  assert.equal(formatMoneyInput(0), "RD$0.00");
  assert.equal(parseAmountMinor("RD$20,000"), 2_000_000);
  assert.equal(parseAmountMinor("RD$20,000."), 2_000_000);
  assert.equal(parseAmountMinor("RD$20,000.5"), 2_000_050);
  assert.equal(parseAmountMinor("RD$20,000.50"), 2_000_050);
  assert.equal(parseAmountMinor("8000,25"), 800_025);
  assert.equal(parseAmountMinor("RD$"), undefined);

  const generated = calculateMonthlyPayments("2027-01-31", 2_000_000, 2, 10_000_000);
  const rows = generated.map(installmentDraft);
  assert.deepEqual(rows.map(row => row.amount), ["RD$20,000.00", "RD$120,000.00"]);
  assert.equal(validateMonthlyPayments(rows).total, 14_000_000);
});

test("vehicle plate resolves conditional sale without requiring registration_number", () => {
  const plateOnlyOperation = {
    ...operation,
    vehicle: {
      vehicle_type: "Automóvil privado",
      make: "Audi",
      model: "Q3",
      year: "2026",
      color: "Azul",
      plate: "A123456",
      chassis_number: "CHS-01",
      engine_number: "V4",
    },
  };
  const sale = resolveExpedienteFields("venta_condicional", client, plateOnlyOperation, {});
  assert.deepEqual(sale.issues, []);
  assert.equal(sale.values.vehiculo_placa, "A123456");
  assert.equal(sale.values.vehiculo_matricula, "A123456");
  assert.equal(sale.values.placa_del_vehiculo, "A123456");
  assert.doesNotMatch(sale.values.vehiculo_garantia, /Matrícula/);
  assert.match(sale.values.vehiculo_garantia, /Placa A123456/);
  assert.equal(
    hasDocumentTemplateFields("venta_condicional", [
      "vehiculo_placa", "fecha_contrato", "fecha_firma",
      "cuotas_intereses", "cuota_final_capital", "abonos_extraordinarios", "total_financiamiento",
    ]),
    true,
  );
});

test("vehicle delivery receipts uppercase vehicle details and do not require operation reference or contract date", () => {
  for (const type of ["entrega_vehiculo", "entrega_vehiculo_fines_saldo", "autorizacion_asegurar_vehiculo"]) {
    const resolved = resolveExpedienteFields(type, client, operation, {});
    assert.deepEqual(resolved.issues, []);
    assert.equal(resolved.values.vehiculo_garantia, "MARCA MARCA DEMO, MATRÍCULA MAT-DEMO");
    assert.equal(resolved.values.vehiculo_descripcion, "MARCA MARCA DEMO, MATRÍCULA MAT-DEMO");
    assert.equal(resolved.values.vehiculo_marca, "MARCA DEMO");
  }
  assert.equal(
    hasDocumentTemplateFields("entrega_vehiculo", ["cliente_nombre", "cliente_cedula", "vehiculo_garantia", "fecha_firma"]),
    true,
  );
  assert.equal(
    hasDocumentTemplateFields("entrega_vehiculo_fines_saldo", ["cliente_nombre", "cliente_cedula", "vehiculo_garantia", "fecha_firma"]),
    true,
  );
  assert.equal(
    hasDocumentTemplateFields("entrega_documentos", ["cliente_nombre", "cliente_cedula", "vehiculo_garantia", "fecha_firma"]),
    false,
  );
});

test("data authorization and GPS uppercase name, address and vehicle like the notarial models", () => {
  for (const type of ["autorizacion_data", "gps"]) {
    const resolved = resolveExpedienteFields(type, client, operation, {});
    assert.deepEqual(resolved.issues, []);
    assert.equal(resolved.values.cliente_nombre, "CLIENTE SINTÉTICO");
    assert.equal(resolved.values.cliente_nombre_firma, "CLIENTE SINTÉTICO");
    assert.equal(resolved.values.cliente_direccion, "CALLE DE PRUEBA");
    assert.equal(
      resolved.values.cliente_direccion_transito,
      "CALLE DE PRUEBA Y DE TRÁNSITO POR LA CAPITAL DE LA REPÚBLICA DOMINICANA",
    );
    assert.equal(resolved.values.vehiculo_garantia, "MARCA MARCA DEMO, MATRÍCULA MAT-DEMO");
    assert.equal(resolved.values.vehiculo_marca, "MARCA DEMO");
    assert.equal(usesNotarialDocumentStyle(type), true);
    assert.equal(notarialActDate(new Date("2026-10-13T00:00:00Z")), "TRECE (13) días del mes de OCTUBRE del año 2026");
  }
});

test("the replacement letter preserves the case's uppercased client and vehicle values", () => {
  const holder = { ...client, profile: { treatment: "La Sra.", nationality: "Dominicana", position: "Comerciante" } };
  const resolved = resolveExpedienteFields("autorizacion_desembolso", holder, operation, {});
  assert.deepEqual(resolved.issues, []);
  assert.equal(resolved.values.cliente_nombre, "CLIENTE SINTÉTICO");
  assert.equal(resolved.values.cliente_tratamiento, "La Sra.");
  assert.equal(resolved.values.vehiculo_garantia, "MARCA MARCA DEMO, MATRÍCULA MAT-DEMO");

  const archive = unzipSync(readFileSync(new URL("../../services/api/assets/carta-autorizacion-designacion.docx", root)));
  const keys = Array.from(new TextDecoder().decode(archive["word/document.xml"]).matchAll(/\{\{([a-z0-9_]+)\}\}/g), match => match[1]);
  assert.ok(hasDocumentTemplateFields("autorizacion_desembolso", keys));
  assert.equal(matchDocumentTemplate("autorizacion_desembolso", "Carta de autorización y designación", keys), "matching");
  assert.equal(keys.filter(key => key === "cliente_nombre").length, 2);
  assert.ok(!keys.includes("distribucion_desembolso"));
});

test("account designation reuses the disbursement data with a numeric contract date and a notarial signing date", () => {
  const resolved = resolveExpedienteFields("designacion_cuenta", client, operation, {});
  assert.deepEqual(resolved.issues, []);
  assert.equal(resolved.values.monto_desembolso, "CINCUENTA MIL PESOS CON 00/100 CENTAVOS DOMINICANOS (RD$50,000.00)");
  assert.equal(resolved.values.cliente_nombre, "CLIENTE SINTÉTICO");

  const archive = unzipSync(readFileSync(new URL("../../contracts-demo/preparadas/designacion_cuenta.docx", root)));
  const keys = Array.from(new TextDecoder().decode(archive["word/document.xml"]).matchAll(/\{\{([a-z0-9_]+)\}\}/g), match => match[1]);
  assert.ok(hasDocumentTemplateFields("designacion_cuenta", keys));
  assert.equal(matchDocumentTemplate("designacion_cuenta", "Designación de cuenta", keys), "matching");
  const { fields } = buildContractTemplateFields("", keys.map(key => ({ key })), "designacion_cuenta");
  assert.equal(fields.find(field => field.key === "fecha_contrato")?.dateStyle, "numeric");
  assert.equal(fields.find(field => field.key === "fecha_firma")?.dateStyle, "notarialAct");
});

test("all contract addresses are uppercased across expediente, company, notary, and manual template fields", async () => {
  const { formatTemplateValue } = await import("../app/contratos/template-fields.ts");

  for (const { id } of DOCUMENT_TYPES) {
    const resolved = resolveExpedienteFields(id, client, operation, {
      insuranceCompanyName: "INVERSIONES MARTINEZ ROSARIO, SRL",
      insuranceCompanyValues: {
        empresa_direccion: "Calle Primera #10, Arroyo Hondo",
        empresa_representante_direccion: "calle Proyecto # 35, Villa Mella",
      },
    });
    {
      assert.equal(resolved.values.cliente_direccion, "CALLE DE PRUEBA");
      assert.equal(
        resolved.values.cliente_direccion_transito,
        "CALLE DE PRUEBA Y DE TRÁNSITO POR LA CAPITAL DE LA REPÚBLICA DOMINICANA",
      );
      assert.equal(resolved.values.domicilio_del_cliente, "CALLE DE PRUEBA");
    }
    if (getDocumentType(id)?.requiresInsuranceCompany) {
      assert.equal(resolved.values.empresa_seguro_direccion, "CALLE PRIMERA #10, ARROYO HONDO");
      assert.equal(resolved.values.emisor_seguro_direccion, "CALLE PRIMERA #10, ARROYO HONDO");
      assert.equal(resolved.values.empresa_seguro_representante_direccion, "CALLE PROYECTO # 35, VILLA MELLA");
    }
  }

  const alreadyTransit = resolveExpedienteFields("pagare_autentico", {
    ...client,
    address: "Calle de Prueba y de tránsito por la capital de la República Dominicana",
  }, operation, {});
  assert.equal(
    alreadyTransit.values.cliente_direccion_transito,
    "CALLE DE PRUEBA Y DE TRÁNSITO POR LA CAPITAL DE LA REPÚBLICA DOMINICANA",
  );

  const companyResolved = resolveCompanyAndDerivedValues(
    [
      { key: "empresa_direccion", label: "Domicilio social", kind: "text", required: true },
      { key: "empresa_representante_direccion", label: "Domicilio del representante", kind: "text", required: true },
      { key: "domicilio_del_notario", label: "Domicilio del notario", kind: "text", required: true },
      { key: "cliente_correo", label: "Correo", kind: "email", required: true },
    ],
    {
      values: {
        empresa_direccion: "Plaza Botánika, Local 08-C",
        empresa_representante_direccion: "calle Proyecto # 35, Villa Mella",
        empresa_notario_domicilio: "Avenida República de Colombia #26",
      },
    },
    { cliente_correo: "Cliente@Ejemplo.com" },
    key => key === "cliente_correo",
  );
  assert.equal(companyResolved.empresa_direccion, "PLAZA BOTÁNIKA, LOCAL 08-C");
  assert.equal(companyResolved.empresa_representante_direccion, "CALLE PROYECTO # 35, VILLA MELLA");
  assert.equal(companyResolved.domicilio_del_notario, "AVENIDA REPÚBLICA DE COLOMBIA #26");
  assert.equal(companyResolved.cliente_correo, "Cliente@Ejemplo.com");

  assert.equal(
    formatTemplateValue({ key: "DIRECCION", label: "Dirección del inmueble", kind: "text", required: true }, "Ave. Abraham Lincoln #10"),
    "AVE. ABRAHAM LINCOLN #10",
  );
  assert.equal(
    formatWordTemplateValue({ key: "domicilio_vendedor", label: "Domicilio", kind: "text", required: true }, "Calle Las Damas #5"),
    "CALLE LAS DAMAS #5",
  );
  assert.equal(
    formatTemplateValue({ key: "direccion_correo", label: "Correo", kind: "text", required: true }, "Usuario@Ejemplo.com"),
    "Usuario@Ejemplo.com",
  );
});

test("levantamiento de oposición uppercases all client, vehicle, and notary data and matches the Word model", () => {
  assert.equal(usesUppercaseDocumentData("levantamiento_oposicion"), true);
  assert.equal(usesUppercaseDocumentData("venta_condicional"), false);

  const styledClient = {
    ...client,
    name: "Melkin de los Santos Valdez",
    address: "Residencial Máximo Gómez C/ General Modesto Díaz No.49, Santo Domingo Norte",
    profile: { treatment: "Sr.", nationality: "dominicano", marital_status: "soltero", position: "estudiante" },
  };
  const resolved = resolveExpedienteFields("levantamiento_oposicion", styledClient, operation, {});
  assert.deepEqual(resolved.issues, []);
  assert.equal(resolved.values.cliente_tratamiento, "SR.");
  assert.equal(resolved.values.cliente_nombre, "MELKIN DE LOS SANTOS VALDEZ");
  assert.equal(resolved.values.cliente_nacionalidad, "DOMINICANO");
  assert.equal(resolved.values.cliente_estado_civil, "SOLTERO");
  assert.equal(resolved.values.cliente_ocupacion, "ESTUDIANTE");
  assert.equal(
    resolved.values.cliente_direccion_transito,
    "RESIDENCIAL MÁXIMO GÓMEZ C/ GENERAL MODESTO DÍAZ NO.49, SANTO DOMINGO NORTE Y DE TRÁNSITO POR LA CAPITAL DE LA REPÚBLICA DOMINICANA",
  );
  assert.equal(resolved.values.vehiculo_garantia, "MARCA MARCA DEMO, MATRÍCULA MAT-DEMO");
  assert.equal(resolved.values.vehiculo_marca, "MARCA DEMO");

  const companyResolved = resolveCompanyAndDerivedValues(
    [
      { key: "cliente_nacionalidad", label: "Nacionalidad", kind: "text", required: true },
      { key: "cliente_estado_civil", label: "Estado civil", kind: "text", required: true },
      { key: "nombre_del_notario", label: "Nombre del notario", kind: "text", required: true },
      { key: "cliente_correo", label: "Correo", kind: "email", required: false },
    ],
    { values: { empresa_notario_nombre: "Lic. Felix del Orbe Berroa" } },
    resolved.values,
    key => isExpedienteField(key, "levantamiento_oposicion"),
    true,
  );
  assert.equal(companyResolved.cliente_nacionalidad, "DOMINICANO");
  assert.equal(companyResolved.cliente_estado_civil, "SOLTERO");
  assert.equal(companyResolved.nombre_del_notario, "LIC. FELIX DEL ORBE BERROA");

  assert.equal(
    formatWordTemplateValue({ key: "cliente_nacionalidad", label: "Nacionalidad", kind: "text", required: true }, "dominicano", true),
    "DOMINICANO",
  );
  assert.equal(
    formatWordTemplateValue({ key: "cliente_estado_civil", label: "Estado civil", kind: "text", required: true }, "soltero", true),
    "SOLTERO",
  );
  assert.equal(
    formatWordTemplateValue({ key: "cliente_correo", label: "Correo", kind: "email", required: false }, "Cliente@Ejemplo.com", true),
    "Cliente@Ejemplo.com",
  );
  const snapshot = buildCompanySnapshot(
    { id: "c1", name: "Empresa Demo" },
    [{ key: "nombre_del_notario", label: "Notario", kind: "text", required: true }],
    { nombre_del_notario: "Lic. Felix del Orbe Berroa" },
    true,
  );
  assert.equal(snapshot?.values.nombre_del_notario, "LIC. FELIX DEL ORBE BERROA");

  const archive = unzipSync(readFileSync(new URL("../../contracts-demo/preparadas/levantamiento_oposicion.docx", root)));
  const xml = new TextDecoder().decode(archive["word/document.xml"]);
  const keys = Array.from(xml.matchAll(/\{\{([a-z0-9_]+)\}\}/g), match => match[1]);
  assert.ok(hasDocumentTemplateFields("levantamiento_oposicion", keys));
  assert.equal(keys.filter(key => key === "cliente_nombre").length, 2);
  assert.ok(keys.includes("nombre_del_notario"));
  assert.doesNotMatch(xml, /PODERDANTE · \{\{cliente_nombre\}\}/);
  assert.match(xml, />PODERDANTE</);
  assert.match(xml, /Courier New/);
  assert.doesNotMatch(xml, /Calibri|Times New Roman|BatangChe/);
});

test("venta condicional formats fecha_firma in words like the model while keeping clause and table dates intact", async () => {
  const { buildContractTemplateFields } = await import("../app/contratos/contract-template-fields.ts");
  const { fields } = buildContractTemplateFields(
    "",
    [
      { key: "fecha_contrato", occurrences: 1 },
      { key: "fecha_firma", occurrences: 1 },
      { key: "fecha_cuota_final_capital", occurrences: 1 },
      { key: "fecha_abono_extraordinario_1", occurrences: 1 },
      { key: "fecha_ancla_cuota_extraordinaria", occurrences: 1 },
    ],
    "venta_condicional",
  );
  const byKey = new Map(fields.map(field => [field.key, field]));
  assert.equal(byKey.get("fecha_firma")?.dateStyle, "notarialAct");
  assert.equal(byKey.get("fecha_contrato")?.dateStyle, "long");
  assert.equal(
    formatWordTemplateValue(byKey.get("fecha_firma"), "2026-11-16"),
    "DIECISEIS (16) días del mes de NOVIEMBRE del año 2026",
  );
  assert.equal(formatWordTemplateValue(byKey.get("fecha_contrato"), "2026-11-16"), "16 de noviembre de 2026");
  assert.equal(formatWordTemplateValue(byKey.get("fecha_cuota_final_capital"), "2026-11-16"), "16/11/2026");
  assert.equal(formatWordTemplateValue(byKey.get("fecha_abono_extraordinario_1"), "2027-02-13"), "13 de febrero de 2027");
  assert.equal(formatWordTemplateValue(byKey.get("fecha_ancla_cuota_extraordinaria"), "2027-10-13"), "13 de octubre de 2027");
});

test("pagaré signature date bolds the day, month, and year segments", () => {
  assert.deepEqual(
    pagareDateRuns("fecha_firma", "DIECISEIS (16) días del mes de NOVIEMBRE del año 2026", true),
    [
      { text: "DIECISEIS (16)", bold: true },
      { text: " días del mes de ", bold: false },
      { text: "NOVIEMBRE", bold: true },
      { text: " del año ", bold: false },
      { text: "2026", bold: true },
    ],
  );
  assert.deepEqual(
    pagareDateRuns("fecha_de_firma", "16 de noviembre de 2026", true),
    [
      { text: "16", bold: true },
      { text: " de ", bold: false },
      { text: "noviembre", bold: true },
      { text: " de ", bold: false },
      { text: "2026", bold: true },
    ],
  );
  assert.equal(pagareDateRuns("fecha_firma", "DIECISEIS (16) días del mes de NOVIEMBRE del año 2026", false), undefined);
  assert.equal(pagareDateRuns("fecha_contrato", "16 de noviembre de 2026", true), undefined);
});

test("the second witness ID must come from the company profile", () => {
  assert.equal(companyClauseDefaults.empresa_testigo_usuario, "CINDY C. DOMINGUEZ CALZADO");
  const templateFields = [
    { key: "testigo_usuario", label: "Nombre del segundo testigo", kind: "text", required: true },
    { key: "testigo_usuario_nacionalidad", label: "Nacionalidad del segundo testigo", kind: "text", required: true },
    { key: "testigo_usuario_estado_civil", label: "Estado civil del segundo testigo", kind: "text", required: true },
    { key: "testigo_usuario_cedula", label: "Cédula del segundo testigo", kind: "identity", required: true },
    { key: "nombre_del_notario", label: "Nombre del notario", kind: "text", required: true },
  ];

  const fromDefault = resolveCompanyAndDerivedValues(templateFields, { values: {} }, {}, () => false);
  assert.equal(fromDefault.testigo_usuario, "CINDY C. DOMINGUEZ CALZADO");
  assert.equal(fromDefault.testigo_usuario_nacionalidad, "dominicana");
  assert.equal(fromDefault.testigo_usuario_estado_civil, "soltera/casada");
  assert.equal(fromDefault.testigo_usuario_cedula, "");
  assert.equal(fromDefault.nombre_del_notario, companyClauseDefaults.empresa_notario_nombre);

  const fromCompany = resolveCompanyAndDerivedValues(
    templateFields,
    { values: { empresa_testigo_usuario: "Testigo Configurado", empresa_testigo_usuario_cedula: "000-0000003-0" } },
    {},
    () => false,
  );
  assert.equal(fromCompany.testigo_usuario, "Testigo Configurado");
  assert.equal(fromCompany.testigo_usuario_cedula, "000-0000003-0");

  const withoutCompany = resolveCompanyAndDerivedValues(templateFields, undefined, {}, () => false);
  assert.equal(withoutCompany.testigo_usuario, "");

  const insuranceSaleFields = buildContractTemplateFields("", [
    { key: "nombre_completo_del_cliente", occurrences: 1 },
    { key: "cedula_del_cliente", occurrences: 1 },
    { key: "domicilio_del_cliente", occurrences: 1 },
  ], "venta_condicional_seguro").fields;
  assert.deepEqual(insuranceSaleFields.map(field => field.required), [true, true, true]);
});

test("both conditional sale templates provide writing space for missing vehicle identifiers", () => {
  for (const [plate, engine] of [
    ["vehiculo_matricula", "vehiculo_motor"],
    ["placa_del_vehiculo", "numero_de_serie_del_motor"],
  ]) {
    const clause = `NO. DE REGISTRO Y PLACA: {{${plate}}} CHASIS NO: EJEMPLO, MOTOR O NO. DE SERIE:{{${engine}}}`;
    const render = (values = {}) => clause.replace(/\{\{([a-z_]+)\}\}/g, (_token, key, offset) =>
      wordVehicleIdentifierValue(key, values[key] ?? "", clause.slice(0, offset)));
    assert.equal(render(), "NO. DE REGISTRO Y PLACA: ____________________ CHASIS NO: EJEMPLO, MOTOR O NO. DE SERIE: ____________________");
    assert.equal(render({ [plate]: "ABC123" }), "NO. DE REGISTRO Y PLACA: ABC123 CHASIS NO: EJEMPLO, MOTOR O NO. DE SERIE: ____________________");
    assert.equal(render({ [plate]: "ABC123", [engine]: "XYZ123" }), clause.replace(`{{${plate}}}`, "ABC123").replace(`{{${engine}}}`, "XYZ123"));
  }
  assert.equal(wordVehicleIdentifierValue("vehiculo_matricula", "", "NO. DE REGISTRO Y PLACA: ", true), "\u00a0".repeat(20));
  assert.equal(wordVehicleIdentifierValue("vehiculo_motor", "", "MOTOR O NO. DE SERIE:", true), " " + "\u00a0".repeat(20));
  assert.equal(wordVehicleIdentifierValue("vehiculo_motor", "XYZ123", "MOTOR O NO. DE SERIE:", true), "XYZ123");
  assert.equal(wordVehicleIdentifierValue("color_del_vehiculo", "", "COLOR: "), "");
  assert.equal(wordVehicleIdentifierValue("vehiculo_matricula", "", "Documento aduanal: "), "");
});

test("reviewed Word bodies apply their own case, preserve pending signatures, and accept feminine treatment", async () => {
  const { identifyReferenceWord, referenceWordValue } = await import("../app/contratos/reference-word.ts");
  const customBody = new TextEncoder().encode("<w:document/>");
  assert.equal(await identifyReferenceWord(customBody), undefined);
  const name = "Nélida del Río";
  assert.equal(referenceWordValue("venta_condicional", "cliente_nombre", 0, name, name), "NÉLIDA DEL RÍO");
  assert.equal(referenceWordValue("venta_condicional", "cliente_nombre", 1, name, name), name);
  assert.equal(referenceWordValue("designacion_cuenta", "cliente_nombre", 1, name, name), name);
  assert.equal(referenceWordValue("designacion_cuenta", "cliente_nombre", 2, name, name), "NÉLIDA DEL RÍO");
  assert.equal(referenceWordValue("levantamiento_oposicion", "cliente_nacionalidad", 0, "DOMINICANA", "DOMINICANA"), "dominicana");
  assert.equal(referenceWordValue("pagare_autentico", "cliente_tratamiento", 0, "la Sra.", "la Sra."), "la señora");
  assert.equal(referenceWordValue("pagare_seguro", "cliente_tratamiento", 0, "LA SEÑORA", "LA SEÑORA"), "la SRA.");
  assert.equal(referenceWordValue("autorizacion_data", "cliente_tratamiento", 0, "Dra.", "Dra."), "Dra.");
});

test("reviewed Word dates follow the specific occurrence in the source template", async () => {
  const { referenceWordValue } = await import("../app/contratos/reference-word.ts");
  const value = (type, key = "fecha_firma", occurrence = 0) => referenceWordValue(type, key, occurrence, "2026-11-16", "16/11/2026");
  assert.equal(value("venta_condicional"), "los DIECISÉIS (16) DÍAS DEL MES DE NOVIEMBRE DEL AÑO 2026");
  assert.equal(value("acuerdo_seguro", "fecha_firma", 1), "DIECISÉIS (16) días del mes de NOVIEMBRE del año 2026");
  assert.equal(value("entrega_vehiculo_fines_saldo"), "los DIECISÉIS (16) DÍAS DEL MES DE NOVIEMBRE DEL AÑO DOS MIL VEINTISÉIS (2026)");
  assert.equal(value("entrega_vehiculo_fines_saldo", "fecha_firma", 1), "los DIECISÉIS (16) días del mes de NOVIEMBRE del año 2026");
  assert.equal(value("autorizacion_desembolso"), "16/11/2026");
  assert.equal(value("venta_condicional", "fecha_abono_extraordinario_1"), "16 DE NOVIEMBRE DEL AÑO 2026");
});

test("reviewed guarantees keep the recorded use and distinguish registration from plate", async () => {
  const { reviewedVehicleDescription, referenceWordValue } = await import("../app/contratos/reference-word.ts");
  const { expedienteVehicleDescription } = await import("../app/contratos/expediente-fields.ts");
  const describe = vehicle => reviewedVehicleDescription(vehicle, expedienteVehicleDescription(vehicle));
  assert.equal(describe({ vehicle_type: "automóvil privado", registration_number: "TEST1", plate: "TEST1" }),
    "un automóvil privado, Placa TEST1");
  assert.equal(describe({ vehicle_type: "camioneta", plate: "TEST2", registration_number: "M1", chassis_number: "C1" }),
    "una camioneta, Matrícula M1, Placa TEST2, Chasis C1");
  assert.equal(describe({ make: "Prueba", chassis_number: "C1", source_document: "bill_of_lading" }),
    "Marca Prueba, Chasis C1");
  const reserve = vehicle => reviewedVehicleDescription(vehicle, expedienteVehicleDescription(vehicle), true);
  assert.equal(reserve({ chassis_number: "C1" }), `Placa ${"\u00a0".repeat(20)}, Chasis C1, Motor o N.º de serie ${"\u00a0".repeat(20)}`);
  assert.equal(reserve({ plate: "TEST2", engine_number: "M2" }), "Placa TEST2, Motor o N.º de serie M2");
  assert.equal(reviewedVehicleDescription({ vehicle_type: "automóvil" }, "descripción editada"), "descripción editada");
  assert.equal(referenceWordValue("venta_condicional", "vehiculo_tipo", 0, "automóvil privado", "automóvil privado"), "AUTOMÓVIL");
});

test("the initial batch requests cheque details only when the authorization letter has its saved data", async t => {
  const { generateInitialExpedienteDocuments } = await import("../app/contratos/batch-document-generation.ts");
  const types = ["autorizacion_desembolso", "designacion_cuenta"];
  const accountId = "synthetic-admin";
  const companyId = "synthetic-company";
  const templates = types.map(type => ({
    id: type, name: type, original_file_name: type + ".docx", template_id: type, company_id: companyId,
  }));
  let listed = templates;
  let companies = [];
  t.mock.method(supabase.auth, "getSession", async () => ({
    data: { session: { user: { id: accountId }, access_token: "synthetic-token" } },
  }));
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const path = new URL(url).pathname;
    assert.equal(init.method, "GET");
    if (path.endsWith("/companies")) return Response.json({ items: companies });
    if (path.endsWith("/contracts")) return Response.json({ items: listed, page: 1, per_page: 100, total: listed.length });
    const definition = getDocumentType(path.split("/").at(-1));
    assert.ok(definition);
    return Response.json({ native_variables: definition.requiredFields.map(key => ({ key, occurrences: 1 })) });
  });
  let requests = 0;
  let chequeRequests = 0;
  const cancellation = new DOMException("Cancelado", "AbortError");
  const input = {
    accountId, client, operation: { ...operation, company_id: companyId, application: { requested_amount_minor: 1_500_000 } }, preferredFormat: "docx",
    requestDisbursementDistribution: async () => { requests++; return "Cuenta de prueba"; },
    requestDisbursementCheque: async () => { chequeRequests++; throw cancellation; },
  };
  const result = await generateInitialExpedienteDocuments(input);
  assert.equal(requests, 1);
  assert.equal(result.failed.length, 2); // Ambos llegan a la validación de la empresa sintética ausente.
  assert.ok(result.failed.every(item => item.message.includes("empresa")));
  assert.equal(chequeRequests, 0);
  await assert.rejects(generateInitialExpedienteDocuments({
    ...input, requestDisbursementDistribution: async () => { throw cancellation; },
  }), error => error === cancellation);
  await generateInitialExpedienteDocuments({ ...input, retryOnlyTypes: ["gps"] });
  listed = [];
  await generateInitialExpedienteDocuments(input);
  assert.equal(requests, 1);
  companies = [{ id: companyId, name: "Compañía de prueba", values: {
    empresa_rnc: "000000000", empresa_direccion: "Domicilio sintético",
  } }];
  listed = templates;
  await assert.rejects(generateInitialExpedienteDocuments(input), error => error === cancellation);
  assert.equal(requests, 2);
  assert.equal(chequeRequests, 1);
});

test("regeneration keeps the original template and returns every pending format after a billing stop", async t => {
  const { generateInitialExpedienteDocuments } = await import("../app/contratos/batch-document-generation.ts");
  const accountId = "synthetic-admin";
  const companyId = "synthetic-company";
  const contracts = [
    { id: "original-gps", name: "GPS", template_id: "original-gps", company_id: companyId },
    { id: "current-gps", name: "GPS", catalog_key: "gps", template_id: "current-gps" },
    { id: "closing", name: "Entrega de vehículo con fines de saldo", template_id: "closing", company_id: companyId },
  ].map(contract => ({ ...contract, original_file_name: contract.id + ".docx" }));
  const documents = [
    { id: "saved-word", documentType: "gps", contractId: "original-gps", format: "docx" },
    { id: "saved-pdf", documentType: "gps", contractId: "original-gps", format: "pdf" },
    { id: "saved-closing", documentType: "entrega_vehiculo_fines_saldo", contractId: "closing", format: "docx" },
  ].map(document => ({ ...document, contractName: document.documentType, filename: "prueba." + document.format }));
  const accessChecks = [];
  t.mock.method(supabase.auth, "getSession", async () => ({
    data: { session: { user: { id: accountId }, access_token: "synthetic-token" } },
  }));
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const path = new URL(url).pathname;
    assert.equal(init.method, "GET");
    if (path.endsWith("/companies")) {
      return Response.json({ items: [{ id: companyId, name: "Compañía de prueba", values: {} }] });
    }
    if (path.endsWith("/contracts")) {
      return Response.json({ items: contracts, page: 1, per_page: 100, total: contracts.length });
    }
    if (path.includes("/templates/")) {
      const definition = getDocumentType(path.endsWith("/closing") ? "entrega_vehiculo_fines_saldo" : "gps");
      return Response.json({ native_variables: definition.requiredFields.map(key => ({ key, occurrences: 1 })) });
    }
    assert.ok(path.endsWith("/generation-access"));
    accessChecks.push(path);
    return Response.json({ error: { code: "PAYMENT_REQUIRED", message: "Bloqueo de prueba." } }, { status: 402 });
  });

  const result = await generateInitialExpedienteDocuments({
    accountId, client, operation: { ...operation, company_id: companyId },
    preferredFormat: "docx", regenerationDocuments: documents,
    requestDisbursementDistribution: async () => assert.fail("No hay documentos de desembolso."),
    requestDisbursementCheque: async () => assert.fail("No hay carta de autorización."),
  });
  assert.ok(result.stoppedEarly);
  assert.deepEqual(accessChecks, ["/api/v1/contracts/original-gps/generation-access"]);
  assert.deepEqual(result.failed.map(item => item.savedDocumentId), documents.map(item => item.id));
  assert.ok(result.failed.every(item => item.billingBlocked));
});

test("the declaration keeps the witness's full name in the body and abbreviates it only for the signature", async () => {
  const { declaracionJuradaSignatureName, declaracionJuradaWitnessValue } = await import("../app/contratos/word-declaracion-jurada.ts");
  const key = "empresa_testigo_usuario";
  const profile = {
    [key]: "ELENA M. REYES VEGA",
    empresa_testigo_usuario_nombre_declaracion: "ELENA MARÍA REYES VEGA",
  };

  const fullName = declaracionJuradaWitnessValue(profile, key);
  assert.equal(fullName, "ELENA MARÍA REYES VEGA");
  assert.equal(declaracionJuradaSignatureName(fullName), "ELENA M. REYES VEGA");
  assert.equal(declaracionJuradaSignatureName("ELENA REYES VEGA"), "ELENA REYES VEGA");
  assert.equal(declaracionJuradaSignatureName("ELENA DE LA CRUZ"), "ELENA DE LA CRUZ");
  assert.equal(declaracionJuradaWitnessValue({ ...profile, [key]: "SOFÍA REYES VEGA" }, key), "SOFÍA REYES VEGA");
  assert.equal(declaracionJuradaWitnessValue(profile, "empresa_razon_social"), undefined);
});

function parseWordXml(xml) {
  const ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const parseAttributes = (raw) => {
    const attrs = {};
    for (const [, name, value] of raw.matchAll(/([^\s=/>]+)\s*=\s*"([^"]*)"/gu)) {
      attrs[name] = value;
      const colon = name.indexOf(":");
      if (colon !== -1) attrs[name.slice(colon + 1)] = value;
    }
    return attrs;
  };
  const makeElement = (tagName, attributes = {}) => {
    const colon = tagName.indexOf(":");
    const localName = colon === -1 ? tagName : tagName.slice(colon + 1);
    const el = {
      tagName,
      localName,
      namespaceURI: ns,
      attributes: { ...attributes },
      parent: null,
      children: [],
      _text: "",
      get textContent() {
        return this.children.length ? this.children.map(child => child.textContent).join("") : this._text;
      },
      set textContent(value) {
        this.children = [];
        this._text = String(value ?? "");
      },
      getAttributeNS(_targetNs, name) {
        return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null;
      },
      setAttributeNS(_targetNs, name, value) {
        this.attributes[name] = String(value);
        const idx = name.indexOf(":");
        if (idx !== -1) this.attributes[name.slice(idx + 1)] = String(value);
      },
      removeAttributeNS(_targetNs, name) {
        delete this.attributes[name];
        delete this.attributes[`w:${name}`];
        delete this.attributes[`xml:${name}`];
      },
      append(...nodes) {
        for (const node of nodes) {
          node.remove?.();
          node.parent = this;
          this.children.push(node);
        }
      },
      insertBefore(node, refNode) {
        node.remove?.();
        node.parent = this;
        const index = refNode ? this.children.indexOf(refNode) : -1;
        if (index === -1) this.children.push(node);
        else this.children.splice(index, 0, node);
        return node;
      },
      remove() {
        if (!this.parent) return;
        const index = this.parent.children.indexOf(this);
        if (index !== -1) this.parent.children.splice(index, 1);
        this.parent = null;
      },
      replaceWith(...nodes) {
        if (!this.parent) return;
        const parent = this.parent;
        const index = parent.children.indexOf(this);
        if (index === -1) return;
        for (const node of nodes) {
          node.remove?.();
          node.parent = parent;
        }
        parent.children.splice(index, 1, ...nodes);
        this.parent = null;
      },
      cloneNode(deep = false) {
        const copy = makeElement(this.tagName, this.attributes);
        copy._text = this._text;
        if (deep) {
          for (const child of this.children) copy.append(child.cloneNode(true));
        }
        return copy;
      },
      getElementsByTagNameNS(targetNs, name) {
        const matches = [];
        const walk = (node) => {
          for (const child of node.children) {
            if ((targetNs === "*" || child.namespaceURI === targetNs) && (name === "*" || child.localName === name)) {
              matches.push(child);
            }
            walk(child);
          }
        };
        walk(this);
        return matches;
      },
    };
    return el;
  };
  const stack = [makeElement("#root")];
  const tokens = xml.replace(/^<\?xml[^?]*\?>\s*/u, "").matchAll(/<([^>]+)>|([^<]+)/gu);
  for (const [, tag, text] of tokens) {
    const current = stack.at(-1);
    if (text !== undefined) {
      if (current.localName === "t") current._text += text;
      continue;
    }
    if (tag.startsWith("/")) {
      stack.pop();
    } else if (tag.endsWith("/")) {
      const inner = tag.slice(0, -1).trim();
      const [name, ...rest] = inner.split(/\s+/u);
      const el = makeElement(name, parseAttributes(rest.join(" ")));
      el.parent = current;
      current.children.push(el);
    } else {
      const inner = tag.trim();
      const [name, ...rest] = inner.split(/\s+/u);
      const el = makeElement(name, parseAttributes(rest.join(" ")));
      el.parent = current;
      current.children.push(el);
      stack.push(el);
    }
  }
  return {
    documentElement: stack[0].children[0],
    createElementNS: (_targetNs, tagName) => makeElement(tagName),
    getElementsByTagNameNS: (targetNs, name) => stack[0].getElementsByTagNameNS(targetNs, name),
  };
}

test("the insured conditional sale keeps the unqualified heading inside the Word document", async () => {
  const { formatActoSeguro } = await import("../app/contratos/word-acto-seguro.ts");
  const ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const doc = parseWordXml(`<w:document xmlns:w="${ns}"><w:body>
    <w:p><w:r><w:t>CONTRATO DE VENTA CONDICIONAL DE MUEBLES</w:t></w:r></w:p>
    <w:p><w:r><w:t>La prima del seguro forma parte del acuerdo.</w:t></w:r></w:p>
  </w:body></w:document>`);

  formatActoSeguro(doc);

  const [heading, clause] = doc.getElementsByTagNameNS(ns, "p");
  assert.equal(heading.textContent, "CONTRATO DE VENTA CONDICIONAL DE MUEBLES");
  assert.equal(clause.textContent, "La prima del seguro forma parte del acuerdo.");
  assert.equal(getDocumentType("acto_seguro").label, "CONTRATO DE VENTA CONDICIONAL DE MUEBLES (SEGURO)");
});

test("entrega voluntaria keeps both witnesses' full names in the body, abbreviates both footer signatures, and keeps the manual date", async () => {
  const { companyReferenceRanges } = await import("../app/contratos/company-reference-ranges.ts");
  const { identifyReviewedWordBody } = await import("../app/contratos/reference-word.ts");
  const { declaracionJuradaWitnessValue } = await import("../app/contratos/word-declaracion-jurada.ts");
  const { formatEntregaVoluntaria } = await import("../app/contratos/word-entrega-voluntaria.ts");

  const archive = unzipSync(readFileSync(new URL("../../contracts-demo/preparadas/entrega_voluntaria.docx", root)));
  const xmlBytes = archive["word/document.xml"];
  assert.equal(await identifyReviewedWordBody(xmlBytes), "entrega_voluntaria");

  const xml = new TextDecoder().decode(xmlBytes);
  const ranges = companyReferenceRanges.entrega_voluntaria;
  assert.ok(ranges?.length);
  const ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

  const renderWithProfile = (profile) => {
    const doc = parseWordXml(xml);
    const paragraphs = doc.getElementsByTagNameNS(ns, "p");
    const edits = [];
    for (const range of ranges) {
      if (range.key !== "empresa_testigo_usuario" && range.key !== "empresa_testigo_richard") continue;
      const nodes = paragraphs[range.paragraph].getElementsByTagNameNS(ns, "t");
      let offset = 0;
      let matched = false;
      for (const node of nodes) {
        const len = node.textContent.length;
        const end = offset + len;
        if (range.start >= offset && range.start < end) {
          assert.equal(range.start, offset);
          assert.equal(range.end, end);
          const value = declaracionJuradaWitnessValue(profile, range.key);
          assert.ok(value);
          edits.push([node, value.toLocaleUpperCase("es")]);
          matched = true;
          break;
        }
        offset = end;
      }
      assert.ok(matched, `Expected witness range ${range.paragraph}:${range.start}-${range.end} to match a text run`);
    }
    for (const [node, value] of edits) node.textContent = value;
    formatEntregaVoluntaria(doc);
    return doc;
  };

  const fullDoc = renderWithProfile({
    empresa_testigo_usuario: "ELENA M. REYES VEGA",
    empresa_testigo_usuario_nombre_declaracion: "ELENA MARÍA REYES VEGA",
    empresa_testigo_richard: "CARLOS ARTURO GÓMEZ RUIZ",
  });
  const fullBodyText = fullDoc.getElementsByTagNameNS(ns, "p")[4].textContent;
  assert.match(fullBodyText, /Dominicana, a los\s+\(\s+\) días del mes de\(\s+\)del AÑO DOS MIL_+ \(\s+\)/);
  assert.match(fullBodyText, /delante los señores ELENA MARÍA REYES VEGA,.*y CARLOS ARTURO GÓMEZ RUIZ,/);
  assert.doesNotMatch(fullBodyText, /ELENA M\. REYES VEGA/);
  assert.doesNotMatch(fullBodyText, /CARLOS A\. GÓMEZ RUIZ/);

  const fullTables = fullDoc.getElementsByTagNameNS(ns, "tbl");
  assert.equal(fullTables.length, 1);
  const fullRows = fullTables[0].children.filter(child => child.localName === "tr");
  assert.equal(fullRows.length, 3);
  const fullSigCells = fullRows[1].children.filter(child => child.localName === "tc");
  assert.deepEqual(fullSigCells.map(cell => cell.textContent.trim()), ["ELENA M. REYES VEGA", "CARLOS A. GÓMEZ RUIZ"]);
  const fullLabelCells = fullRows[2].children.filter(child => child.localName === "tc");
  assert.deepEqual(fullLabelCells.map(cell => cell.textContent.trim()), ["TESTIGO", "TESTIGO"]);

  // Historical profiles that only store abbreviated initials keep them safely in both body and footer signatures.
  const fallbackDoc = renderWithProfile({
    empresa_testigo_usuario: "ELENA M. REYES VEGA",
    empresa_testigo_richard: "CARLOS A. GÓMEZ RUIZ",
  });
  const fallbackBodyText = fallbackDoc.getElementsByTagNameNS(ns, "p")[4].textContent;
  assert.match(fallbackBodyText, /delante los señores ELENA M\. REYES VEGA,.*y CARLOS A\. GÓMEZ RUIZ,/);
  const fallbackSigCells = fallbackDoc.getElementsByTagNameNS(ns, "tbl")[0]
    .children.filter(child => child.localName === "tr")[1]
    .children.filter(child => child.localName === "tc");
  assert.deepEqual(fallbackSigCells.map(cell => cell.textContent.trim()), ["ELENA M. REYES VEGA", "CARLOS A. GÓMEZ RUIZ"]);
});

test("pagare autentico keeps both witnesses' full names in the body, abbreviates middle names in symmetric signatures, and preserves historical initials", async () => {
  const { identifyReviewedWordBody, referenceWordValue } = await import("../app/contratos/reference-word.ts");
  const { formatPagareAutentico } = await import("../app/contratos/word-pagare-autentico.ts");

  const archive = unzipSync(readFileSync(new URL("../../contracts-demo/preparadas/pagare_autentico.docx", root)));
  const xmlBytes = archive["word/document.xml"];
  assert.equal(await identifyReviewedWordBody(xmlBytes), "pagare_autentico");

  const xml = new TextDecoder().decode(xmlBytes);
  const ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

  const renderWithProfile = (profileValues) => {
    const resolved = reviewedReferenceValues(
      "pagare_autentico",
      {
        testigo_richard: companyProfileValue(profileValues, "empresa_testigo_richard"),
        testigo_usuario: companyProfileValue(profileValues, "empresa_testigo_usuario"),
      },
      undefined,
      { name: "Empresa Sintética", values: profileValues },
    );
    const testigoRichard = referenceWordValue("pagare_autentico", "testigo_richard", 0, resolved.testigo_richard, resolved.testigo_richard);
    const testigoUsuario = referenceWordValue("pagare_autentico", "testigo_usuario", 0, resolved.testigo_usuario, resolved.testigo_usuario);

    const doc = parseWordXml(xml);
    for (const node of doc.getElementsByTagNameNS(ns, "t")) {
      if (node.textContent.includes("{{testigo_richard}}")) {
        node.textContent = node.textContent.replaceAll("{{testigo_richard}}", testigoRichard);
      }
      if (node.textContent.includes("{{testigo_usuario}}")) {
        node.textContent = node.textContent.replaceAll("{{testigo_usuario}}", testigoUsuario);
      }
    }
    formatPagareAutentico(doc);
    return doc;
  };

  const findWitnessTable = (doc) => doc.getElementsByTagNameNS(ns, "tbl").find((table) => {
    const rows = table.children.filter(child => child.localName === "tr");
    if (rows.length !== 3) return false;
    const labels = rows[2].children.filter(child => child.localName === "tc").map(cell => cell.textContent.trim());
    return labels.length === 2 && labels[0] === "TESTIGO" && labels[1] === "TESTIGO";
  });

  const fullDoc = renderWithProfile({
    empresa_testigo_usuario: "ELENA M. REYES VEGA",
    empresa_testigo_usuario_nombre_declaracion: "ELENA MARÍA REYES VEGA",
    empresa_testigo_richard: "CARLOS ARTURO GÓMEZ RUIZ",
  });
  const fullBody = fullDoc.getElementsByTagNameNS(ns, "p").find(p => p.textContent.includes("delante las señores"));
  assert.ok(fullBody);
  assert.match(fullBody.textContent, /delante las señores ELENA MARÍA REYES VEGA,.*y CARLOS ARTURO GÓMEZ RUIZ,/);
  assert.doesNotMatch(fullBody.textContent, /ELENA M\. REYES VEGA/);
  assert.doesNotMatch(fullBody.textContent, /CARLOS A\. GÓMEZ RUIZ/);

  const fullTable = findWitnessTable(fullDoc);
  assert.ok(fullTable, "Expected witness signature table in pagare_autentico");
  const fullGridCols = fullTable.getElementsByTagNameNS(ns, "gridCol").map(col => Number(col.getAttributeNS(ns, "w")));
  assert.equal(fullGridCols.length, 2);
  assert.equal(fullGridCols[0], fullGridCols[1]);
  assert.equal(Number(fullTable.getElementsByTagNameNS(ns, "tblW")[0].getAttributeNS(ns, "w")), fullGridCols[0] * 2);
  assert.equal(fullTable.getElementsByTagNameNS(ns, "tblLayout")[0].getAttributeNS(ns, "type"), "fixed");

  const fullRows = fullTable.children.filter(child => child.localName === "tr");
  const fullLineCells = fullRows[0].children.filter(child => child.localName === "tc");
  assert.equal(fullLineCells[0].textContent.trim(), fullLineCells[1].textContent.trim());
  assert.match(fullLineCells[0].textContent.trim(), /^_{20,}$/);

  const fullSigCells = fullRows[1].children.filter(child => child.localName === "tc");
  assert.deepEqual(fullSigCells.map(cell => cell.textContent.trim()), ["CARLOS A. GÓMEZ RUIZ", "ELENA M. REYES VEGA"]);
  for (const row of fullRows) {
    const cells = row.children.filter(child => child.localName === "tc");
    assert.deepEqual(
      cells.map(cell => Number(cell.getElementsByTagNameNS(ns, "tcW")[0].getAttributeNS(ns, "w"))),
      [fullGridCols[0], fullGridCols[1]],
    );
    assert.deepEqual(
      cells.map(cell => cell.getElementsByTagNameNS(ns, "jc")[0].getAttributeNS(ns, "val")),
      ["center", "center"],
    );
  }

  // Historical profiles that only store abbreviated initials keep them safely in both body and signatures without inventing names.
  const historicalDoc = renderWithProfile({
    empresa_testigo_usuario: "ELENA M. REYES VEGA",
    empresa_testigo_richard: "CARLOS A. GÓMEZ RUIZ",
  });
  const historicalBody = historicalDoc.getElementsByTagNameNS(ns, "p").find(p => p.textContent.includes("delante las señores"));
  assert.ok(historicalBody);
  assert.match(historicalBody.textContent, /delante las señores ELENA M\. REYES VEGA,.*y CARLOS A\. GÓMEZ RUIZ,/);
  const historicalSigCells = findWitnessTable(historicalDoc)
    .children.filter(child => child.localName === "tr")[1]
    .children.filter(child => child.localName === "tc");
  assert.deepEqual(historicalSigCells.map(cell => cell.textContent.trim()), ["CARLOS A. GÓMEZ RUIZ", "ELENA M. REYES VEGA"]);

  // Mismatched declaration full name or compound surnames without middle name stay untouched.
  const edgeDoc = renderWithProfile({
    empresa_testigo_usuario: "SOFÍA REYES VEGA",
    empresa_testigo_usuario_nombre_declaracion: "ELENA MARÍA REYES VEGA",
    empresa_testigo_richard: "JUAN DE LA CRUZ",
  });
  const edgeBody = edgeDoc.getElementsByTagNameNS(ns, "p").find(p => p.textContent.includes("delante las señores"));
  assert.match(edgeBody.textContent, /delante las señores SOFÍA REYES VEGA,.*y JUAN DE LA CRUZ,/);
  const edgeSigCells = findWitnessTable(edgeDoc)
    .children.filter(child => child.localName === "tr")[1]
    .children.filter(child => child.localName === "tc");
  assert.deepEqual(edgeSigCells.map(cell => cell.textContent.trim()), ["JUAN DE LA CRUZ", "SOFÍA REYES VEGA"]);
});

test("an individual document uses the client from the route in the artifact and history requests", async t => {
  const accountId = "synthetic-admin";
  const companyId = "synthetic-company";
  const clientId = "00000000-0000-4000-8000-0000000000aa";
  const contractId = "00000000-0000-4000-8000-0000000000bb";
  t.mock.method(supabase.auth, "getSession", async () => ({
    data: { session: { user: { id: accountId }, access_token: "synthetic-token" } },
  }));
  const requests = [];
  const generatedId = "00000000-0000-4000-8000-0000000000cc";
  t.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push({ url: new URL(url), body: init?.body });
    return init.method === "PUT"
      ? Response.json({ id: generatedId, has_artifact: true })
      : Response.json({ items: [], total: 0, page: 1, per_page: 20 });
  });
  const { signal } = new AbortController();
  await listGeneratedDocuments(accountId, { page: 1, perPage: 20, search: "", format: "all", period: "any", clientId }, signal);
  assert.equal(requests[0].url.pathname + requests[0].url.search, `/api/v1/generated-documents?page=1&per_page=20&client_id=${clientId}`);
  const { clientDirectoryGenerateHref, generateFromClientHref } = await import("../app/clientes/client-paths.ts");
  assert.equal(clientDirectoryGenerateHref(clientId), `/directorio-clientes/${clientId}/generar`);
  const link = new URL(generateFromClientHref(contractId, companyId, clientId, "carta_saldo"), "http://localhost");
  assert.equal(link.searchParams.get("client_id"), clientId);
  assert.equal(link.searchParams.get("document_type"), "carta_saldo");
  assert.equal(link.searchParams.get("operation_id"), null);
  await saveGeneratedArtifact(accountId, generatedId, contractId, {
    format: "pdf", filename: "carta-de-saldo.pdf", markdown: "", clientId,
    documentType: "carta_saldo", company: { id: companyId, name: "Empresa sintética", values: {} },
  }, new Blob(["%PDF-1.4 synthetic"], { type: "application/pdf" }));
  const metadata = JSON.parse(requests[1].body.get("metadata"));
  assert.equal(metadata.client_id, clientId);
  assert.equal(metadata.document_type, "carta_saldo");
  assert.equal(metadata.company.id, companyId);
  assert.ok(!Object.hasOwn(metadata, "operation_id"));
});

test("individual letters use only saved company values for required fields", () => {
  assert.equal(companyProfileValue({}, "empresa_notario_nombre", false), "");
  assert.equal(companyProfileValue({}, "empresa_testigo_richard", false), "");
  assert.equal(companyProfileValue({ empresa_notario_nombre: " Notario sintético " }, "empresa_notario_nombre", false), "Notario sintético");
  assert.equal(companyProfileValue({}, "empresa_notario_nombre"), companyClauseDefaults.empresa_notario_nombre);
});

test("expediente document groups cover every selectable document in lending order", async () => {
  const { SELECTABLE_DOCUMENT_TYPES } = await import("../app/contratos/document-catalog.ts");
  const { expedienteDocumentGroups, expedienteDocumentPosition } = await import("../app/clientes/expediente-document-groups.ts");
  const types = expedienteDocumentGroups.flatMap(group => group.types);
  assert.equal(types[0], "solicitud_prestamo");
  assert.equal(types.length, SELECTABLE_DOCUMENT_TYPES.length + 1);
  assert.deepEqual(new Set(types.slice(1)), new Set(SELECTABLE_DOCUMENT_TYPES.map(document => document.id)));
  assert.deepEqual(expedienteDocumentGroups.map(group => group.types.length), [3, 4, 4, 3, 2, 3]);
  assert.equal(expedienteDocumentPosition("venta_condicional_seguro"), expedienteDocumentPosition("acto_seguro"));
  assert.equal(expedienteDocumentPosition(undefined), types.length);
});

test("the authorization letter calculates its distribution from saved amounts and describes a dealer", async () => {
  const { resolveDisbursementAuthorization } = await import("../app/contratos/disbursement-authorization.ts");
  const authOperation = {
    contract_date: "2026-06-23", signature_date: "2026-06-25",
    application: { requested_amount_minor: 75_000_000 },
    financing: { final_principal: { amount_minor: 96_250_000 } },
  };
  const result = resolveDisbursementAuthorization(authOperation, "Ana Pérez", {}, {
    cheque_entrega_tipo: "dealer",
    cheque_entrega_nombre: "Vehículos de prueba SRL",
    cheque_entrega_identificacion: "123456789",
    cheque_entrega_representante: "Pedro López",
    cheque_entrega_representante_cedula: "00000000001",
  });
  assert.deepEqual(result.issues, []);
  assert.equal(result.values.fecha_financiamiento, "2026-06-23");
  assert.equal(result.values.cheque_beneficiario, "ANA PÉREZ");
  assert.equal(result.values.cheque_entrega, "VEHÍCULOS DE PRUEBA SRL, RNC: 123-45678-9, representado por PEDRO LÓPEZ, cédula No. 000-0000000-1");
  assert.match(result.values.capital_desembolso, /^NOVECIENTOS SESENTA Y DOS MIL QUINIENTOS .+\(RD\$962,500\.00\)$/);
  assert.match(result.values.monto_cheque_desembolso, /\(RD\$750,000\.00\)$/);
  assert.match(result.values.monto_gps_desembolso, /\(RD\$20,000\.00\)$/);
  assert.match(result.values.remanente_desembolso, /^CIENTO NOVENTA Y DOS MIL QUINIENTOS .+\(RD\$192,500\.00\)$/);
  const [date] = buildContractTemplateFields("", [{ key: "fecha_financiamiento", occurrences: 1 }], "autorizacion_desembolso").fields;
  assert.equal(formatWordTemplateValue(date, result.values.fecha_financiamiento), "23/06/2026");
});

test("the authorization letter accepts an individual recipient and validates the company's GPS charge", async () => {
  const { resolveDisbursementAuthorization } = await import("../app/contratos/disbursement-authorization.ts");
  const authOperation = {
    signature_date: "2026-06-25", application: { requested_amount_minor: 90_000_000 },
    financing: { final_principal: { amount_minor: 90_000_000 } },
  };
  const recipient = {
    cheque_beneficiario: "María García", cheque_entrega_tipo: "persona",
    cheque_entrega_nombre: "Juan Mejía", cheque_entrega_identificacion: "000-0000000-2",
  };
  const result = resolveDisbursementAuthorization(authOperation, "Ana Pérez", { empresa_monto_gps_desembolso: "0" }, recipient);
  assert.deepEqual(result.issues, []);
  assert.equal(result.values.fecha_financiamiento, "2026-06-25");
  assert.equal(result.values.cheque_beneficiario, "MARÍA GARCÍA");
  assert.equal(result.values.cheque_entrega, "JUAN MEJÍA, cédula No. 000-0000000-2");
  assert.match(result.values.remanente_desembolso, /\(RD\$0\.00\)$/);
  assert.equal(resolveDisbursementAuthorization(authOperation, "Ana Pérez", {}, recipient).issues[0].key, "remanente_desembolso");
  assert.equal(resolveDisbursementAuthorization(authOperation, "Ana Pérez", { empresa_monto_gps_desembolso: "abc" }, recipient).issues[0].key,
    "empresa_monto_gps_desembolso");
});

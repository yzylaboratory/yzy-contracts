import type { Client } from "./clients-api";

type Position = readonly [x: number, top: number];
type Field = { id: string; label: string; when?: readonly [field: string, value: string] } & (
  { kind: "text" | "date" | "email" | "tel"; line: readonly [x: number, baseline: number, width: number] }
  | { kind: "choice"; options: readonly (readonly [label: string, mark: Position])[] }
);

function line(id: string, label: string, x: number, baseline: number, width: number, kind: "text" | "date" | "tel" | "email" = "text"): Field {
  return { id, label, kind, line: [x, baseline, width] };
}

function choice(id: string, label: string, options: readonly (readonly [string, Position])[]): Field {
  return { id, label, kind: "choice", options };
}

function declaration(id: string, label: string, yes: Position, no: Position, detailBaseline: number): Field[] {
  return [
    choice(id, label, [["Sí", yes], ["No", no]]),
    { ...line(id + "Detail", "Especifica la respuesta afirmativa", 474, detailBaseline, 108), when: [id, "Sí"] },
  ];
}

export const oneAllianceTitle = "Formulario de conocimiento · One Alliance";
export const oneAllianceSections: readonly { title: string; fields: readonly Field[] }[] = [
  { title: "Datos del formulario", fields: [
    choice("role", "Tipo de tercero", [
      ["Tomador", [29.3, 138]], ["Asegurado", [77.8, 138]], ["Beneficiario", [129.4, 138]],
      ["Afianzado", [183.9, 138]], ["Proveedor", [232, 138]], ["Empleado", [283.2, 138]], ["Apoderado", [335.4, 138]],
    ]),
    line("branch", "Sucursal", 388, 139, 193),
  ] },
  { title: "Información básica", fields: [
    choice("identityType", "Tipo de identificación", [
      ["Cédula", [29.5, 172.5]], ["Pasaporte", [82.3, 172.5]], ["ID residencia", [141.4, 172.5]],
    ]),
    line("identity", "Número de identificación", 200, 176, 75),
    line("identityExpiry", "Vencimiento de identificación", 284, 176, 83, "date"),
    line("name", "Nombres y apellidos", 377, 176, 204),
    choice("sex", "Sexo", [["Femenino", [29.5, 195.5]], ["Masculino", [52.8, 195.5]]]),
    line("birthDate", "Fecha de nacimiento", 88, 199, 103, "date"),
    line("birthCity", "Ciudad de nacimiento", 200, 199, 117),
    line("birthProvince", "Provincia de nacimiento", 327, 199, 116),
    line("nationality", "Nacionalidad", 454, 199, 127),
    line("profession", "Profesión", 28, 220, 259),
    line("position", "Ocupación o cargo", 297, 220, 284),
  ] },
  { title: "Trabajo", fields: [
    line("employer", "Empresa donde trabaja", 28, 240, 205),
    line("workAddress", "Dirección donde labora", 242, 240, 340),
    line("workCity", "Ciudad de trabajo", 28, 261, 205),
    line("workProvince", "Provincia de trabajo", 242, 261, 244),
    line("workPhone", "Teléfono de trabajo", 496, 261, 86, "tel"),
  ] },
  { title: "Domicilio y contacto", fields: [
    line("city", "Ciudad de residencia", 28, 296, 136),
    line("province", "Provincia de residencia", 175, 296, 103),
    line("country", "País de residencia", 288, 296, 103),
    line("phone", "Teléfono", 399, 296, 86, "tel"),
    line("mobile", "Celular", 496, 296, 86, "tel"),
    line("address", "Dirección de residencia", 28, 317, 250),
    line("sector", "Sector", 288, 317, 103),
    line("email", "Correo electrónico", 399, 317, 183, "email"),
    choice("contact", "Destino autorizado para las comunicaciones", [
      ["Trabajo", [418.5, 326.9]], ["Correo electrónico", [467, 326.9]], ["Residencia", [545.3, 326.9]],
    ]),
  ] },
  { title: "Actividad económica y finanzas", fields: [
    choice("activity", "Actividad económica", [
      ["Empleado/Asalariado", [29.2, 354.5]], ["Propietario/Socio", [125, 354.5]],
      ["Jubilado/Pensionado", [208.2, 354.5]], ["Inversionista/Prestamista", [302.4, 354.5]],
      ["Independiente", [411.4, 354.5]], ["Estudiante", [484.9, 354.5]], ["Ama de casa", [540.1, 354.5]], ["Otro", [29.2, 368.5]],
    ]),
    { ...line("activityOther", "Especifica la actividad económica", 74, 371, 508), when: ["activity", "Otro"] },
    choice("incomeRange", "Ingresos mensuales de la actividad principal", [
      ["Menos de RD$20 mil", [169.7, 398.5]], ["RD$20 mil a RD$50 mil", [264.4, 398.5]],
      ["RD$50 mil a RD$100 mil", [364, 389.9]], ["Más de RD$100 mil", [475.8, 389.4]],
    ]),
    line("otherIncome", "Otros ingresos promedio mensual en RD$", 147, 417, 92),
    line("otherIncomeSource", "Actividad económica de otros ingresos", 28, 442, 554),
  ] },
  { title: "Declaraciones", fields: [
    ...declaration("publicResources", "¿Ha manejado o maneja recursos públicos durante los últimos 3 años?", [291.5, 452.5], [314.1, 452.5], 455),
    ...declaration("publicOffice", "¿Ha poseído o posee algún grado de poder público durante los últimos 3 años?", [291.5, 465], [314.1, 465], 468),
    ...declaration("publicFamily", "¿Es afirmativa alguna respuesta anterior para su cónyuge, padres, abuelos, hijos, nietos, suegros, nueras o yernos?", [291.5, 480], [314.1, 480], 483),
  ] },
  { title: "Solicitud de seguro", fields: [
    choice("insurance", "Ramo", [
      ["Personas", [61.2, 508.5]], ["Generales", [112.9, 508.5]],
      ["Fianzas", [168.6, 508.5]], ["Otro", [217.2, 508.5]],
    ]),
    { ...line("insuranceOther", "Especifica el ramo", 278, 511, 303), when: ["insurance", "Otro"] },
    line("date", "Fecha del formulario", 32, 709, 278, "date"),
    line("verifierCode", "Código de quien verifica el formulario", 324, 709, 258),
  ] },
];

export type OneAllianceValues = Record<string, string>;

export function oneAllianceClientValues(client: Client): OneAllianceValues {
  const profile = client.profile;
  const identity = client.identity ?? "";
  return {
    name: client.name,
    identity,
    identityType: /^(?:\d{11}|\d{3}-\d{7}-\d)$/.test(identity.trim()) ? "Cédula" : "",
    nationality: profile?.nationality ?? "",
    position: profile?.position ?? "",
    employer: profile?.employer ?? "",
    workAddress: profile?.work_address ?? "",
    workPhone: profile?.work_phone ?? "",
    phone: client.phone ?? "",
    address: client.address ?? "",
    email: client.email ?? "",
    otherIncome: profile?.other_income ?? "",
    otherIncomeSource: profile?.other_income_source ?? "",
  };
}

export function oneAllianceFieldVisible(field: Field, values: OneAllianceValues) {
  return !field.when || values[field.when[0]] === field.when[1];
}

function calendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

export function oneAllianceErrors(values: OneAllianceValues) {
  const errors: OneAllianceValues = {};
  for (const { fields } of oneAllianceSections) {
    for (const field of fields) {
      if (!oneAllianceFieldVisible(field, values)) continue;
      const value = values[field.id]?.trim() ?? "";
      if (!value) errors[field.id] = "Completa este campo.";
      else if (field.kind === "choice" && !field.options.some(([option]) => option === value)) errors[field.id] = "Selecciona una opción.";
      else if (field.kind === "date" && !calendarDate(value)) errors[field.id] = "Indica una fecha válida.";
      else if (field.kind === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) errors[field.id] = "Indica un correo válido.";
    }
  }
  return errors;
}

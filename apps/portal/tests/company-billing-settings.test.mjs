import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const root = new URL("../", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    const path = specifier.startsWith("@/") ? new URL(specifier.slice(2), root).href : specifier;
    try {
      return nextResolve(path, context);
    } catch (error) {
      if (!path.endsWith(".ts") && !path.endsWith(".tsx") && !path.startsWith("node:")) {
        try { return nextResolve(`${path}.ts`, context); } catch { return nextResolve(`${path}/index.ts`, context); }
      }
      throw error;
    }
  },
});

const { billingAccountBody, billingSettingsDraft, parseBillingSettings } = await import("../app/facturacion/billing-account-settings.ts");

const valid = { dueDay: "30", graceDays: "1", reminderDays: "15, 7, 2", contactEmail: "  cobros@example.com " };

test("valid schedule parses to API names", () => {
  const result = parseBillingSettings(valid);
  assert.deepEqual(result.value, {
    due_day: 30,
    grace_days: 1,
    reminder_days_before_due: [15, 7, 2],
    billing_contact_email: "cobros@example.com",
  });
});

test("default due day and empty email serialize as null", () => {
  const result = parseBillingSettings({ ...valid, dueDay: "default", contactEmail: "" });
  assert.equal(result.value.due_day, null);
  assert.equal(result.value.billing_contact_email, null);
});

test("invalid inputs are rejected per field", () => {
  const cases = [
    [{ dueDay: "0" }, "dueDay"],
    [{ dueDay: "32" }, "dueDay"],
    [{ graceDays: "0" }, "graceDays"],
    [{ graceDays: "1.5" }, "graceDays"],
    [{ reminderDays: "31" }, "reminderDays"],
    [{ reminderDays: "7, 7" }, "reminderDays"],
    [{ reminderDays: "abc" }, "reminderDays"],
    [{ contactEmail: "no-es-correo" }, "contactEmail"],
  ];
  for (const [patch, field] of cases) {
    const result = parseBillingSettings({ ...valid, ...patch });
    assert.ok(result.errors?.[field], `expected error on ${field} for ${JSON.stringify(patch)}`);
  }
});

test("body keeps existing companies, prices and manager", () => {
  const account = {
    id: "a1",
    name: "Cuenta",
    manager_user_id: "u1",
    starts_on: "2026-01-01",
    monthly_total_minor: 0,
    companies: [
      { id: "c1", name: "Uno", price_usd_minor: null, unit_price_minor: 1 },
      { id: "c2", name: "Dos", price_usd_minor: 9000, unit_price_minor: 2 },
    ],
  };
  const body = billingAccountBody(account, parseBillingSettings(valid).value);
  assert.deepEqual(body.company_ids, ["c1", "c2"]);
  assert.deepEqual(body.company_prices, [
    { company_id: "c1", price_usd_minor: null },
    { company_id: "c2", price_usd_minor: 9000 },
  ]);
  assert.equal(body.manager_user_id, "u1");
  assert.equal(body.due_day, 30);
});

test("missing API fields fall back to model defaults in the draft", () => {
  const draft = billingSettingsDraft({ id: "a", name: "n", manager_user_id: "u", starts_on: "2026-01-01", monthly_total_minor: 0, companies: [] });
  assert.deepEqual(draft, { dueDay: "default", graceDays: "5", reminderDays: "3", contactEmail: "" });
});

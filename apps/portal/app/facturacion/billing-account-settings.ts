import type { BillingAccount, BillingAccountInput } from "./billing-api";

export const defaultDueDay = 10;
export const defaultGraceDays = 5;
export const defaultReminderDays = [3];
export const defaultOption = "default";

export type BillingSettingsDraft = {
  dueDay: string;
  graceDays: string;
  reminderDays: string;
  contactEmail: string;
};

export type BillingSettingsErrors = Partial<Record<keyof BillingSettingsDraft, string>>;

export type BillingSettingsParsed = {
  due_day: number | null;
  grace_days: number;
  reminder_days_before_due: number[];
  billing_contact_email: string | null;
};

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

function integerInRange(raw: string, min: number, max: number) {
  if (!/^\d+$/u.test(raw)) return null;
  const value = Number(raw);
  return value >= min && value <= max ? value : null;
}

/** Builds the draft shown in the form from a stored account. Missing fields (API not yet deployed) use the model defaults. */
export function billingSettingsDraft(account: BillingAccount): BillingSettingsDraft {
  const {
    due_day,
    grace_days = defaultGraceDays,
    reminder_days_before_due = defaultReminderDays,
    billing_contact_email = "",
  } = account;
  return {
    dueDay: due_day == null ? defaultOption : String(due_day),
    graceDays: String(grace_days),
    reminderDays: reminder_days_before_due.join(", "),
    contactEmail: billing_contact_email === null ? "" : billing_contact_email,
  };
}

function parseReminderDays(value: string): { days: number[]; error?: string } {
  const tokens = value.split(/[\s,;]+/u).filter(Boolean);
  const days: number[] = [];
  for (const token of tokens) {
    const day = integerInRange(token, 1, 30);
    if (day === null) {
      return { days, error: "Usa números del 1 al 30 separados por coma." };
    }
    if (days.includes(day)) {
      return { days, error: "No repitas un recordatorio." };
    }
    days.push(day);
  }
  return { days };
}

function validBillingEmail(email: string) {
  return email.length <= 254 && (email === "" || emailPattern.test(email));
}

export function parseBillingSettings(draft: BillingSettingsDraft): { value: BillingSettingsParsed } | { errors: BillingSettingsErrors } {
  const errors: BillingSettingsErrors = {};
  const due_day = integerInRange(draft.dueDay, 1, 31);
  if (due_day === null && draft.dueDay !== defaultOption) errors.dueDay = "Elige un día del 1 al 31.";

  const grace_days = integerInRange(draft.graceDays.trim(), 1, 31);
  if (grace_days === null) errors.graceDays = "Escribe un número de días del 1 al 31.";

  const reminders = parseReminderDays(draft.reminderDays);
  if (reminders.error) errors.reminderDays = reminders.error;
  const email = draft.contactEmail.trim();
  if (!validBillingEmail(email)) errors.contactEmail = "Escribe un correo válido o déjalo vacío.";

  if (Object.keys(errors).length) return { errors };
  return {
    value: {
      due_day,
      grace_days: grace_days as number,
      reminder_days_before_due: reminders.days,
      billing_contact_email: email || null,
    },
  };
}

/**
 * Serializes the full account body. Keeps the existing name, manager, companies and their price
 * overrides exactly as stored so saving the schedule never resets prices or companies.
 */
export function billingAccountBody(account: BillingAccount, settings: BillingSettingsParsed): BillingAccountInput {
  return {
    name: account.name,
    manager_user_id: account.manager_user_id,
    company_ids: account.companies.map(company => company.id),
    company_prices: account.companies.map(company => ({ company_id: company.id, price_usd_minor: company.price_usd_minor })),
    ...settings,
  };
}

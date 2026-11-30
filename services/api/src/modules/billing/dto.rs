use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Deserializer, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;
use validator::Validate;

#[derive(Serialize, ToSchema)]
pub struct BillingAccount {
    pub id: Uuid,
    /// Dedicated company. Null for legacy accounts.
    pub company_id: Option<Uuid>,
    pub name: String,
    pub manager_user_id: Uuid,
    pub starts_on: NaiveDate,
    pub companies: Vec<BillingCompany>,
    pub monthly_total_minor: i64,
    /// Day of the month invoices are due. Null keeps the legacy day 10.
    #[schema(required = true)]
    pub due_day: Option<i16>,
    /// Days after the due date until the workspace is suspended.
    pub grace_days: i16,
    /// Reminders sent this many days before the due date.
    pub reminder_days_before_due: Vec<i16>,
    /// Destination for billing reminders.
    #[schema(required = true)]
    pub billing_contact_email: Option<String>,
}

#[derive(Serialize, ToSchema, Deserialize)]
pub struct BillingCompany {
    pub id: Uuid,
    pub name: String,
    /// Override in USD cents. Null uses the global membership price.
    #[schema(required = true)]
    pub price_usd_minor: Option<i32>,
    /// Effective monthly price in DOP cents after applying the exchange rate.
    pub unit_price_minor: i32,
}

#[derive(Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum InvoiceState {
    Pending,
    InReview,
    Paid,
}

#[derive(Debug, Clone, Copy, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum BillingAlertKind {
    /// Day 7–9: unpaid invoice approaching the due date.
    PaymentReminder,
    /// Day 10: payment due today.
    DueToday,
    /// Day 11–14: past due, service still available.
    Overdue,
    /// Day 15+: workspace suspended until payment or transfer review.
    Suspended,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct BillingAlert {
    pub kind: BillingAlertKind,
    pub invoice_id: Uuid,
    pub account_name: String,
    pub due_on: NaiveDate,
    /// First day the workspace is suspended for this invoice.
    pub suspend_on: NaiveDate,
    pub total_minor: i64,
}

#[derive(Serialize, ToSchema, Deserialize)]
pub struct InvoiceLine {
    pub company_id: Uuid,
    pub company_name: String,
    pub unit_price_minor: i32,
}

#[derive(Serialize, ToSchema)]
pub struct BillingInvoice {
    pub id: Uuid,
    pub account_id: Uuid,
    pub account_name: String,
    pub period: NaiveDate,
    pub due_on: NaiveDate,
    /// First day the workspace is suspended for this invoice.
    pub suspend_on: NaiveDate,
    pub state: InvoiceState,
    pub is_overdue: bool,
    pub total_minor: i64,
    pub months: i16,
    pub discount_minor: i64,
    pub renewal_month_limit: i16,
    pub transfer_memo: String,
    pub lines: Vec<InvoiceLine>,
    pub transfer_reference: Option<String>,
    pub transfer_report_id: Option<Uuid>,
    pub transfer_reported_at: Option<DateTime<Utc>>,
    pub paid_at: Option<DateTime<Utc>>,
}

#[derive(Clone, Serialize, ToSchema, sqlx::FromRow)]
pub struct BankAccount {
    pub bank_name: String,
    pub account_holder: String,
    pub account_type: String,
    pub account_number: String,
}

#[derive(Serialize, ToSchema)]
pub struct BankAccountSettings {
    #[schema(required = true)]
    pub bank_account: Option<BankAccount>,
    #[schema(required = true)]
    pub revision: Option<Uuid>,
    #[schema(required = true)]
    pub updated_at: Option<DateTime<Utc>>,
}

#[derive(Clone, Serialize, ToSchema, sqlx::FromRow)]
pub struct BillingPricing {
    /// Default membership price per company in USD cents (15000 = USD 150.00).
    pub price_usd_minor: i32,
    /// DOP per 1 USD in milli-units (60000 = 60.000 DOP).
    pub exchange_rate_milli: i32,
    /// Default company line in DOP cents: round(price_usd_minor * exchange_rate_milli / 1000).
    pub unit_price_minor: i32,
    #[schema(required = true)]
    pub revision: Option<Uuid>,
    #[schema(required = true)]
    pub updated_at: Option<DateTime<Utc>>,
}

#[derive(Deserialize, ToSchema, Validate)]
#[serde(deny_unknown_fields)]
pub struct BillingPricingInput {
    #[validate(range(min = 1))]
    #[schema(minimum = 1)]
    pub price_usd_minor: i32,
    #[validate(range(min = 1))]
    #[schema(minimum = 1)]
    pub exchange_rate_milli: i32,
    #[serde(deserialize_with = "Deserialize::deserialize")]
    #[schema(required = true)]
    pub expected_revision: Option<Uuid>,
}

#[derive(Deserialize, ToSchema, Validate)]
#[serde(deny_unknown_fields)]
pub struct BankAccountInput {
    #[validate(length(min = 1, max = 120))]
    #[schema(min_length = 1, max_length = 120)]
    pub bank_name: String,
    #[validate(length(min = 1, max = 200))]
    #[schema(min_length = 1, max_length = 200)]
    pub account_holder: String,
    #[validate(length(min = 1, max = 60))]
    #[schema(min_length = 1, max_length = 60)]
    pub account_type: String,
    #[validate(length(min = 1, max = 64))]
    #[schema(min_length = 1, max_length = 64)]
    pub account_number: String,
    #[serde(deserialize_with = "Deserialize::deserialize")]
    #[schema(required = true)]
    pub expected_revision: Option<Uuid>,
}

#[derive(Serialize, ToSchema)]
pub struct BillingOverview {
    pub accounts: Vec<BillingAccount>,
    pub invoices: Vec<BillingInvoice>,
    pub bank_account: Option<BankAccount>,
    pub pricing: BillingPricing,
}

#[derive(Serialize, ToSchema)]
pub struct BillingAccountList {
    pub items: Vec<BillingAccount>,
    pub page: i64,
    pub per_page: i64,
    pub total: i64,
}

#[derive(Serialize, ToSchema)]
pub struct BillingInvoiceList {
    pub items: Vec<BillingInvoice>,
    pub page: i64,
    pub per_page: i64,
    pub total: i64,
}

#[derive(Deserialize, Serialize, ToSchema, Validate)]
pub struct CompanyPriceInput {
    pub company_id: Uuid,
    /// Null clears the override and uses the global membership price.
    #[schema(required = true)]
    pub price_usd_minor: Option<i32>,
}

#[derive(Deserialize, ToSchema, Validate)]
pub struct AccountInput {
    #[validate(length(min = 1, max = 200))]
    pub name: String,
    pub manager_user_id: Uuid,
    #[validate(length(max = 100))]
    pub company_ids: Vec<Uuid>,
    /// Optional USD price overrides for companies on this account.
    #[serde(default)]
    #[validate(length(max = 100))]
    pub company_prices: Vec<CompanyPriceInput>,
    /// Omitted keeps the saved value (new accounts: legacy day 10). Null clears it.
    #[serde(default, deserialize_with = "nullable_patch")]
    #[schema(value_type = Option<i16>, minimum = 1, maximum = 31)]
    pub due_day: Option<Option<i16>>,
    /// Omitted keeps the saved value (new accounts: 5). Integer from 1 to 31; null is rejected.
    #[serde(default, deserialize_with = "nullable_patch")]
    #[schema(value_type = i16, minimum = 1, maximum = 31)]
    pub grace_days: Option<Option<i16>>,
    /// Omitted keeps the saved value (new accounts: [3]). Distinct integers from 1 to 30; null is rejected.
    #[serde(default, deserialize_with = "nullable_patch")]
    #[schema(value_type = Vec<i16>)]
    pub reminder_days_before_due: Option<Option<Vec<i16>>>,
    /// Omitted keeps the saved value. Null clears it.
    #[serde(default, deserialize_with = "nullable_patch")]
    #[schema(value_type = Option<String>, max_length = 254)]
    pub billing_contact_email: Option<Option<String>>,
}

fn nullable_patch<'de, D, T>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

#[derive(Deserialize, ToSchema, Validate)]
pub struct CreateAccount {
    #[serde(flatten)]
    #[validate(nested)]
    pub account: AccountInput,
    pub starts_on: Option<NaiveDate>,
}

#[derive(Deserialize, ToSchema, Validate)]
#[serde(deny_unknown_fields)]
pub struct TransferInput {
    #[validate(length(min = 1, max = 100))]
    pub reference: String,
    #[validate(range(min = 1, max = 12))]
    #[schema(minimum = 1, maximum = 12)]
    pub months: Option<i16>,
    #[validate(range(min = 1))]
    #[schema(minimum = 1)]
    pub expected_total_minor: Option<i64>,
}

#[derive(Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum VerificationDecision {
    Confirm,
    Reject,
}

#[derive(Deserialize, ToSchema, Validate)]
#[serde(deny_unknown_fields)]
pub struct VerificationInput {
    pub decision: VerificationDecision,
    pub report_id: Uuid,
}

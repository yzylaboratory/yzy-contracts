mod common;

use chrono::{Datelike, Days, NaiveDate};
use common::{TestApp, TestUser};
use serde_json::json;
use sqlx::types::Json;
use uuid::Uuid;
use yzy_contracts_api::{modules::billing::repository, workers::billing::BillingWorker};

async fn today(app: &TestApp) -> NaiveDate {
    sqlx::query_scalar("SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'America/Santo_Domingo')::date")
        .fetch_one(&app.admin)
        .await
        .unwrap()
}

/// Account and company in the schema the app serves (search_path is set on `admin`).
async fn seed_account(
    app: &TestApp,
    manager: TestUser,
    reminder_days: &[i16],
    starts_on: NaiveDate,
) -> (Uuid, Uuid) {
    let name = format!("Empresa {}", Uuid::new_v4());
    let company: Uuid = sqlx::query_scalar(
        "INSERT INTO companies (owner_id, name, variable_values) VALUES ($1, $2, $3) RETURNING id",
    )
    .bind(manager.id)
    .bind(&name)
    .bind(Json(json!({"empresa_razon_social": name})))
    .fetch_one(&app.admin)
    .await
    .unwrap();
    let account: Uuid = sqlx::query_scalar(
        "INSERT INTO billing_accounts (name, manager_user_id, starts_on, reminder_days_before_due)
         VALUES ('Cuenta de prueba', $1, $2, $3) RETURNING id",
    )
    .bind(manager.id)
    .bind(starts_on)
    .bind(reminder_days)
    .fetch_one(&app.admin)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO billing_account_companies (account_id, company_id, starts_on) VALUES ($1, $2, $3)",
    )
    .bind(account)
    .bind(company)
    .bind(starts_on)
    .execute(&app.admin)
    .await
    .unwrap();
    (account, company)
}

async fn seed_invoice(
    app: &TestApp,
    account: Uuid,
    company: Uuid,
    period: NaiveDate,
    due_on: NaiveDate,
    paid: bool,
) -> Uuid {
    let suspend_on = due_on + Days::new(5);
    let invoice: Uuid = sqlx::query_scalar(
        "INSERT INTO billing_invoices (account_id, period, due_on, suspend_on, transfer_memo, paid_at)
         VALUES ($1, $2, $3, $4, $5, CASE WHEN $6 THEN now() END) RETURNING id",
    )
    .bind(account)
    .bind(period)
    .bind(due_on)
    .bind(suspend_on)
    .bind(format!("YZY-{}", Uuid::new_v4().simple()))
    .bind(paid)
    .fetch_one(&app.admin)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO billing_invoice_lines (invoice_id, company_id, company_name, unit_price_minor)
         VALUES ($1, $2, 'Empresa de prueba', 100000)",
    )
    .bind(invoice)
    .bind(company)
    .execute(&app.admin)
    .await
    .unwrap();
    invoice
}

async fn queued(app: &TestApp, invoice: Uuid) -> Vec<(String, NaiveDate)> {
    sqlx::query_as(
        "SELECT kind, scheduled_for FROM billing_reminders WHERE invoice_id = $1
         ORDER BY kind, scheduled_for",
    )
    .bind(invoice)
    .fetch_all(&app.admin)
    .await
    .unwrap()
}

#[tokio::test]
async fn reminder_is_queued_on_its_day_once_and_dedups_by_day() {
    let app = TestApp::start().await;
    let manager = app.pending_user().await;
    let day = today(&app).await;
    let period = day.with_day(1).unwrap();
    // Reminder 3 days before due falls today; the due day and the 1-day reminder do not.
    let (account, company) = seed_account(&app, manager, &[3, 1], period).await;
    let due = day + Days::new(3);
    let invoice = seed_invoice(&app, account, company, period, due, false).await;

    let first = repository::enqueue_due_reminders(&app.admin).await.unwrap();
    assert!(first >= 1);
    let reminders: Vec<_> = queued(&app, invoice)
        .await
        .into_iter()
        .filter(|(kind, _)| kind == "reminder")
        .collect();
    assert_eq!(reminders, [("reminder".to_string(), day)]);
    assert!(
        queued(&app, invoice)
            .await
            .iter()
            .all(|(kind, _)| kind != "due")
    );

    let before = queued(&app, invoice).await;
    let second = repository::enqueue_due_reminders(&app.admin).await.unwrap();
    assert_eq!(second, 0);
    assert_eq!(queued(&app, invoice).await, before);
}

#[tokio::test]
async fn future_and_paid_invoices_are_not_queued_outside_their_period() {
    let app = TestApp::start().await;
    let manager = app.pending_user().await;
    let day = today(&app).await;
    let period = day.with_day(1).unwrap();
    let next_period = (period + Days::new(31)).with_day(1).unwrap();
    let (account, company) = seed_account(&app, manager, &[3, 15], period).await;

    // Prepaid renewal for a future period: its reminders must wait for that period.
    let future = seed_invoice(
        &app,
        account,
        company,
        next_period,
        next_period + Days::new(9),
        false,
    )
    .await;
    // Paid before its due date: nothing is owed, so nothing is sent.
    let paid = seed_invoice(&app, account, company, period, day, true).await;

    repository::enqueue_due_reminders(&app.admin).await.unwrap();
    assert!(queued(&app, future).await.is_empty());
    assert!(queued(&app, paid).await.is_empty());
}

#[tokio::test]
async fn calendar_change_queues_no_burst_of_past_notices() {
    let app = TestApp::start().await;
    let manager = app.pending_user().await;
    let day = today(&app).await;
    let period = day.with_day(1).unwrap();
    // Payment reminders catch up one day, while issuance catches up for the month.
    let every_day: Vec<i16> = (1..=30).collect();
    let (account, company) = seed_account(&app, manager, &every_day, period).await;
    let invoice = seed_invoice(&app, account, company, period, day + Days::new(3), false).await;

    repository::enqueue_due_reminders(&app.admin).await.unwrap();
    let rows = queued(&app, invoice).await;
    let window = [day - Days::new(1), day];
    assert!(rows.contains(&("issued".to_string(), period)), "{rows:?}");
    assert!(rows.len() <= 3, "{rows:?}");
    assert!(
        rows.iter()
            .all(|(kind, on)| kind == "issued" || window.contains(on)),
        "{rows:?}"
    );
}

#[tokio::test]
async fn catches_up_on_due_and_overdue_after_an_outage() {
    let app = TestApp::start().await;
    let manager = app.pending_user().await;
    let day = today(&app).await;
    let due = day - Days::new(3);
    let period = due.with_day(1).unwrap();
    let (account, company) = seed_account(&app, manager, &[3], period).await;
    let invoice = seed_invoice(&app, account, company, period, due, false).await;

    repository::enqueue_due_reminders(&app.admin).await.unwrap();
    assert_eq!(
        queued(&app, invoice).await,
        [
            ("due".to_string(), due),
            ("issued".to_string(), period),
            ("overdue".to_string(), due + Days::new(1)),
        ]
    );
}

#[tokio::test]
async fn development_queues_reminders_and_never_sends() {
    let app = TestApp::start_development(&[]).await;
    let manager = app.pending_user().await;
    let day = today(&app).await;
    let period = day.with_day(1).unwrap();
    let (account, company) = seed_account(&app, manager, &[3], period).await;
    let invoice = seed_invoice(&app, account, company, period, day + Days::new(3), false).await;

    repository::enqueue_due_reminders(&app.admin).await.unwrap();
    assert!(
        queued(&app, invoice)
            .await
            .iter()
            .any(|(kind, on)| kind == "reminder" && *on == day)
    );

    // DEV has no notification configuration: the worker records the refusal and sends nothing.
    BillingWorker::new(app.state.clone()).tick().await.unwrap();
    let (sent_at, last_error): (Option<chrono::DateTime<chrono::Utc>>, Option<String>) =
        sqlx::query_as(
            "SELECT sent_at, last_error FROM billing_reminders
             WHERE invoice_id = $1 AND kind = 'reminder'",
        )
        .bind(invoice)
        .fetch_one(&app.admin)
        .await
        .unwrap();
    assert!(sent_at.is_none());
    assert!(
        last_error
            .unwrap()
            .contains("required to send billing reminders")
    );
}

const MIGRATION: &str =
    include_str!("../../../supabase/migrations/20261130120000_billing_reminder_schedule.sql");
const MARTINEZ_EMAIL: &str = "creditoycobrosmartinez@gmail.com";

/// The production-only DO block of the migration, run as the migration would run it.
fn production_block(sql: &str) -> String {
    sql[sql
        .find("DO $$")
        .expect("migration has the production block")..]
        .to_string()
}

async fn seed_martinez(app: &TestApp, manager: TestUser) -> (Uuid, Uuid) {
    let name = "Inversiones Martínez Rosario SRL";
    let company: Uuid = sqlx::query_scalar(
        "INSERT INTO companies (owner_id, name, variable_values) VALUES ($1, $2, $3) RETURNING id",
    )
    .bind(manager.id)
    .bind(name)
    .bind(Json(json!({"empresa_razon_social": name})))
    .fetch_one(&app.admin)
    .await
    .unwrap();
    let (account, _) = seed_account(
        app,
        manager,
        &[3],
        NaiveDate::from_ymd_opt(2026, 11, 1).unwrap(),
    )
    .await;
    sqlx::query("UPDATE billing_accounts SET company_id = $1 WHERE id = $2")
        .bind(company)
        .bind(account)
        .execute(&app.admin)
        .await
        .unwrap();
    (account, company)
}

#[tokio::test]
async fn martinez_december_notice_goes_once_to_the_explicit_recipient() {
    let app = TestApp::start().await;
    let manager = app.pending_user().await;
    let (account, company) = seed_martinez(&app, manager).await;
    let december = NaiveDate::from_ymd_opt(2026, 12, 1).unwrap();
    let invoice = seed_invoice(
        &app,
        account,
        company,
        december,
        NaiveDate::from_ymd_opt(2026, 12, 10).unwrap(),
        false,
    )
    .await;
    // Issued before the migration: its issued notice already went to the manager.
    sqlx::query(
        "INSERT INTO billing_reminders (invoice_id, kind, scheduled_for, dedup_key, sent_at)
         VALUES ($1, 'issued', $2, $1::text || ':issued', now())",
    )
    .bind(invoice)
    .bind(december)
    .execute(&app.admin)
    .await
    .unwrap();

    let block = production_block(MIGRATION);
    sqlx::raw_sql(sqlx::AssertSqlSafe(block.clone()))
        .execute(&app.admin)
        .await
        .unwrap();
    sqlx::raw_sql(sqlx::AssertSqlSafe(block))
        .execute(&app.admin)
        .await
        .unwrap();

    let contact: Option<String> =
        sqlx::query_scalar("SELECT billing_contact_email FROM billing_accounts WHERE id = $1")
            .bind(account)
            .fetch_one(&app.admin)
            .await
            .unwrap();
    assert_eq!(contact.as_deref(), Some(MARTINEZ_EMAIL));
    let explicit: Vec<(String, Option<String>)> = sqlx::query_as(
        "SELECT kind, recipient_email FROM billing_reminders
         WHERE invoice_id = $1 AND recipient_email IS NOT NULL",
    )
    .bind(invoice)
    .fetch_all(&app.admin)
    .await
    .unwrap();
    assert_eq!(
        explicit,
        [("issued".to_string(), Some(MARTINEZ_EMAIL.to_string()))]
    );
    let issued: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM billing_reminders WHERE invoice_id = $1 AND kind = 'issued'",
    )
    .bind(invoice)
    .fetch_one(&app.admin)
    .await
    .unwrap();
    assert_eq!(issued, 2, "legacy notice kept, one explicit notice added");
}

#[tokio::test]
async fn development_never_runs_the_martinez_notice() {
    let app = TestApp::start_development(&[]).await;
    let manager = app.pending_user().await;
    let (account, company) = seed_martinez(&app, manager).await;
    let december = NaiveDate::from_ymd_opt(2026, 12, 1).unwrap();
    let invoice = seed_invoice(
        &app,
        account,
        company,
        december,
        NaiveDate::from_ymd_opt(2026, 12, 10).unwrap(),
        false,
    )
    .await;

    let block =
        yzy_contracts_api::infrastructure::schema::development_sql(&production_block(MIGRATION));
    sqlx::raw_sql(sqlx::AssertSqlSafe(block))
        .execute(&app.admin)
        .await
        .unwrap();

    let contact: Option<String> =
        sqlx::query_scalar("SELECT billing_contact_email FROM billing_accounts WHERE id = $1")
            .bind(account)
            .fetch_one(&app.admin)
            .await
            .unwrap();
    assert!(contact.is_none());
    assert!(queued(&app, invoice).await.is_empty());
}

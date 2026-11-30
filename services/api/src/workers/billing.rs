use anyhow::Context;
use reqwest::Client;
use tokio::sync::watch;

use crate::{app_state::AppState, config::BillingMailConfig, modules::billing::repository};

mod issued_email;

pub struct BillingWorker {
    state: AppState,
    http: Client,
}

impl BillingWorker {
    pub fn new(state: AppState) -> Self {
        Self {
            state,
            http: Client::new(),
        }
    }

    pub async fn run(&self, mut stop: watch::Receiver<bool>) {
        tracing::info!("billing worker started");
        loop {
            if *stop.borrow() {
                break;
            }
            if let Err(error) = self.tick().await {
                tracing::error!(error = format!("{error:#}"), "billing worker tick failed");
            }
            tokio::select! {
                _ = tokio::time::sleep(self.state.config.worker_poll_interval) => {}
                _ = stop.changed() => {}
            }
        }
        tracing::info!("billing worker stopped");
    }

    pub async fn tick(&self) -> anyhow::Result<()> {
        let db = &self.state.db;
        if repository::claim_daily_maintenance(db)
            .await
            .context("claim daily billing maintenance")?
        {
            let mut tx = db.begin().await.context("begin billing maintenance")?;
            repository::lock_assignments(&mut tx)
                .await
                .context("lock billing assignments")?;
            repository::issue_invoices(&mut *tx, None, None)
                .await
                .context("issue monthly invoices")?;
            tx.commit().await.context("commit invoice issuance")?;
            let queued = repository::enqueue_due_reminders(db)
                .await
                .context("enqueue billing reminders")?;
            tracing::info!(queued, "billing daily maintenance finished");
        }

        while let Some(job) = repository::claim_reminder(db)
            .await
            .context("claim billing reminder")?
        {
            match self.send_reminder(&job).await {
                Ok(()) => {
                    repository::mark_reminder_sent(db, job.id)
                        .await
                        .context("mark reminder sent")?;
                }
                Err(error) => {
                    let message = format!("{error:#}");
                    tracing::error!(reminder_id = %job.id, error = %message, "billing reminder failed");
                    repository::mark_reminder_failed(db, job.id, &message)
                        .await
                        .context("mark reminder failed")?;
                }
            }
        }
        Ok(())
    }

    async fn send_reminder(&self, job: &repository::ReminderJob) -> anyhow::Result<()> {
        let mail = self
            .state
            .config
            .billing_mail
            .as_ref()
            .context(
                "YZY_NOTIFICATIONS_URL, YZY_NOTIFICATIONS_TOKEN and BILLING_PORTAL_URL are required to send billing reminders",
            )?;
        let email = job.recipient_email.as_deref().context(
            "billing reminder has no recipient: no explicit, contact or confirmed manager email",
        )?;
        send_via_notifications(&self.http, mail, email, job).await
    }
}

fn reminder_copy(job: &repository::ReminderJob, mail: &BillingMailConfig) -> (String, String) {
    let amount = format_dop(job.total_minor);
    let due = job.due_on.format("%d/%m/%Y");
    let grace_end = grace_end_label(job);
    let portal = mail.portal_url.trim_end_matches('/');
    let link = format!("{portal}/facturacion");
    match job.kind.as_str() {
        "issued" => (
            format!("Factura de membresía lista — {}", job.account_name),
            format!(
                "Se emitió la factura de {} por {}.\nVence el {}.\nFin del período de gracia: {} a las 12:00 a. m. (hora de Santo Domingo).\nConcepto: {}\nPaga aquí: {}\n",
                job.account_name, amount, due, grace_end, job.transfer_memo, link
            ),
        ),
        "reminder" => (
            format!("Recordatorio de pago — {}", job.account_name),
            format!(
                "Tu membresía de {} tiene un pago pendiente de {}.\nVence el {}.\nFin del período de gracia: {} a las 12:00 a. m. (hora de Santo Domingo).\nPaga aquí: {}\n",
                job.account_name, amount, due, grace_end, link
            ),
        ),
        "due" => (
            format!("Vence hoy — {}", job.account_name),
            format!(
                "Hoy vence el pago de {} por {}.\nFin del período de gracia: {} a las 12:00 a. m. (hora de Santo Domingo).\nSi ya transferiste, reporta la referencia en Membresía.\n{}\n",
                job.account_name, amount, grace_end, link
            ),
        ),
        _ => (
            format!("Pago vencido — {}", job.account_name),
            format!(
                "El pago de {} por {} está vencido (vencía el {}).\nFin del período de gracia: {} a las 12:00 a. m. (hora de Santo Domingo).\n{}\n",
                job.account_name, amount, due, grace_end, link
            ),
        ),
    }
}

fn grace_end_label(job: &repository::ReminderJob) -> String {
    job.suspend_on.format("%d/%m/%Y").to_string()
}

fn format_dop(minor: i64) -> String {
    let major = minor as f64 / 100.0;
    format!("RD${major:.2}")
}

async fn send_via_notifications(
    http: &Client,
    mail: &BillingMailConfig,
    to: &str,
    job: &repository::ReminderJob,
) -> anyhow::Result<()> {
    let url = format!("{}/v1/emails", mail.notifications_url);
    let (subject, text) = reminder_copy(job, mail);
    let html = (job.kind == "issued").then(|| {
        let portal = mail.portal_url.trim_end_matches('/');
        issued_email::render(
            &job.account_name,
            &format_dop(job.total_minor),
            &job.due_on.format("%d/%m/%Y").to_string(),
            &grace_end_label(job),
            &job.transfer_memo,
            portal,
            portal,
        )
    });
    let response = http
        .post(&url)
        .header("X-Internal-Service-Token", &mail.service_token)
        .header("X-Yzy-Source-Service", "yzy-contracts-api")
        .header("X-Correlation-Id", job.id.to_string())
        .header("Idempotency-Key", format!("billing-reminder-{}", job.id))
        .json(&serde_json::json!({
            "product": mail.product,
            "to": [to],
            "subject": subject,
            "text": text,
            "html": html,
            "kind": format!("billing_{}", job.kind),
        }))
        .send()
        .await
        .context("yzy-notifications request failed")?;
    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        anyhow::bail!("yzy-notifications returned {status}: {body}");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use chrono::NaiveDate;
    use uuid::Uuid;
    use wiremock::{
        Mock, MockServer, ResponseTemplate,
        matchers::{header, method, path},
    };

    use super::*;

    fn job(kind: &str) -> repository::ReminderJob {
        repository::ReminderJob {
            id: Uuid::nil(),
            invoice_id: Uuid::nil(),
            kind: kind.to_string(),
            account_name: "Cuenta de prueba".to_string(),
            due_on: NaiveDate::from_ymd_opt(2026, 12, 10).unwrap(),
            suspend_on: NaiveDate::from_ymd_opt(2026, 12, 16).unwrap(),
            total_minor: 1_250_000,
            recipient_email: Some("cobros@example.test".to_string()),
            transfer_memo: "YZY-memo".to_string(),
        }
    }

    fn mail() -> BillingMailConfig {
        BillingMailConfig {
            notifications_url: "http://notifications.invalid".to_string(),
            service_token: "token".to_string(),
            product: "contracts".to_string(),
            portal_url: "https://portal.example.test/".to_string(),
        }
    }

    #[test]
    fn every_notice_states_when_the_grace_period_ends() {
        for kind in ["issued", "reminder", "due", "overdue"] {
            let (_, body) = reminder_copy(&job(kind), &mail());
            assert!(
                body.contains("Fin del período de gracia: 16/12/2026 a las 12:00 a. m."),
                "{kind}: {body}"
            );
        }
    }

    #[tokio::test]
    async fn issued_notice_sends_branded_html_and_plain_text() {
        let server = MockServer::start().await;
        let mut mail = mail();
        mail.notifications_url = server.uri();
        Mock::given(method("POST"))
            .and(path("/v1/emails"))
            .and(header("X-Internal-Service-Token", "token"))
            .and(header(
                "Idempotency-Key",
                format!("billing-reminder-{}", Uuid::nil()),
            ))
            .respond_with(ResponseTemplate::new(202))
            .expect(1)
            .mount(&server)
            .await;

        send_via_notifications(&Client::new(), &mail, "cobros@example.test", &job("issued"))
            .await
            .unwrap();

        let requests = server.received_requests().await.unwrap();
        let payload: serde_json::Value = serde_json::from_slice(&requests[0].body).unwrap();
        assert_eq!(payload["to"], serde_json::json!(["cobros@example.test"]));
        assert_eq!(payload["kind"], "billing_issued");
        let html = payload["html"].as_str().unwrap();
        assert!(html.contains("yizi-confirmar-email.png"));
        assert!(html.contains("16/12/2026 a las 12:00 a. m."));
        assert!(html.contains("https://portal.example.test/facturacion"));
        assert!(payload["text"].as_str().unwrap().contains("YZY-memo"));
    }
}

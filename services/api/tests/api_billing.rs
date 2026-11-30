mod common;

use axum::{
    body::Body,
    http::{Method, Request, StatusCode, header},
};
use chrono::{Datelike, Days, NaiveDate, Utc};
use common::{TestApp, TestUser, error_code, token_for};
use serde_json::{Value, json};
use tower::ServiceExt;
use uuid::Uuid;

const ACCOUNTS: &str = "/api/v1/admin/billing/accounts";
const BANK_ACCOUNT: &str = "/api/v1/admin/billing/bank-account";
const PRICING: &str = "/api/v1/admin/billing/pricing";
const BILLING: &str = "/api/v1/billing";
const INVOICES: &str = "/api/v1/admin/billing/invoices";
const DASHBOARD: &str = "/api/v1/admin/dashboard";
const ME: &str = "/api/v1/me";

#[tokio::test]
async fn dashboard_activity_counts_unique_daily_visitors_and_ranks_screens() {
    let app = TestApp::start().await;
    let admin = app.superadmin().await;
    let first = app.user().await;
    let second = app.user().await;
    for user in [admin, first, second] {
        assert_eq!(app.get(user, ME).await.0, StatusCode::OK);
    }

    sqlx::query(
        "INSERT INTO yzy_contracts.portal_activity_events
            (user_id, client_event_id, event, screen, result, occurred_at)
         SELECT user_id, gen_random_uuid(), event, screen, 'observed',
            ((today - days_ago)::timestamp AT TIME ZONE 'America/Santo_Domingo')
         FROM (VALUES
            ($1::uuid, 'portal_visit', 'clients', 0),
            ($1, 'portal_visit', 'clients', 0),
            ($2, 'portal_visit', 'dashboard', 0),
            ($1, 'portal_visit', 'settings', 6),
            ($1, 'portal_visit', 'not_found', 7),
            ($1, 'portal_redirect', 'administration', 0),
            ($3, 'portal_visit', 'administration', 0)
         ) AS fixtures(user_id, event, screen, days_ago)
         CROSS JOIN (SELECT (now() AT TIME ZONE 'America/Santo_Domingo')::date AS today) boundary",
    )
    .bind(first.id)
    .bind(second.id)
    .bind(admin.id)
    .execute(&app.admin)
    .await
    .unwrap();

    let (status, dashboard) = app.get(admin, DASHBOARD).await;
    assert_eq!(status, StatusCode::OK, "{dashboard}");
    let activity = &dashboard["activity"];
    let daily = activity["daily_users"].as_array().unwrap();
    assert_eq!(daily.len(), 7);
    assert_eq!(daily[0]["users"], 1);
    assert_eq!(daily[1]["users"], 0);
    assert_eq!(daily[6]["users"], 2);
    assert_eq!(
        activity["top_screens"],
        json!([
            {"screen": "clients", "visits": 2},
            {"screen": "dashboard", "visits": 1},
            {"screen": "settings", "visits": 1}
        ])
    );
}

fn account(name: &str, manager: TestUser, companies: &[Uuid]) -> Value {
    json!({"name": name, "manager_user_id": manager.id, "company_ids": companies})
}

fn bank_account_input(number: &str, revision: Value) -> Value {
    json!({
        "bank_name": "Banco de prueba",
        "account_holder": "Titular de prueba",
        "account_type": "Corriente",
        "account_number": number,
        "expected_revision": revision,
    })
}

async fn move_start_back_one_month(app: &TestApp, account_id: &Value) {
    let id: Uuid = serde_json::from_value(account_id.clone()).unwrap();
    let mut tx = app.admin.begin().await.unwrap();
    sqlx::query("UPDATE yzy_contracts.billing_accounts SET starts_on = (date_trunc('month', now() AT TIME ZONE 'America/Santo_Domingo') - interval '1 month')::date WHERE id = $1")
        .bind(id).execute(&mut *tx).await.unwrap();
    sqlx::query("UPDATE yzy_contracts.billing_account_companies SET starts_on = (date_trunc('month', now() AT TIME ZONE 'America/Santo_Domingo') - interval '1 month')::date WHERE account_id = $1")
        .bind(id).execute(&mut *tx).await.unwrap();
    tx.commit().await.unwrap();
}

#[tokio::test]
async fn enabled_members_cannot_access_billing() {
    let app = TestApp::start().await;
    let admin = app.superadmin().await;
    let member = app.pending_user().await;
    assert_eq!(app.get(member, ME).await.0, StatusCode::OK);
    let access = format!("/api/v1/admin/users/{}/access", member.id);
    let (status, user) = app.put(admin, &access, json!({"enabled": true})).await;
    assert_eq!(status, StatusCode::OK, "{user}");

    let (status, identity) = app.get(member, ME).await;
    assert_eq!(status, StatusCode::OK, "{identity}");
    assert_eq!(identity["access"], "active");
    assert_eq!(identity["can_manage_billing"], false);
    assert_eq!(app.get(admin, ME).await.1["can_manage_billing"], true);
    assert_eq!(app.get(admin, BILLING).await.0, StatusCode::OK);

    let id = Uuid::new_v4();
    let token = token_for(member.id);
    let requests = [
        (Method::GET, BILLING.to_owned(), None),
        (
            Method::POST,
            format!("{BILLING}/accounts/{id}/renewal-invoice"),
            None,
        ),
        (
            Method::PUT,
            format!("{BILLING}/invoices/{id}/transfer"),
            Some(json!({"reference": "REF-SINT"})),
        ),
    ];
    for (method, route, body) in requests {
        let (status, denied) = app.request(method, &route, Some(&token), body).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{route}: {denied}");
        assert_eq!(error_code(&denied), "BILLING_REQUIRED");
    }
}

#[tokio::test]
async fn an_overdue_company_does_not_block_the_superadmin_workspace() {
    let app = TestApp::start().await;
    let admin = app.superadmin().await;
    let historical = app.user().await;
    let company = app
        .legacy_company(historical, "Empresa sintética con factura vencida")
        .await;
    let (status, billing_account) = app
        .post(
            admin,
            ACCOUNTS,
            account("Prueba de acceso", admin, &[company]),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{billing_account}");
    move_start_back_one_month(&app, &billing_account["id"]).await;
    let (status, billing) = app.get(admin, BILLING).await;
    assert_eq!(status, StatusCode::OK, "{billing}");
    assert!(
        billing["invoices"]
            .as_array()
            .unwrap()
            .iter()
            .any(|invoice| invoice["is_overdue"] == true)
    );

    let (status, me) = app.get(admin, ME).await;
    assert_eq!(status, StatusCode::OK, "{me}");
    assert_eq!(me["overdue_company_ids"], json!([]));
    assert_eq!(app.get(admin, "/api/v1/clients").await.0, StatusCode::OK);

    let contract = app.create_contract(admin, "Modelo de operación").await;
    let contract_id = contract["id"].as_str().unwrap();
    let contract_path = format!("/api/v1/contracts/{contract_id}");
    let (status, scoped) = app
        .patch(admin, &contract_path, json!({"company_id":company}))
        .await;
    assert_eq!(status, StatusCode::OK, "{scoped}");
    assert_eq!(
        app.get(
            admin,
            &format!("{contract_path}/generation-access?company_id={company}")
        )
        .await
        .0,
        StatusCode::NO_CONTENT
    );
    let (status, denied) = app.get(historical, BILLING).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(error_code(&denied), "ACCESS_PENDING");
}

#[tokio::test]
async fn removing_an_assignment_preserves_past_debt_and_allows_a_nonoverlapping_move() {
    let app = TestApp::start().await;
    let admin = app.superadmin().await;
    let manager = admin;
    let company = app.legacy_company(manager, "Empresa de calendario").await;
    assert_eq!(app.get(manager, ME).await.0, StatusCode::OK);
    let (status, account_row) = app
        .post(
            admin,
            ACCOUNTS,
            account("Cliente anterior", manager, &[company]),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{account_row}");
    let route = format!("{ACCOUNTS}/{}", account_row["id"].as_str().unwrap());
    move_start_back_one_month(&app, &account_row["id"]).await;
    let (status, removed) = app
        .put(admin, &route, account("Cliente anterior", manager, &[]))
        .await;
    assert_eq!(status, StatusCode::OK, "{removed}");
    assert_eq!(removed["monthly_total_minor"], 0);

    let month: chrono::NaiveDate = sqlx::query_scalar(
        "SELECT date_trunc('month', now() AT TIME ZONE 'America/Santo_Domingo')::date",
    )
    .fetch_one(&app.admin)
    .await
    .unwrap();
    let mut overlap = account("Cliente nuevo", manager, &[company]);
    overlap["starts_on"] = json!(month);
    let (status, body) = app.post(admin, ACCOUNTS, overlap).await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(error_code(&body), "BILLING_CONFLICT");
    assert_eq!(
        app.post(
            admin,
            ACCOUNTS,
            account("Cliente nuevo", manager, &[company])
        )
        .await
        .0,
        StatusCode::CREATED
    );
    let (status, overview) = app.get(manager, BILLING).await;
    assert_eq!(status, StatusCode::OK, "{overview}");
    let invoices = overview["invoices"].as_array().unwrap();
    assert_eq!(invoices.len(), 2);
    assert!(
        invoices
            .iter()
            .all(|invoice| invoice["account_id"] == account_row["id"])
    );
}

#[tokio::test]
async fn billing_creation_requires_a_configured_transfer_destination() {
    let mut app = TestApp::start().await;
    let admin = app.superadmin().await;
    let manager = admin;
    let company = app.legacy_company(manager, "Empresa de prueba").await;
    assert_eq!(app.get(manager, ME).await.0, StatusCode::OK);
    let mut state = app.state.clone();
    std::sync::Arc::make_mut(&mut state.config).billing_bank_account = None;
    app.router = yzy_contracts_api::app::build_router(state).unwrap();
    let (status, body) = app
        .post(
            admin,
            ACCOUNTS,
            account("Cuenta de prueba", manager, &[company]),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(error_code(&body), "BILLING_BANK_REQUIRED");
    assert_eq!(app.get(admin, ACCOUNTS).await.1["items"], json!([]));
    assert_eq!(
        app.get(admin, BANK_ACCOUNT).await.1,
        json!({"bank_account": null, "revision": null, "updated_at": null})
    );

    let (status, saved) = app
        .put(admin, BANK_ACCOUNT, bank_account_input("0010", Value::Null))
        .await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    assert_eq!(
        app.post(
            admin,
            ACCOUNTS,
            account("Cuenta de prueba", manager, &[company]),
        )
        .await
        .0,
        StatusCode::CREATED
    );
    let (status, overview) = app.get(manager, BILLING).await;
    assert_eq!(status, StatusCode::OK, "{overview}");
    assert_eq!(overview["bank_account"], saved["bank_account"]);
}

#[tokio::test]
async fn admin_can_change_membership_price_and_exchange_rate() {
    let app = TestApp::start().await;
    let admin = app.superadmin().await;
    let manager = app.pending_user().await;
    let company = app
        .legacy_company(admin, "Empresa con precio personalizado")
        .await;
    assert_eq!(app.get(manager, ME).await.0, StatusCode::OK);
    assert_eq!(
        app.put(
            admin,
            &format!("/api/v1/admin/users/{}/access", manager.id),
            json!({"enabled": true}),
        )
        .await
        .0,
        StatusCode::OK
    );
    let (status, pricing) = app.get(admin, PRICING).await;
    assert_eq!(status, StatusCode::OK, "{pricing}");
    assert_eq!(pricing["price_usd_minor"], 15_000);
    assert_eq!(pricing["exchange_rate_milli"], 60_000);
    assert_eq!(pricing["unit_price_minor"], 900_000);
    assert_eq!(app.get(manager, PRICING).await.0, StatusCode::FORBIDDEN);

    let (status, updated) = app
        .put(
            admin,
            PRICING,
            json!({
                "price_usd_minor": 15_000,
                "exchange_rate_milli": 63_000,
                "expected_revision": pricing["revision"],
            }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{updated}");
    assert_eq!(updated["unit_price_minor"], 945_000);
    assert_eq!(
        app.put(
            admin,
            PRICING,
            json!({
                "price_usd_minor": 20_000,
                "exchange_rate_milli": 63_000,
                "expected_revision": pricing["revision"],
            }),
        )
        .await
        .0,
        StatusCode::CONFLICT
    );

    let this_month: String = sqlx::query_scalar(
        "SELECT date_trunc('month', now() AT TIME ZONE 'America/Santo_Domingo')::date::text",
    )
    .fetch_one(&app.admin)
    .await
    .unwrap();
    let mut input = account("Cuenta con override", manager, &[company]);
    input["starts_on"] = json!(this_month);
    let (status, created) = app.post(admin, ACCOUNTS, input).await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let (status, saved) = app
        .put(
            admin,
            &format!("{ACCOUNTS}/{}", created["id"].as_str().unwrap()),
            json!({
                "name": created["name"],
                "manager_user_id": manager.id,
                "company_ids": [company],
                "company_prices": [{"company_id": company, "price_usd_minor": 10000}],
            }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    assert_eq!(saved["companies"][0]["price_usd_minor"], 10_000);
    assert_eq!(saved["companies"][0]["unit_price_minor"], 630_000);
    assert_eq!(saved["monthly_total_minor"], 630_000);
    let overview = app.get(manager, BILLING).await.1;
    assert_eq!(overview["pricing"]["unit_price_minor"], 945_000);
    assert_eq!(overview["invoices"][0]["total_minor"], 630_000);
}

#[tokio::test]
async fn only_admin_can_replace_the_transfer_destination_without_disturbing_reports() {
    let app = TestApp::start().await;
    let admin = app.superadmin().await;
    let manager = admin;
    let outsider = app.user().await;
    let company = app.legacy_company(manager, "Empresa de prueba").await;
    assert_eq!(app.get(manager, ME).await.0, StatusCode::OK);
    let (status, created) = app
        .post(
            admin,
            ACCOUNTS,
            account("Cuenta de prueba", manager, &[company]),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");

    let input = bank_account_input(" 0001-234 ", Value::Null);
    for (method, body) in [(Method::GET, None), (Method::PUT, Some(input.clone()))] {
        assert_eq!(
            app.request(method.clone(), BANK_ACCOUNT, None, body.clone())
                .await
                .0,
            StatusCode::UNAUTHORIZED
        );
        assert_eq!(
            app.request(method, BANK_ACCOUNT, Some(&token_for(outsider.id)), body)
                .await
                .0,
            StatusCode::FORBIDDEN
        );
    }

    let (status, fallback) = app.get(admin, BANK_ACCOUNT).await;
    assert_eq!(status, StatusCode::OK, "{fallback}");
    assert_eq!(fallback["bank_account"]["bank_name"], "Banco sintético");
    assert_eq!(fallback["revision"], Value::Null);
    assert_eq!(fallback["updated_at"], Value::Null);

    let mut missing_revision = input.clone();
    missing_revision
        .as_object_mut()
        .unwrap()
        .remove("expected_revision");
    for invalid in [
        missing_revision,
        bank_account_input("  ", Value::Null),
        bank_account_input("00\n01", Value::Null),
        bank_account_input(&"0".repeat(65), Value::Null),
    ] {
        assert_eq!(
            app.put(admin, BANK_ACCOUNT, invalid).await.0,
            StatusCode::UNPROCESSABLE_ENTITY
        );
    }

    let (status, first) = app.put(admin, BANK_ACCOUNT, input.clone()).await;
    assert_eq!(status, StatusCode::OK, "{first}");
    assert_eq!(first["bank_account"]["account_number"], "0001-234");
    assert!(first["updated_at"].is_string());
    assert!(first["revision"].is_string());

    move_start_back_one_month(&app, &created["id"]).await;
    let (status, overview) = app.get(manager, BILLING).await;
    assert_eq!(status, StatusCode::OK, "{overview}");
    assert_eq!(overview["bank_account"], first["bank_account"]);
    let invoice = overview["invoices"][0]["id"].as_str().unwrap();
    let (status, reported) = app
        .put(
            manager,
            &format!("{BILLING}/invoices/{invoice}/transfer"),
            json!({"reference": "PRUEBA-DEPOSITO"}),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{reported}");

    let (status, second) = app
        .put(
            admin,
            BANK_ACCOUNT,
            bank_account_input("0011-987", first["revision"].clone()),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{second}");
    assert_ne!(first["revision"], second["revision"]);
    assert_eq!(second["bank_account"]["account_number"], "0011-987");
    for stale in [input, bank_account_input("0040", first["revision"].clone())] {
        let (status, body) = app.put(admin, BANK_ACCOUNT, stale).await;
        assert_eq!(status, StatusCode::CONFLICT, "{body}");
        assert_eq!(error_code(&body), "BILLING_BANK_CONFLICT");
    }

    let (status, updated) = app.get(manager, BILLING).await;
    assert_eq!(status, StatusCode::OK, "{updated}");
    assert_eq!(updated["bank_account"], second["bank_account"]);
    assert_eq!(updated["invoices"][0], reported);
    let (status, confirmed) = app
        .put(
            admin,
            &format!("{INVOICES}/{invoice}/verification"),
            json!({"report_id": reported["transfer_report_id"], "decision": "confirm"}),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{confirmed}");
    assert_eq!(confirmed["state"], "paid");

    let actor: Uuid = sqlx::query_scalar(
        "SELECT updated_by FROM yzy_contracts.billing_bank_destination WHERE id = 1",
    )
    .fetch_one(&app.admin)
    .await
    .unwrap();
    assert_eq!(actor, admin.id);

    for (uri, user) in [(BANK_ACCOUNT, admin), (BILLING, manager)] {
        let response = app
            .router
            .clone()
            .oneshot(
                Request::builder()
                    .uri(uri)
                    .header(
                        header::AUTHORIZATION,
                        format!("Bearer {}", token_for(user.id)),
                    )
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response.headers()[header::CACHE_CONTROL],
            "private, no-store"
        );
    }
}

#[tokio::test]
async fn billing_manager_can_access_only_assigned_accounts_and_companies() {
    let app = TestApp::start().await;
    let admin = app.superadmin().await;
    let historical = app.user().await;
    let company = app.legacy_company(historical, "Empresa anterior").await;
    let (status, body) = app
        .post(
            admin,
            ACCOUNTS,
            account("Cuenta inválida", historical, &[company]),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    let _ = app.get(historical, ME).await;
    let (status, _) = app
        .put(
            admin,
            &format!("/api/v1/admin/users/{}/access", historical.id),
            json!({"enabled": true}),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let (status, created) = app
        .post(
            admin,
            ACCOUNTS,
            account("Cuenta asignada", historical, &[company]),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let id = created["id"].as_str().unwrap();
    let other = app.legacy_company(admin, "Empresa independiente").await;
    let (status, separate) = app
        .post(admin, ACCOUNTS, account("Cuenta separada", admin, &[other]))
        .await;
    assert_eq!(status, StatusCode::CREATED, "{separate}");
    let overview = app.get(historical, BILLING).await;
    assert_eq!(overview.0, StatusCode::OK);
    assert_eq!(overview.1["accounts"].as_array().unwrap().len(), 1);
    assert_eq!(overview.1["accounts"][0]["id"], id);
    assert_eq!(
        app.get(admin, BILLING).await.1["accounts"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    let identity = app.get(historical, ME).await.1;
    assert_eq!(identity["can_manage_billing"], true);
    assert_eq!(identity["billing_company_ids"], json!([company]));
    let separated_id = separate["id"].as_str().unwrap();
    assert_eq!(
        app.post(
            historical,
            &format!("{BILLING}/accounts/{separated_id}/renewal-invoice"),
            json!({})
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    let profile =
        json!({"name":"Empresa editada","values":{"empresa_razon_social":"Empresa editada"}});
    assert_eq!(
        app.put(
            historical,
            &format!("/api/v1/companies/{company}"),
            profile.clone()
        )
        .await
        .0,
        StatusCode::OK
    );
    assert_eq!(
        app.put(historical, &format!("/api/v1/companies/{other}"), profile)
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        app.put(
            admin,
            &format!("{ACCOUNTS}/{id}"),
            account("Cuenta reasignada", admin, &[company])
        )
        .await
        .0,
        StatusCode::OK
    );
    assert_eq!(app.get(historical, BILLING).await.0, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn renewal_reserves_months_and_covers_them_once_the_transfer_is_confirmed() {
    let app = TestApp::start().await;
    let admin = app.superadmin().await;
    let manager = app.pending_user().await;
    let first = app.legacy_company(admin, "Autos de prueba A").await;
    let second = app.legacy_company(admin, "Autos de prueba B").await;
    assert_eq!(app.get(manager, ME).await.0, StatusCode::OK);
    assert_eq!(
        app.put(
            admin,
            &format!("/api/v1/admin/users/{}/access", manager.id),
            json!({"enabled": true}),
        )
        .await
        .0,
        StatusCode::OK
    );
    let mut input = account("Renovación de prueba", manager, &[first, second]);
    let this_month: String = sqlx::query_scalar(
        "SELECT date_trunc('month', now() AT TIME ZONE 'America/Santo_Domingo')::date::text",
    )
    .fetch_one(&app.admin)
    .await
    .unwrap();
    input["starts_on"] = json!(this_month);
    let (status, created) = app.post(admin, ACCOUNTS, input).await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let overview = app.get(manager, BILLING).await.1;
    let invoice = &overview["invoices"][0];
    // Default pricing: USD 150 × 60.000 DOP = RD$9,000 (900_000 minor) per company.
    assert_eq!(invoice["total_minor"], 1_800_000);
    assert_eq!(invoice["renewal_month_limit"], 12);
    let id = invoice["id"].as_str().unwrap();
    let report_url = format!("{BILLING}/invoices/{id}/transfer");
    let verification = format!("{INVOICES}/{id}/verification");

    let invalid =
        json!({"reference": "DEMO-RENOVACION", "months": 13, "expected_total_minor": 3_240_000});
    assert_eq!(
        app.put(manager, &report_url, invalid).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let wrong =
        json!({"reference": "DEMO-RENOVACION", "months": 2, "expected_total_minor": 3_600_000});
    assert_eq!(
        app.put(manager, &report_url, wrong).await.0,
        StatusCode::CONFLICT
    );
    let two_months =
        json!({"reference": "DEMO-RENOVACION", "months": 2, "expected_total_minor": 3_240_000});
    let (status, reported) = app.put(manager, &report_url, two_months.clone()).await;
    assert_eq!(status, StatusCode::OK, "{reported}");
    assert_eq!(reported["state"], "in_review");
    assert_eq!(reported["months"], 2);
    assert_eq!(reported["discount_minor"], 360_000);
    assert_eq!(reported["total_minor"], 3_240_000);
    assert!(reported["transfer_reported_at"].is_string());
    let first_report = &reported["transfer_report_id"];
    let (status, review_page) = app
        .get(
            admin,
            &format!("{INVOICES}?page=1&per_page=1&in_review=true"),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{review_page}");
    assert_eq!(review_page["total"], 1);
    assert_eq!(review_page["items"][0]["id"], id);
    let (status, empty_page) = app
        .get(
            admin,
            &format!("{INVOICES}?page=2&per_page=1&in_review=true"),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{empty_page}");
    assert_eq!(empty_page["total"], 1);
    assert_eq!(empty_page["items"], json!([]));
    let (status, non_review) = app
        .get(
            admin,
            &format!("{INVOICES}?page=1&per_page=10&in_review=false"),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{non_review}");
    assert!(
        non_review["items"]
            .as_array()
            .unwrap()
            .iter()
            .all(|row| row["state"] != "in_review")
    );
    let (status, dashboard_page) = app
        .get(admin, &format!("{DASHBOARD}?page=2&per_page=1"))
        .await;
    assert_eq!(status, StatusCode::OK, "{dashboard_page}");
    assert_eq!(dashboard_page["collections"]["recent_reports_total"], 1);
    assert_eq!(dashboard_page["collections"]["recent_reports"], json!([]));
    assert_eq!(app.get(manager, DASHBOARD).await.0, StatusCode::FORBIDDEN);
    assert_eq!(
        app.put(
            manager,
            &verification,
            json!({"decision":"confirm","report_id":first_report})
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    let (status, dashboard) = app.get(admin, DASHBOARD).await;
    assert_eq!(status, StatusCode::OK, "{dashboard}");
    let collections = &dashboard["collections"];
    assert_eq!(collections["transfers_to_review"], 1);
    assert_eq!(collections["transfers_to_review_minor"], 3_240_000);
    assert_eq!(collections["overdue_invoices"], 0);
    assert_eq!(collections["confirmed_this_month_minor"], 0);
    assert_eq!(
        collections["recent_reports"][0]["reported_at"],
        reported["transfer_reported_at"]
    );
    assert_eq!(dashboard["usage"]["active_companies"], 2);
    let repeated = app.put(manager, &report_url, two_months).await;
    assert_eq!(repeated.0, StatusCode::OK);
    assert_eq!(&repeated.1["transfer_report_id"], first_report);
    let covered_invoice: Uuid = sqlx::query_scalar(
        "SELECT invoice_id FROM yzy_contracts.billing_renewal_periods WHERE report_id = $1",
    )
    .bind(Uuid::parse_str(first_report.as_str().unwrap()).unwrap())
    .fetch_one(&app.admin)
    .await
    .unwrap();
    assert_eq!(
        app.put(
            manager,
            &format!("{BILLING}/invoices/{covered_invoice}/transfer"),
            json!({"reference": "NO-DUPLICAR"})
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    let visible = app.get(manager, BILLING).await.1;
    assert_eq!(visible["invoices"].as_array().unwrap().len(), 1);

    // A due reminder can already exist when the pending renewal is rejected.
    let original_invoice = Uuid::parse_str(id).unwrap();
    let reminders = sqlx::query(
        "INSERT INTO yzy_contracts.billing_reminders (invoice_id, kind, scheduled_for, dedup_key)
         SELECT id, 'issued', period, id::text || ':issued' FROM yzy_contracts.billing_invoices
         WHERE id = $1 OR (id = $2 AND renewal_generated)
         ON CONFLICT (dedup_key) DO NOTHING",
    )
    .bind(original_invoice)
    .bind(covered_invoice)
    .execute(&app.admin)
    .await
    .unwrap();
    assert_eq!(reminders.rows_affected(), 2);

    let rejected = app
        .put(
            admin,
            &verification,
            json!({"decision":"reject","report_id":first_report}),
        )
        .await;
    assert_eq!(rejected.0, StatusCode::OK, "{}", rejected.1);
    assert_eq!(rejected.1["months"], 1);
    assert_eq!(rejected.1["total_minor"], 1_800_000);
    let remaining_draft: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM yzy_contracts.billing_invoices WHERE id = $1)",
    )
    .bind(covered_invoice)
    .fetch_one(&app.admin)
    .await
    .unwrap();
    assert!(!remaining_draft);
    let remaining_reminders: Vec<Uuid> = sqlx::query_scalar(
        "SELECT invoice_id FROM yzy_contracts.billing_reminders WHERE invoice_id = ANY($1)",
    )
    .bind([original_invoice, covered_invoice])
    .fetch_all(&app.admin)
    .await
    .unwrap();
    assert_eq!(remaining_reminders, [original_invoice]);

    let year = json!({"reference":"DEMO-DOCE-MESES","months":12,"expected_total_minor":19_440_000});
    let (status, reported) = app.put(manager, &report_url, year).await;
    assert_eq!(status, StatusCode::OK, "{reported}");
    assert_eq!(reported["discount_minor"], 2_160_000);
    assert_eq!(reported["total_minor"], 19_440_000);
    let confirmed = app
        .put(
            admin,
            &verification,
            json!({"decision":"confirm","report_id":reported["transfer_report_id"]}),
        )
        .await;
    assert_eq!(confirmed.0, StatusCode::OK, "{}", confirmed.1);
    assert_eq!(confirmed.1["state"], "paid");
    let (status, dashboard) = app.get(admin, DASHBOARD).await;
    assert_eq!(status, StatusCode::OK, "{dashboard}");
    assert_eq!(dashboard["collections"]["transfers_to_review"], 0);
    assert_eq!(
        dashboard["collections"]["confirmed_this_month_minor"],
        19_440_000
    );
    let account_id = Uuid::parse_str(created["id"].as_str().unwrap()).unwrap();
    let (count, paid): (i64, i64) = sqlx::query_as(
        "SELECT count(*), count(paid_at) FROM yzy_contracts.billing_invoices WHERE account_id = $1",
    )
    .bind(account_id)
    .fetch_one(&app.admin)
    .await
    .unwrap();
    assert_eq!((count, paid), (12, 12));
    let visible = app.get(manager, BILLING).await.1;
    assert_eq!(visible["invoices"].as_array().unwrap().len(), 1);
    assert_eq!(visible["invoices"][0]["state"], "paid");
    assert_eq!(visible["invoices"][0]["months"], 12);
    let next_url = format!("{BILLING}/accounts/{account_id}/renewal-invoice");
    let (status, next) = app.post(manager, &next_url, json!({})).await;
    assert_eq!(status, StatusCode::OK, "{next}");
    assert_eq!(next["total_minor"], 1_800_000);
    assert_eq!(next["renewal_month_limit"], 12);
    assert_eq!(next["state"], "pending");
    let expected_period: String =
        sqlx::query_scalar("SELECT ($1::date + interval '12 months')::date::text")
            .bind(this_month)
            .fetch_one(&app.admin)
            .await
            .unwrap();
    assert_eq!(next["period"], expected_period);
    assert_eq!(
        app.post(manager, &next_url, json!({})).await.1["id"],
        next["id"]
    );
    // Prepaid months, reserved or confirmed, snapshot the default schedule: due day 10,
    // suspended 5 days later.
    let mismatched: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM yzy_contracts.billing_invoices
         WHERE suspend_on <> due_on + 5 OR due_on <> period + 9",
    )
    .fetch_one(&app.admin)
    .await
    .unwrap();
    assert_eq!(mismatched, 0);
}

#[tokio::test]
async fn admin_can_assign_additional_billing_managers_from_users() {
    let app = TestApp::start().await;
    let admin = app.superadmin().await;
    let primary = app.pending_user().await;
    let extra = app.pending_user().await;
    let company = app
        .legacy_company(admin, "Empresa con varios responsables")
        .await;
    for user in [primary, extra] {
        assert_eq!(app.get(user, ME).await.0, StatusCode::OK);
        assert_eq!(
            app.put(
                admin,
                &format!("/api/v1/admin/users/{}/access", user.id),
                json!({"enabled": true}),
            )
            .await
            .0,
            StatusCode::OK
        );
    }
    let (status, created) = app
        .post(
            admin,
            ACCOUNTS,
            account("Cuenta compartida", primary, &[company]),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    assert_eq!(app.get(extra, BILLING).await.0, StatusCode::FORBIDDEN);
    assert_eq!(app.get(extra, ME).await.1["can_manage_billing"], false);

    let billing = format!("/api/v1/admin/users/{}/billing", extra.id);
    let (status, user) = app
        .put(admin, &billing, json!({"manages_billing": true}))
        .await;
    assert_eq!(status, StatusCode::OK, "{user}");
    assert_eq!(user["manages_billing"], true);
    assert_eq!(app.get(extra, ME).await.1["can_manage_billing"], true);
    assert_eq!(app.get(extra, BILLING).await.0, StatusCode::OK);
    assert_eq!(
        app.get(extra, BILLING).await.1["accounts"][0]["id"],
        created["id"]
    );

    let (status, user) = app
        .put(admin, &billing, json!({"manages_billing": false}))
        .await;
    assert_eq!(status, StatusCode::OK, "{user}");
    assert_eq!(user["manages_billing"], false);
    assert_eq!(app.get(extra, BILLING).await.0, StatusCode::FORBIDDEN);
    assert_eq!(app.get(primary, BILLING).await.0, StatusCode::OK);
}

fn with_schedule(mut input: Value, schedule: Value) -> Value {
    input
        .as_object_mut()
        .unwrap()
        .extend(schedule.as_object().unwrap().clone());
    input
}

fn last_day_of_month(year: i32, month: u32) -> NaiveDate {
    let (year, month) = if month == 12 {
        (year + 1, 1)
    } else {
        (year, month + 1)
    };
    NaiveDate::from_ymd_opt(year, month, 1)
        .unwrap()
        .pred_opt()
        .unwrap()
}

/// Creates an account through the API, then moves its start to February of last year so
/// that every month from there on is issued with the account's schedule.
async fn account_since_last_february(
    app: &TestApp,
    admin: TestUser,
    company: Uuid,
    name: &str,
    schedule: Value,
) -> (Value, NaiveDate) {
    let (status, created) = app
        .post(
            admin,
            ACCOUNTS,
            with_schedule(account(name, admin, &[company]), schedule),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let start = NaiveDate::from_ymd_opt(Utc::now().year() - 1, 2, 1).unwrap();
    let id: Uuid = serde_json::from_value(created["id"].clone()).unwrap();
    sqlx::query("UPDATE yzy_contracts.billing_accounts SET starts_on = $2 WHERE id = $1")
        .bind(id)
        .bind(start)
        .execute(&app.admin)
        .await
        .unwrap();
    sqlx::query(
        "UPDATE yzy_contracts.billing_account_companies SET starts_on = $2 WHERE account_id = $1",
    )
    .bind(id)
    .bind(start)
    .execute(&app.admin)
    .await
    .unwrap();
    (created, start)
}

async fn invoice_for(
    app: &TestApp,
    admin: TestUser,
    account_id: &Value,
    period: NaiveDate,
) -> Value {
    let (status, billing) = app.get(admin, BILLING).await;
    assert_eq!(status, StatusCode::OK, "{billing}");
    billing["invoices"]
        .as_array()
        .unwrap()
        .iter()
        .find(|invoice| {
            invoice["account_id"] == *account_id && invoice["period"] == period.to_string()
        })
        .cloned()
        .unwrap_or_else(|| panic!("no invoice for {period}: {billing}"))
}

async fn listed_account(app: &TestApp, admin: TestUser, id: &Value) -> Value {
    let (status, list) = app.get(admin, ACCOUNTS).await;
    assert_eq!(status, StatusCode::OK, "{list}");
    list["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|account| account["id"] == *id)
        .cloned()
        .unwrap_or_else(|| panic!("account {id} not listed: {list}"))
}

#[tokio::test]
async fn account_schedule_is_saved_per_account_and_partial_updates_keep_saved_fields() {
    let app = TestApp::start().await;
    let admin = app.superadmin().await;
    let company = app.legacy_company(admin, "Horario de prueba").await;
    let plain = app.legacy_company(admin, "Horario legado de prueba").await;

    let (status, defaults) = app
        .post(
            admin,
            ACCOUNTS,
            account("Horario por defecto", admin, &[plain]),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{defaults}");
    assert_eq!(defaults["due_day"], Value::Null);
    assert_eq!(defaults["grace_days"], 5);
    assert_eq!(defaults["reminder_days_before_due"], json!([3]));
    assert_eq!(defaults["billing_contact_email"], Value::Null);

    let schedule = json!({
        "due_day": 31,
        "grace_days": 2,
        "reminder_days_before_due": [15, 7, 2],
        "billing_contact_email": "cobros@example.test"
    });
    let (status, created) = app
        .post(
            admin,
            ACCOUNTS,
            with_schedule(account("Horario de prueba", admin, &[company]), schedule),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    assert_eq!(created["due_day"], 31);
    assert_eq!(created["grace_days"], 2);
    assert_eq!(created["reminder_days_before_due"], json!([15, 7, 2]));
    assert_eq!(created["billing_contact_email"], "cobros@example.test");
    let id = created["id"].clone();
    let path = format!("{ACCOUNTS}/{}", id.as_str().unwrap());

    // An omitted field keeps the saved value.
    let (status, renamed) = app
        .put(
            admin,
            &path,
            account("Horario renombrado", admin, &[company]),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{renamed}");
    assert_eq!(renamed["due_day"], 31);
    assert_eq!(renamed["grace_days"], 2);
    assert_eq!(renamed["reminder_days_before_due"], json!([15, 7, 2]));
    assert_eq!(renamed["billing_contact_email"], "cobros@example.test");

    // Null clears the nullable fields and leaves the others.
    let (status, cleared) = app
        .put(
            admin,
            &path,
            with_schedule(
                account("Horario renombrado", admin, &[company]),
                json!({"due_day": null, "billing_contact_email": null}),
            ),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{cleared}");
    assert_eq!(cleared["due_day"], Value::Null);
    assert_eq!(cleared["billing_contact_email"], Value::Null);
    assert_eq!(cleared["grace_days"], 2);
    let saved = listed_account(&app, admin, &id).await;
    assert_eq!(saved["due_day"], Value::Null);
    assert_eq!(saved["billing_contact_email"], Value::Null);

    // Rejected updates change nothing.
    let rejected = [
        json!({"grace_days": null}),
        json!({"grace_days": 0}),
        json!({"grace_days": 32}),
        json!({"due_day": 0}),
        json!({"due_day": 32}),
        json!({"reminder_days_before_due": null}),
        json!({"reminder_days_before_due": [3, 3]}),
        json!({"reminder_days_before_due": [0]}),
        json!({"reminder_days_before_due": [31]}),
        json!({"billing_contact_email": "sin-arroba"}),
        json!({"billing_contact_email": "a@b"}),
        json!({"billing_contact_email": "   "}),
    ];
    for extra in rejected {
        let (status, body) = app
            .put(
                admin,
                &path,
                with_schedule(
                    account("Horario renombrado", admin, &[company]),
                    extra.clone(),
                ),
            )
            .await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{extra}: {body}");
    }
    assert_eq!(listed_account(&app, admin, &id).await, saved);
}

#[tokio::test]
async fn invoices_snapshot_the_schedule_and_short_months_take_their_last_day() {
    let app = TestApp::start().await;
    let admin = app.superadmin().await;
    let company = app.legacy_company(admin, "Cronograma de prueba").await;
    let legacy = app.legacy_company(admin, "Cronograma legado").await;
    let (created, start) = account_since_last_february(
        &app,
        admin,
        company,
        "Vence al final del mes",
        json!({"due_day": 31, "grace_days": 2}),
    )
    .await;
    let id = created["id"].clone();
    let year = start.year();

    let february = invoice_for(&app, admin, &id, start).await;
    let feb_due = last_day_of_month(year, 2);
    assert_eq!(february["due_on"], feb_due.to_string());
    assert_eq!(february["suspend_on"], (feb_due + Days::new(2)).to_string());
    let march = invoice_for(
        &app,
        admin,
        &id,
        NaiveDate::from_ymd_opt(year, 3, 1).unwrap(),
    )
    .await;
    assert_eq!(march["due_on"], last_day_of_month(year, 3).to_string());
    assert_eq!(
        march["suspend_on"],
        (last_day_of_month(year, 3) + Days::new(2)).to_string()
    );

    // Issued invoices keep the schedule they were issued with.
    let (status, updated) = app
        .put(
            admin,
            &format!("{ACCOUNTS}/{}", id.as_str().unwrap()),
            with_schedule(
                account("Vence al final del mes", admin, &[company]),
                json!({"due_day": 5, "grace_days": 9}),
            ),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{updated}");
    let february_after = invoice_for(&app, admin, &id, start).await;
    assert_eq!(february_after["due_on"], feb_due.to_string());
    assert_eq!(
        february_after["suspend_on"],
        (feb_due + Days::new(2)).to_string()
    );

    // Legacy accounts keep the historical day 10 and day 15 suspension.
    let (legacy_account, legacy_start) =
        account_since_last_february(&app, admin, legacy, "Cuenta legada", json!({})).await;
    let legacy_feb = invoice_for(&app, admin, &legacy_account["id"], legacy_start).await;
    assert_eq!(
        legacy_feb["due_on"],
        NaiveDate::from_ymd_opt(legacy_start.year(), 2, 10)
            .unwrap()
            .to_string()
    );
    assert_eq!(
        legacy_feb["suspend_on"],
        NaiveDate::from_ymd_opt(legacy_start.year(), 2, 15)
            .unwrap()
            .to_string()
    );
}

#[tokio::test]
async fn suspension_follows_each_invoice_snapshot_and_paid_invoices_are_not_suspended() {
    let app = TestApp::start().await;
    let admin = app.superadmin().await;
    let company = app.legacy_company(admin, "Suspensión de prueba").await;
    let (created, start) = account_since_last_february(
        &app,
        admin,
        company,
        "Suspensión con snapshot",
        json!({"grace_days": 2}),
    )
    .await;
    let id: Uuid = serde_json::from_value(created["id"].clone()).unwrap();
    // Invoices are issued on first access to billing.
    assert_eq!(app.get(admin, BILLING).await.0, StatusCode::OK);
    let suspended = || async {
        sqlx::query_scalar::<_, Uuid>(
            "SELECT company_id FROM yzy_contracts.billing_suspended_companies()",
        )
        .fetch_all(&app.admin)
        .await
        .unwrap()
    };

    sqlx::query("UPDATE yzy_contracts.billing_invoices SET paid_at = now() WHERE account_id = $1")
        .bind(id)
        .execute(&app.admin)
        .await
        .unwrap();
    assert!(!suspended().await.contains(&company));

    let today = "(CURRENT_TIMESTAMP AT TIME ZONE 'America/Santo_Domingo')::date";
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "UPDATE yzy_contracts.billing_invoices
         SET paid_at = NULL, suspend_on = {today} + 1
         WHERE account_id = $1 AND period = $2"
    )))
    .bind(id)
    .bind(start)
    .execute(&app.admin)
    .await
    .unwrap();
    assert!(!suspended().await.contains(&company));

    sqlx::query(sqlx::AssertSqlSafe(format!(
        "UPDATE yzy_contracts.billing_invoices SET suspend_on = {today}
         WHERE account_id = $1 AND period = $2"
    )))
    .bind(id)
    .bind(start)
    .execute(&app.admin)
    .await
    .unwrap();
    assert!(suspended().await.contains(&company));
}

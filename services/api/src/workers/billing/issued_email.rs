pub(super) fn render(
    account: &str,
    amount: &str,
    due: &str,
    grace_end: &str,
    reference: &str,
    portal: &str,
    brand_base: &str,
) -> String {
    format!(
        include_str!("issued_email.html"),
        account = escape_html(account),
        amount = escape_html(amount),
        due = escape_html(due),
        grace_end = escape_html(grace_end),
        reference = escape_html(reference),
        billing_url = escape_html(&format!("{portal}/facturacion")),
        logo_url = escape_html(&format!("{brand_base}/brand/yzy-labs-email.png")),
        yizi_url = escape_html(&format!("{brand_base}/brand/yizi-confirmar-email.png")),
    )
}

fn escape_html(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_the_current_brand_and_escapes_invoice_values() {
        let html = render(
            "Prueba <Norte> & Sur",
            "RD$100.00",
            "30/12/2026",
            "31/12/2026",
            "YZY-\"123\"",
            "https://portal.example.test",
            "https://brand.example.test",
        );

        assert!(html.contains("Prueba &lt;Norte&gt; &amp; Sur"));
        assert!(html.contains("YZY-&quot;123&quot;"));
        assert!(html.contains("30/12/2026"));
        assert!(
            html.contains(
                "Fin del período de gracia: <strong>31/12/2026 a las 12:00 a. m.</strong>"
            )
        );
        assert!(html.contains("https://portal.example.test/facturacion"));
        assert!(html.contains("https://brand.example.test/brand/yzy-labs-email.png"));
        assert!(html.contains("https://brand.example.test/brand/yizi-confirmar-email.png"));
    }
}

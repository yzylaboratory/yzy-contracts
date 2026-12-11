//! Cheque details and amounts for the Carta de autorización y designación.
use std::collections::BTreeMap;

use crate::{
    error::ApiError,
    modules::document_fill::{CompanyProfile, format::identity_with_dashes},
};

use super::{
    super::dto::Operation,
    values::{
        CaseValues, OperatorField, OperatorFieldKind, invalid_operator_field, is_safe,
        notarial_money, opt_date, parse_amount_minor, read_operator_value,
    },
};

const GPS_KEY: &str = "empresa_monto_gps_desembolso";
const DEFAULT_GPS_MINOR: i64 = 2_000_000;

const BENEFICIARY: OperatorField = cheque_field("cheque_beneficiario", "Cheque a nombre de", false);
const RECIPIENT_TYPE: OperatorField = cheque_field("cheque_entrega_tipo", "Tipo de receptor", true);
const RECIPIENT_NAME: OperatorField =
    cheque_field("cheque_entrega_nombre", "Nombre del receptor", true);
const RECIPIENT_ID: OperatorField = cheque_field(
    "cheque_entrega_identificacion",
    "Identificación del receptor",
    true,
);
const REPRESENTATIVE: OperatorField = cheque_field(
    "cheque_entrega_representante",
    "Nombre del representante",
    false,
);
const REPRESENTATIVE_ID: OperatorField = cheque_field(
    "cheque_entrega_representante_cedula",
    "Cédula del representante",
    false,
);

pub(super) const CHEQUE_FIELDS: &[OperatorField] = &[
    BENEFICIARY,
    RECIPIENT_TYPE,
    RECIPIENT_NAME,
    RECIPIENT_ID,
    REPRESENTATIVE,
    REPRESENTATIVE_ID,
];

const fn cheque_field(key: &'static str, label: &'static str, required: bool) -> OperatorField {
    OperatorField {
        key,
        label,
        kind: OperatorFieldKind::Text,
        required,
    }
}

pub(super) struct Cheque {
    beneficiary: Option<String>,
    recipient: String,
}

pub(super) fn normalize_cheque(values: &BTreeMap<String, String>) -> Result<Cheque, ApiError> {
    let read = |field: OperatorField| read_operator_value(values, &field);
    let required =
        |field: OperatorField| read(field)?.ok_or_else(|| invalid_operator_field(field.label));

    let read_name = |value: &str, field: OperatorField| {
        let name = value.to_uppercase();
        if name.chars().any(char::is_control)
            || name.chars().count() > crate::modules::companies::MAX_VALUE_CHARACTERS
        {
            return Err(invalid_operator_field(field.label));
        }
        Ok(name)
    };
    let name = read_name(required(RECIPIENT_NAME)?, RECIPIENT_NAME)?;
    let identification = required(RECIPIENT_ID)?;
    let recipient = match required(RECIPIENT_TYPE)? {
        "persona" => {
            let identity = identification_digits(identification, 11)
                .ok_or_else(|| invalid_operator_field("Cédula del receptor"))?;
            format!("{name}, cédula No. {}", identity_with_dashes(&identity))
        }
        "dealer" => {
            let rnc = identification_digits(identification, 9)
                .ok_or_else(|| invalid_operator_field("RNC del dealer"))?;
            let id = format!("{}-{}-{}", &rnc[..3], &rnc[3..8], &rnc[8..]);
            let representative = read_name(required(REPRESENTATIVE)?, REPRESENTATIVE)?;
            let identity = identification_digits(required(REPRESENTATIVE_ID)?, 11)
                .ok_or_else(|| invalid_operator_field(REPRESENTATIVE_ID.label))?;
            format!(
                "{name}, RNC: {id}, representado por {representative}, cédula No. {}",
                identity_with_dashes(&identity)
            )
        }
        _ => return Err(invalid_operator_field(RECIPIENT_TYPE.label)),
    };
    Ok(Cheque {
        beneficiary: read(BENEFICIARY)?
            .map(|value| read_name(value, BENEFICIARY))
            .transpose()?,
        recipient,
    })
}

fn identification_digits(value: &str, length: usize) -> Option<String> {
    let bytes = value.as_bytes();
    let is_plain = bytes.len() == length && bytes.iter().all(u8::is_ascii_digit);
    let is_grouped = bytes.len() == length + 2
        && bytes[3] == b'-'
        && bytes[length] == b'-'
        && bytes[..3]
            .iter()
            .chain(&bytes[4..length])
            .chain(&bytes[length + 1..])
            .all(u8::is_ascii_digit);
    (is_plain || is_grouped).then(|| value.replace('-', ""))
}

pub(super) fn fill_authorization(
    case: &mut CaseValues,
    operation: &Operation,
    company: &CompanyProfile,
    cheque: Option<&Cheque>,
) {
    let capital = operation
        .financing
        .as_ref()
        .map(|plan| plan.final_principal.amount_minor)
        .filter(|&value| value > 0 && is_safe(value));
    let requested = operation
        .application
        .as_ref()
        .and_then(|application| application.requested_amount_minor)
        .filter(|&value| value > 0 && is_safe(value));
    let gps = company
        .values
        .get(GPS_KEY)
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .map_or(Some(DEFAULT_GPS_MINOR), parse_amount_minor);
    let remainder = capital
        .zip(requested)
        .zip(gps)
        .map(|((capital, requested), gps)| capital - requested - gps)
        .filter(|&value| value >= 0);
    for (key, value) in [
        ("capital_desembolso", capital),
        ("monto_cheque_desembolso", requested),
        ("monto_gps_desembolso", gps),
        ("remanente_desembolso", remainder),
    ] {
        if let Some(value) = value {
            case.put(key, notarial_money(value));
        }
    }
    case.put(
        "fecha_financiamiento",
        opt_date(operation.contract_date.or(operation.signature_date)),
    );
    if let Some(cheque) = cheque {
        let beneficiary = cheque
            .beneficiary
            .as_deref()
            .unwrap_or_else(|| case.get("cliente_nombre"))
            .to_uppercase();
        case.put("cheque_beneficiario", beneficiary);
        case.put("cheque_entrega", cheque.recipient.as_str());
    }
}

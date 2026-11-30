// SPDX-License-Identifier: AGPL-3.0-only
//! Independently implemented, bounded 5010 professional-claim profile.
//! Partner/TR3 validation and production trading-partner acceptance are separate gates.
use crate::{
    claims::{Claim, ClaimContent},
    error::{Error, Result},
};
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// A recovery can use the chart MRN in Box 26 while retaining the original
/// system of unique claim identifiers for receipt and response matching.
pub(crate) fn claim_patient_control<'a>(snapshot: &'a Value, control: &'a str) -> &'a str {
    snapshot["claimmd_deletion_recovery"]["patient_control_number"]
        .as_str()
        .filter(|value| !value.is_empty())
        .unwrap_or(control)
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PartnerContent {
    pub name: String,
    pub active: bool,
    pub sender_qualifier: String,
    pub sender_id: String,
    pub receiver_qualifier: String,
    pub receiver_id: String,
    pub application_sender: String,
    pub application_receiver: String,
    pub submitter_name: String,
    pub submitter_id: String,
    pub receiver_name: String,
    pub receiver_identifier: String,
    pub contact_name: String,
    pub contact_phone: String,
    pub usage: String,
    pub guide_reference: String,
}
/// Every value that reaches a claim file is trimmed of leading/trailing
/// whitespace first (so tabs and non-breaking spaces too), then the length,
/// printable-ASCII and delimiter rules apply to the trimmed text and the trimmed
/// text is returned. A stray outer space saved on a coverage or payer therefore
/// never blocks sending; an inner bad character or an over-long value still does,
/// and the refusal names the field so billing staff can see what to fix.
pub fn element(s: &str, min: usize, max: usize, label: &'static str) -> Result<String> {
    let t = s.trim();
    if t.len() < min
        || t.len() > max
        || !t
            .bytes()
            .all(|b| (32..=126).contains(&b) && !b"*~:^".contains(&b))
    {
        return Err(Error::Invalid(field_error(label)));
    }
    Ok(t.to_string())
}

/// Use transport-equivalent hyphens for the typographic dashes found in
/// organization display names. The frozen name stays intact for review; only
/// the outbound representation changes. Other Unicode and delimiters remain
/// invalid, and identifiers still use the strict `element` validator.
pub(crate) fn organization_name(s: &str, label: &'static str) -> Result<String> {
    if s.is_ascii() {
        return element(s, 1, 60, label);
    }
    let wire_name: String = s
        .chars()
        .map(|c| match c {
            '\u{2010}'..='\u{2014}' => '-',
            _ => c,
        })
        .collect();
    element(&wire_name, 1, 60, label)
}

fn field_error(label: &'static str) -> &'static str {
    match label {
        "member_id" => "Member ID can only use plain letters, numbers and basic punctuation, 2 to 80 characters.",
        "group_number" => "Group number can only use plain letters, numbers and basic punctuation, up to 50 characters.",
        "plan_name" => "Insurance plan name can only use plain letters, numbers and basic punctuation, up to 50 characters.",
        "patient_given_name" => "Patient first name can only use plain letters, numbers and basic punctuation, 1 to 35 characters.",
        "patient_family_name" => "Patient last name can only use plain letters, numbers and basic punctuation, 1 to 60 characters.",
        "payer_name" => "Insurer name can only use plain letters, numbers and basic punctuation, 1 to 60 characters.",
        "payer_code" => "Insurer ID can only use plain letters, numbers and basic punctuation, 2 to 80 characters.",
        "billing_provider_name" => "Billing provider name can only use plain letters, numbers and basic punctuation, 1 to 60 characters.",
        "billing_npi" => "Billing provider NPI must be ten digits.",
        "rendering_npi" => "Rendering provider NPI must be ten digits.",
        "tax_id" => "Tax ID must be nine digits.",
        "control_number" => "Claim control number can only use plain letters, numbers and basic punctuation, up to 38 characters.",
        "subscriber_given_name" => "Subscriber first name can only use plain letters, numbers and basic punctuation, 1 to 35 characters.",
        "subscriber_family_name" => "Subscriber last name can only use plain letters, numbers and basic punctuation, 1 to 35 characters.",
        "rendering_given_name" => "Rendering provider first name can only use plain letters, numbers and basic punctuation, 1 to 35 characters.",
        "rendering_family_name" => "Rendering provider last name can only use plain letters, numbers and basic punctuation, 1 to 35 characters.",
        "parent_control" => "Original claim control number can only use plain letters, numbers and basic punctuation, up to 50 characters.",
        "service_code" => "Procedure code can only use plain letters, numbers and basic punctuation, and must be five characters.",
        "filing_indicator" => "Filing indicator code must be two plain letters.",
        "primary_group_number" => "Primary insurance group number can only use plain letters, numbers and basic punctuation, up to 50 characters.",
        "primary_plan_name" => "Primary insurance plan name can only use plain letters, numbers and basic punctuation, up to 60 characters.",
        "primary_member_id" => "Primary insurance member ID can only use plain letters, numbers and basic punctuation, 1 to 80 characters.",
        "primary_payer_name" => "Primary insurer name can only use plain letters, numbers and basic punctuation, 1 to 60 characters.",
        "primary_payer_code" => "Primary insurer ID can only use plain letters, numbers and basic punctuation, 1 to 80 characters.",
        "payer_control_number" => "Payer control number can only use plain letters, numbers and basic punctuation, up to 50 characters.",
        "partner_name" => "Trading partner name can only use plain letters, numbers and basic punctuation, 1 to 100 characters.",
        "sender_id" => "Trading partner sender ID can only use plain letters, numbers and basic punctuation, 1 to 15 characters.",
        "receiver_id" => "Trading partner receiver ID can only use plain letters, numbers and basic punctuation, 1 to 15 characters.",
        "application_sender" => "Application sender code can only use plain letters, numbers and basic punctuation, 2 to 15 characters.",
        "application_receiver" => "Application receiver code can only use plain letters, numbers and basic punctuation, 2 to 15 characters.",
        "submitter_name" => "Submitter name can only use plain letters, numbers and basic punctuation, 1 to 60 characters.",
        "submitter_id" => "Submitter ID can only use plain letters, numbers and basic punctuation, 2 to 80 characters.",
        "receiver_name" => "Receiver name can only use plain letters, numbers and basic punctuation, 1 to 60 characters.",
        "receiver_identifier" => "Receiver identifier can only use plain letters, numbers and basic punctuation, 2 to 80 characters.",
        "contact_name" => "Contact name can only use plain letters, numbers and basic punctuation, 1 to 60 characters.",
        "guide_reference" => "Guide reference can only use plain letters, numbers and basic punctuation, 1 to 200 characters.",
        "address_line1" => "Street address can only use plain letters, numbers and basic punctuation, up to 55 characters.",
        "address_line2" => "Address line 2 can only use plain letters, numbers and basic punctuation, up to 55 characters.",
        "address_city" => "City can only use plain letters, numbers and basic punctuation, up to 30 characters.",
        _ => "This field can only use plain letters, numbers and basic punctuation and is the wrong length.",
    }
}
impl PartnerContent {
    pub fn validate(&self) -> Result<()> {
        for (v, min, max, label) in [
            (&self.name, 1, 100, "partner_name"),
            (&self.sender_id, 1, 15, "sender_id"),
            (&self.receiver_id, 1, 15, "receiver_id"),
            (&self.application_sender, 2, 15, "application_sender"),
            (&self.application_receiver, 2, 15, "application_receiver"),
            (&self.submitter_name, 1, 60, "submitter_name"),
            (&self.submitter_id, 2, 80, "submitter_id"),
            (&self.receiver_name, 1, 60, "receiver_name"),
            (&self.receiver_identifier, 2, 80, "receiver_identifier"),
            (&self.contact_name, 1, 60, "contact_name"),
            (&self.guide_reference, 1, 200, "guide_reference"),
        ] {
            element(v, min, max, label)?;
        }
        for q in [&self.sender_qualifier, &self.receiver_qualifier] {
            if !["ZZ", "01", "14", "30"].contains(&q.as_str()) {
                return Err(Error::Invalid(
                    "unsupported interchange identifier qualifier",
                ));
            }
        }
        if !["T", "P"].contains(&self.usage.as_str())
            || self.contact_phone.len() != 10
            || !self.contact_phone.bytes().all(|b| b.is_ascii_digit())
        {
            return Err(Error::Invalid(
                "choose test/production usage and a ten-digit contact phone",
            ));
        }
        Ok(())
    }
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Address {
    pub line1: String,
    pub line2: String,
    pub city: String,
    pub state: String,
    pub postal_code: String,
}
impl Address {
    /// True when no part of the address was recorded at all. A blank payer
    /// address is allowed to be omitted from the interchange; a partly filled one
    /// is not blank and must still validate.
    pub fn is_blank(&self) -> bool {
        self.line1.is_empty()
            && self.line2.is_empty()
            && self.city.is_empty()
            && self.state.is_empty()
            && self.postal_code.is_empty()
    }
    /// The address as it will be written: every part trimmed of outer whitespace
    /// then uppercased, so a stray saved space never reaches the interchange.
    fn write(&self) -> Result<Self> {
        Ok(Self {
            line1: element(&self.line1, 1, 55, "address_line1")?.to_ascii_uppercase(),
            line2: element(&self.line2, 0, 55, "address_line2")?.to_ascii_uppercase(),
            city: element(&self.city, 1, 30, "address_city")?.to_ascii_uppercase(),
            state: self.state.clone(),
            postal_code: self.postal_code.clone(),
        })
    }
    pub(crate) fn validate(&self) -> Result<()> {
        element(&self.line1, 1, 55, "address_line1")?;
        element(&self.line2, 0, 55, "address_line2")?;
        element(&self.city, 1, 30, "address_city")?;
        if !"AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY AS GU MP PR VI".split(' ').any(|s|s==self.state)||![5,9].contains(&self.postal_code.len())||!self.postal_code.bytes().all(|b|b.is_ascii_digit()){return Err(Error::Invalid("supply a US state/territory and five/nine-digit ZIP"));}
        Ok(())
    }
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Details {
    pub billing_address: Address,
    pub subscriber_address: Address,
    pub patient_address: Address,
    pub payer_address: Address,
    pub subscriber_given_name: String,
    pub subscriber_family_name: String,
    pub patient_sex: String,
    pub subscriber_sex: String,
    pub rendering_given_name: String,
    pub rendering_family_name: String,
    pub billing_taxonomy: String,
    pub filing_indicator: String,
    pub signature_on_file: bool,
    pub benefits_assigned: bool,
    pub release_authorized: bool,
    pub routine_professional_reviewed: bool,
    /// Required when a development instance deliberately submits a synthetic
    /// claim through a production clearinghouse account.
    #[serde(default)]
    pub synthetic_test_reviewed: bool,
}
fn field<'a>(v: &'a Value, k: &str) -> Result<&'a str> {
    v[k].as_str()
        .ok_or(Error::Invalid("frozen claim evidence is incomplete"))
}
/// A service line's drug identity, when it carries one: the 11-digit NDC, the
/// quantity given and its unit. Partial or malformed frozen values return None
/// so the line writes no drug segments; saving a charge validates the set first.
fn drug_line(l: &Value) -> Option<(String, String, String)> {
    let code = l["ndc_code"].as_str().unwrap_or("").trim();
    let quantity = l["ndc_quantity"].as_str().unwrap_or("").trim();
    let unit = l["ndc_unit"].as_str().unwrap_or("").trim();
    let complete = code.len() == 11
        && code.bytes().all(|b| b.is_ascii_digit())
        && !quantity.is_empty()
        && quantity.len() <= 7
        && quantity.bytes().all(|b| b == b'.' || b.is_ascii_digit())
        && matches!(unit, "UN" | "ML" | "GR" | "F2" | "ME");
    complete.then(|| (code.to_string(), quantity.to_string(), unit.to_string()))
}
fn decimal(n: i64) -> String {
    format!("{}.{:02}", n / 100, n % 100)
}
/// CPT wire syntax only: Category I is numeric; Category II/III, PLA and
/// administrative MAAA use four digits followed by F/T/U/M respectively.
/// This does not establish assignment, effective date, coverage, or validity
/// against a licensed CPT catalog. Source: AHRQ HCUP code-set formats:
/// https://hcup-ts.ahrq.gov/tech_assist/software/508course.jsp
fn cpt_service_code_syntax(code: &str) -> bool {
    let bytes = code.as_bytes();
    bytes.len() == 5
        && bytes[..4].iter().all(u8::is_ascii_digit)
        && (bytes[4].is_ascii_digit() || matches!(bytes[4], b'F' | b'T' | b'U' | b'M'))
}
fn seg(parts: &[&str]) -> String {
    format!("{}~", parts.join("*").trim_end_matches('*'))
}
fn address(out: &mut Vec<String>, a: &Address) -> Result<()> {
    let a = a.write()?;
    out.push(seg(&["N3", &a.line1, &a.line2]));
    out.push(seg(&["N4", &a.city, &a.state, &a.postal_code]));
    Ok(())
}
fn nm(
    out: &mut Vec<String>,
    entity: &str,
    kind: &str,
    last: &str,
    first: &str,
    qual: &str,
    id: &str,
) -> Result<()> {
    out.push(seg(&[
        "NM1",
        entity,
        kind,
        &last.trim().to_ascii_uppercase(),
        &first.trim().to_ascii_uppercase(),
        "",
        "",
        "",
        qual,
        id,
    ]));
    Ok(())
}
#[derive(Serialize)]
pub struct Generated {
    pub payload: String,
    pub interchange_control: String,
    pub group_control: String,
    pub transaction_control: String,
}
pub(crate) fn generate(
    c: &Claim,
    p: &PartnerContent,
    d: &Details,
    parent_control: Option<&str>,
    control: i64,
    now: DateTime<Utc>,
) -> Result<Generated> {
    p.validate()?;
    if !(1..=999999999).contains(&control) || !crate::claims::preflight(c)?.is_empty() {
        return Err(Error::Invalid(
            "claim preflight failed or interchange sequence exhausted",
        ));
    }
    for a in [
        &d.billing_address,
        &d.subscriber_address,
        &d.patient_address,
    ] {
        a.validate()?;
    }
    // The payer address is not required: a completely blank one is skipped, but a
    // partly filled one is still validated and rejected.
    if !d.payer_address.is_blank() {
        d.payer_address.validate()?;
    }
    let sub_given =
        element(&d.subscriber_given_name, 1, 35, "subscriber_given_name")?.to_ascii_uppercase();
    let sub_family =
        element(&d.subscriber_family_name, 1, 35, "subscriber_family_name")?.to_ascii_uppercase();
    let rend_given =
        element(&d.rendering_given_name, 1, 35, "rendering_given_name")?.to_ascii_uppercase();
    let rend_family =
        element(&d.rendering_family_name, 1, 35, "rendering_family_name")?.to_ascii_uppercase();
    let billing_taxonomy = d.billing_taxonomy.trim().to_ascii_uppercase();
    if !["M", "F", "U"].contains(&d.patient_sex.as_str())
        || !["M", "F", "U"].contains(&d.subscriber_sex.as_str())
        || !["CI", "MB", "MC", "MA", "CH", "VA", "TV", "WC", "ZZ"]
            .contains(&d.filing_indicator.as_str())
        || !d.signature_on_file
        || !d.benefits_assigned
        || !d.release_authorized
        || !d.routine_professional_reviewed
    {
        return Err(Error::Invalid("review demographics, filing indicator, consent/assignment and supported routine professional profile"));
    }
    if billing_taxonomy.len() != 10 || !billing_taxonomy.bytes().all(|b| b.is_ascii_alphanumeric())
    {
        return Err(Error::Invalid(
            "review ten-character billing provider taxonomy",
        ));
    }
    let content: ClaimContent = serde_json::from_value(c.content.clone())
        .map_err(|_| Error::Invalid("invalid claim packet"))?;
    let billing_name = organization_name(&content.billing_provider_name, "billing_provider_name")?;
    if content.place_of_service != "11" {
        return Err(Error::Invalid("initial 837P profile supports routine office POS 11; facility cases need a broader profile"));
    }
    let account = &c.snapshot["account"];
    let patient = &c.snapshot["patient"];
    let cov = &account["coverage_snapshot"]["coverage"]["content"];
    let payer = crate::claims::outbound_payer(&c.snapshot);
    crate::claim_cob::require_outbound(c)?;
    let coordination = crate::claim_cob::evidence(c)?;
    let priority = field(cov, "priority")?;
    if !matches!(
        (priority, coordination.is_some()),
        ("primary", false) | ("secondary", true)
    ) || field(&account["content"], "currency")? != "USD"
    {
        return Err(Error::Invalid(
            "837P requires primary coverage or a reviewed native secondary COB packet in USD",
        ));
    }
    if coordination.is_some() && d.filing_indicator != "CI" {
        return Err(Error::Invalid("this secondary profile supports commercial destinations; Medicare/Medicaid secondary requires its broader payer-specific profile"));
    }
    let relationship = field(cov, "relationship")?;
    let self_patient = relationship == "self";
    if !["self", "spouse", "child"].contains(&relationship) {
        return Err(Error::Invalid("unsupported subscriber relationship"));
    }
    let first =
        element(field(patient, "given_name")?, 1, 35, "patient_given_name")?.to_ascii_uppercase();
    let last =
        element(field(patient, "family_name")?, 1, 60, "patient_family_name")?.to_ascii_uppercase();
    let dob = NaiveDate::parse_from_str(field(patient, "birth_date")?, "%Y-%m-%d")
        .map_err(|_| Error::Invalid("patient date of birth required"))?;
    let service =
        NaiveDate::parse_from_str(field(&account["content"], "service_date")?, "%Y-%m-%d")
            .map_err(|_| Error::Invalid("service date required"))?;
    if dob > service || service > now.date_naive() {
        return Err(Error::Invalid("invalid patient/service dates"));
    }
    if self_patient
        && (sub_family != last
            || sub_given != first
            || content.subscriber_birth_date != Some(dob)
            || d.subscriber_sex != d.patient_sex)
    {
        return Err(Error::Invalid(
            "self subscriber must match patient name, birth date and sex",
        ));
    }
    let patient_control = claim_patient_control(&c.snapshot, &c.control_number);
    for (v, min, max, label) in [
        (content.billing_npi.as_str(), 10, 10, "billing_npi"),
        (content.rendering_npi.as_str(), 10, 10, "rendering_npi"),
        (content.tax_id.as_str(), 9, 9, "tax_id"),
        (c.control_number.as_str(), 1, 38, "control_number"),
        (patient_control, 1, 38, "control_number"),
    ] {
        element(v, min, max, label)?;
    }
    let member = element(field(cov, "member_id")?, 2, 80, "member_id")?;
    let group = element(field(cov, "group_number")?, 0, 50, "group_number")?;
    let plan = element(field(cov, "plan_name")?, 0, 50, "plan_name")?;
    let payer_name = organization_name(field(payer, "name")?, "payer_name")?;
    let payer_code = element(field(payer, "payer_code")?, 2, 80, "payer_code")?;
    let lines = account["content"]["lines"]
        .as_array()
        .ok_or(Error::Invalid("claim charges missing"))?;
    let frequency = match c.frequency.as_str() {
        "original" => "1",
        "replacement" => "7",
        "void_request" => "8",
        _ => return Err(Error::Invalid("invalid claim frequency")),
    };
    if frequency != "1" {
        element(parent_control.unwrap_or(""), 1, 50, "parent_control")?;
    }
    let ic = format!("{control:09}");
    let gc = control.to_string();
    let tc = "0001".to_string();
    let isa = seg(&[
        "ISA",
        "00",
        "          ",
        "00",
        "          ",
        &p.sender_qualifier,
        &format!("{:<15}", p.sender_id),
        &p.receiver_qualifier,
        &format!("{:<15}", p.receiver_id),
        &now.format("%y%m%d").to_string(),
        &now.format("%H%M").to_string(),
        "^",
        "00501",
        &ic,
        "0",
        &p.usage,
        ":",
    ]);
    let mut out = vec![
        isa,
        seg(&[
            "GS",
            "HC",
            &p.application_sender,
            &p.application_receiver,
            &now.format("%Y%m%d").to_string(),
            &now.format("%H%M").to_string(),
            &gc,
            "X",
            "005010X222A1",
        ]),
    ];
    let mut st = vec![
        seg(&["ST", "837", &tc, "005010X222A1"]),
        seg(&[
            "BHT",
            "0019",
            "00",
            &c.control_number,
            &now.format("%Y%m%d").to_string(),
            &now.format("%H%M").to_string(),
            "CH",
        ]),
    ];
    nm(
        &mut st,
        "41",
        "2",
        &p.submitter_name,
        "",
        "46",
        &p.submitter_id,
    )?;
    st.push(seg(&[
        "PER",
        "IC",
        &p.contact_name.trim().to_ascii_uppercase(),
        "TE",
        &p.contact_phone,
    ]));
    nm(
        &mut st,
        "40",
        "2",
        &p.receiver_name,
        "",
        "46",
        &p.receiver_identifier,
    )?;
    st.push(seg(&["HL", "1", "", "20", "1"]));
    st.push(seg(&["PRV", "BI", "PXC", &billing_taxonomy]));
    nm(
        &mut st,
        "85",
        "2",
        &billing_name,
        "",
        "XX",
        &content.billing_npi,
    )?;
    address(&mut st, &d.billing_address)?;
    // REF qualifier: SY for a Social Security number, EI for an EIN. A claim
    // frozen before the type was recorded is sent as an EIN, as it always was.
    st.push(seg(&[
        "REF",
        if content.tax_id_type == "S" {
            "SY"
        } else {
            "EI"
        },
        &content.tax_id,
    ]));
    st.push(seg(&[
        "HL",
        "2",
        "1",
        "22",
        if self_patient { "0" } else { "1" },
    ]));
    st.push(seg(&[
        "SBR",
        if coordination.is_some() { "S" } else { "P" },
        if self_patient { "18" } else { "" },
        &group,
        &plan,
        "",
        "",
        "",
        "",
        &d.filing_indicator,
    ]));
    nm(&mut st, "IL", "1", &sub_family, &sub_given, "MI", &member)?;
    address(&mut st, &d.subscriber_address)?;
    if self_patient {
        st.push(seg(&[
            "DMG",
            "D8",
            &dob.format("%Y%m%d").to_string(),
            &d.patient_sex,
        ]));
    }
    nm(&mut st, "PR", "2", &payer_name, "", "PI", &payer_code)?;
    if !d.payer_address.is_blank() {
        address(&mut st, &d.payer_address)?;
    }
    if !self_patient {
        st.push(seg(&["HL", "3", "2", "23", "0"]));
        st.push(seg(&[
            "PAT",
            if relationship == "spouse" { "01" } else { "19" },
        ]));
        nm(&mut st, "QC", "1", &last, &first, "", "")?;
        address(&mut st, &d.patient_address)?;
        st.push(seg(&[
            "DMG",
            "D8",
            &dob.format("%Y%m%d").to_string(),
            &d.patient_sex,
        ]));
    }
    let total = account["total_cents"]
        .as_i64()
        .ok_or(Error::Invalid("missing charge total"))?;
    st.push(seg(&[
        "CLM",
        patient_control,
        &decimal(total),
        "",
        "",
        &format!("{}:B:{frequency}", content.place_of_service),
        "Y",
        "A",
        "Y",
        "Y",
    ]));
    // Claim details from the encounter form, each only when filled in, in the guide's order:
    // dates (onset, admission, discharge), then prior authorization, then the payer's control
    // number, then the box 19 note. A claim without them writes exactly what it always did.
    let enc = &content.encounter;
    let d8 = |date: &NaiveDate| date.format("%Y%m%d").to_string();
    if let Some(onset) = &enc.current_illness_date {
        st.push(seg(&["DTP", "431", "D8", &d8(onset)]));
    }
    if let Some(admitted) = &enc.hospitalization_from {
        st.push(seg(&["DTP", "435", "D8", &d8(admitted)]));
    }
    if let Some(discharged) = &enc.hospitalization_to {
        st.push(seg(&["DTP", "096", "D8", &d8(discharged)]));
    }
    if !enc.prior_authorization_number.is_empty() {
        st.push(seg(&[
            "REF",
            "G1",
            &element(
                &enc.prior_authorization_number,
                1,
                50,
                "prior_authorization",
            )?,
        ]));
    }
    if frequency != "1" {
        st.push(seg(&[
            "REF",
            "F8",
            &element(parent_control.unwrap_or(""), 1, 50, "parent_control")?,
        ]));
    }
    if patient_control != c.control_number {
        st.push(seg(&["REF", "D9", &c.control_number]));
    }
    if !enc.additional_claim_info.is_empty() {
        st.push(seg(&["NTE", "ADD", &enc.additional_claim_info]));
    }
    let mut diagnoses = vec!["HI".to_string()];
    for (i, dx) in content.diagnosis_codes.iter().enumerate() {
        let code = dx.replace('.', "").to_ascii_uppercase();
        if !(3..=7).contains(&code.len()) || !code.bytes().all(|b| b.is_ascii_alphanumeric()) {
            return Err(Error::Invalid("invalid ICD-10-CM diagnosis syntax"));
        }
        diagnoses.push(format!("{}:{code}", if i == 0 { "ABK" } else { "ABF" }));
    }
    st.push(format!("{}~", diagnoses.join("*")));
    if !enc.referring_npi.is_empty() {
        let (last, first) = crate::encounter_claim::name_parts(&enc.referring_provider_name);
        nm(&mut st, "DN", "1", &last, &first, "XX", &enc.referring_npi)?;
    }
    nm(
        &mut st,
        "82",
        "1",
        &rend_family,
        &rend_given,
        "XX",
        &content.rendering_npi,
    )?;
    if !enc.supervising_npi.is_empty() {
        let (last, first) = crate::encounter_claim::name_parts(&enc.supervising_provider_name);
        nm(
            &mut st,
            "DQ",
            "1",
            &last,
            &first,
            "XX",
            &enc.supervising_npi,
        )?;
    }
    if let Some(evidence) = &coordination {
        secondary_header(&mut st, evidence, account)?;
    }
    let mut sum = 0i64;
    for (i, l) in lines.iter().enumerate() {
        let system = field(l, "code_system")?;
        let code = element(field(l, "code")?, 5, 5, "service_code")?.to_ascii_uppercase();
        if !((system == "CPT" && cpt_service_code_syntax(&code))
            || (system == "HCPCS"
                && code.as_bytes()[0].is_ascii_alphabetic()
                && code.as_bytes()[1..].iter().all(u8::is_ascii_digit)))
        {
            return Err(Error::Invalid("837P requires reviewed five-character CPT/HCPCS service codes; LOCAL is not exportable"));
        }
        let mut procedure = format!("HC:{code}");
        let modifiers: Vec<_> = field(l, "modifiers")?
            .split([',', ' '])
            .filter(|s| !s.is_empty())
            .collect();
        if modifiers.len() > 4 {
            return Err(Error::Invalid("at most four procedure modifiers supported"));
        }
        for m in modifiers {
            if m.len() != 2 || !m.bytes().all(|b| b.is_ascii_alphanumeric()) {
                return Err(Error::Invalid("invalid procedure modifier"));
            }
            procedure.push(':');
            procedure.push_str(&m.to_ascii_uppercase());
        }
        let amount = l["amount_cents"]
            .as_i64()
            .ok_or(Error::Invalid("invalid service amount"))?;
        let units = l["units"]
            .as_i64()
            .ok_or(Error::Invalid("invalid service units"))?;
        if !(1..=1000000000).contains(&amount) || !(1..=1000).contains(&units) {
            return Err(Error::Invalid("invalid service amount/units"));
        }
        sum += amount;
        let pointers = content.line_diagnosis_pointers[i]
            .iter()
            .map(usize::to_string)
            .collect::<Vec<_>>()
            .join(":");
        st.push(seg(&["LX", &(i + 1).to_string()]));
        st.push(seg(&[
            "SV1",
            &procedure,
            &decimal(amount),
            "UN",
            &units.to_string(),
            &content.place_of_service,
            "",
            &pointers,
        ]));
        // A line's own dates, or the encounter's through date, make the service a range.
        let line_date = |key: &str| {
            l[key]
                .as_str()
                .and_then(|v| NaiveDate::parse_from_str(v, "%Y-%m-%d").ok())
        };
        let from = line_date("service_from").unwrap_or(service);
        let through = line_date("service_to")
            .or(enc.through_date)
            .filter(|through| *through > from);
        match through {
            Some(through) => st.push(seg(&[
                "DTP",
                "472",
                "RD8",
                &format!("{}-{}", d8(&from), d8(&through)),
            ])),
            None => st.push(seg(&["DTP", "472", "D8", &d8(&from)])),
        }
        st.push(seg(&["REF", "6R", &(i + 1).to_string()]));
        // Loop 2410: a charge carrying an injected drug's NDC identifies the
        // drug on its own service line. Lines without an NDC write nothing.
        let drug = drug_line(l);
        if let Some((code, quantity, unit)) = &drug {
            st.push(seg(&["LIN", "", "N4", code]));
            st.push(seg(&["CTP", "", "", "", quantity, unit]));
        }
        if let Some(evidence) = &coordination {
            let previous = &evidence.adjudication.services[i];
            let payer = field(&evidence.primary_coverage["payer"]["content"], "payer_code")?;
            st.push(seg(&[
                "SVD",
                payer,
                &decimal(previous.paid_cents),
                &previous.code,
                "",
                &evidence.paid_units[i].to_string(),
            ]));
            for adjustment in evidence
                .adjudication
                .adjustments
                .iter()
                .filter(|a| a.service_index == Some(i))
            {
                st.push(seg(&[
                    "CAS",
                    &adjustment.group,
                    &adjustment.reason_code,
                    &decimal(adjustment.amount_cents),
                ]));
            }
            st.push(seg(&[
                "DTP",
                "573",
                "D8",
                &evidence.payment_date.format("%Y%m%d").to_string(),
            ]));
        }
    }
    if sum != total {
        return Err(Error::Invalid("service charges differ from claim total"));
    }
    st.push(seg(&["SE", &(st.len() + 1).to_string(), &tc]));
    out.extend(st);
    out.push(seg(&["GE", "1", &gc]));
    out.push(seg(&["IEA", "1", &ic]));
    let payload = out.concat();
    if payload.len() > 48000 {
        return Err(Error::Invalid("837P artifact exceeds supported size"));
    }
    Ok(Generated {
        payload,
        interchange_control: ic,
        group_control: gc,
        transaction_control: tc,
    })
}

// Sources: Claim.MD secondary-claim guidance, CMS 837P other-insurance loops,
// and Medicare contractor COB data mapping. This bounded profile retains native
// primary adjudication; it is not a payer companion-guide certification.
fn secondary_header(
    out: &mut Vec<String>,
    e: &crate::claim_cob::Evidence,
    account: &Value,
) -> Result<()> {
    let lines = account["content"]["lines"]
        .as_array()
        .ok_or(Error::Invalid("missing secondary services"))?;
    crate::claim_cob::validate_adjudication(
        &e.adjudication,
        account["total_cents"]
            .as_i64()
            .ok_or(Error::Invalid("invalid secondary total"))?,
        &account["content"],
        &e.paid_units,
    )?;
    if lines.len() != e.adjudication.services.len()
        || !e.not_forwarded_confirmed
        || !e.payer_timing_reviewed
        || e.crossover_reference.trim().is_empty()
        || e.payment_date > Utc::now().date_naive()
    {
        return Err(Error::Invalid(
            "review frozen secondary crossover and payment evidence",
        ));
    }
    let policy = &e.primary_coverage["coverage"]["content"];
    let payer = &e.primary_coverage["payer"]["content"];
    let d = &e.primary_details;
    if field(policy, "priority")? != "primary" || !d.benefits_assigned || !d.release_authorized {
        return Err(Error::Invalid(
            "primary insurance and assignment evidence required",
        ));
    }
    let relation = match field(policy, "relationship")? {
        "self" => "18",
        "spouse" => "01",
        "child" => "19",
        _ => {
            return Err(Error::Invalid(
                "unsupported primary subscriber relationship",
            ))
        }
    };
    d.subscriber_address.validate()?;
    // The payer address is not required: a completely blank one is skipped, but a
    // partly filled one is still validated and rejected.
    if !d.payer_address.is_blank() {
        d.payer_address.validate()?;
    }
    let filing = element(&d.filing_indicator, 2, 2, "filing_indicator")?;
    let group = element(
        field(policy, "group_number")?,
        0,
        50,
        "primary_group_number",
    )?;
    let plan = element(field(policy, "plan_name")?, 0, 60, "primary_plan_name")?;
    out.push(seg(&[
        "SBR", "P", relation, &group, &plan, "", "", "", "", &filing,
    ]));
    for adjustment in e
        .adjudication
        .adjustments
        .iter()
        .filter(|a| a.service_index.is_none())
    {
        out.push(seg(&[
            "CAS",
            &adjustment.group,
            &adjustment.reason_code,
            &decimal(adjustment.amount_cents),
        ]));
    }
    out.push(seg(&["AMT", "D", &decimal(e.adjudication.paid_cents)]));
    out.push(seg(&["OI", "", "", "Y", "", "", "Y"]));
    nm(
        out,
        "IL",
        "1",
        &element(&d.subscriber_family_name, 1, 35, "subscriber_family_name")?,
        &element(&d.subscriber_given_name, 1, 35, "subscriber_given_name")?,
        "MI",
        &element(field(policy, "member_id")?, 1, 80, "primary_member_id")?,
    )?;
    address(out, &d.subscriber_address)?;
    nm(
        out,
        "PR",
        "2",
        &organization_name(field(payer, "name")?, "primary_payer_name")?,
        "",
        "PI",
        &element(field(payer, "payer_code")?, 1, 80, "primary_payer_code")?,
    )?;
    if !d.payer_address.is_blank() {
        address(out, &d.payer_address)?;
    }
    out.push(seg(&[
        "REF",
        "F8",
        &element(
            &e.adjudication.payer_control_number,
            1,
            50,
            "payer_control_number",
        )?,
    ]));
    Ok(())
}

/// Narrow 999 transaction-level review; 277CA is retained for explicit per-claim review.
pub fn acknowledgment(raw: &str, format: &str, ic: &str, gc: &str, tc: &str) -> Result<Value> {
    if raw.is_empty() || raw.len() > 48000 || !raw.is_ascii() {
        return Err(Error::Invalid(
            "acknowledgment requires ASCII up to 48000 bytes",
        ));
    }
    let raw = raw.trim();
    let (e, t) = if raw.starts_with("ISA") {
        if raw.len() < 106 {
            return Err(Error::Invalid("incomplete acknowledgment ISA"));
        }
        (raw.as_bytes()[3] as char, raw.as_bytes()[105] as char)
    } else {
        ('*', '~')
    };
    if e == t || e.is_ascii_alphanumeric() || t.is_ascii_alphanumeric() {
        return Err(Error::Invalid("invalid acknowledgment delimiters"));
    }
    let rows: Vec<Vec<&str>> = raw
        .split(t)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.split(e).collect())
        .collect();
    if rows.len() > 1500 {
        return Err(Error::Invalid("acknowledgment segment limit exceeded"));
    }
    let find = |tag: &str| rows.iter().filter(|s| s[0] == tag).collect::<Vec<_>>();
    let at = |r: &Vec<&str>, i: usize| r.get(i).copied().unwrap_or("").to_string();
    let mut issues = vec![];
    if raw.starts_with("ISA") && format == "x12_ta1" {
        if rows.len() != 3
            || rows[0].len() != 17
            || rows[1][0] != "TA1"
            || rows[2][0] != "IEA"
            || at(&rows[0], 13) != at(&rows[2], 2)
            || at(&rows[2], 1) != "0"
        {
            return Err(Error::Invalid(
                "TA1 requires one interchange acknowledgment without a functional group",
            ));
        }
    } else if raw.starts_with("ISA") {
        if rows.len() < 6
            || rows[0].len() != 17
            || rows[1][0] != "GS"
            || rows[rows.len() - 2][0] != "GE"
            || rows[rows.len() - 1][0] != "IEA"
        {
            return Err(Error::Invalid(
                "acknowledgment requires one complete interchange/group",
            ));
        }
        for tag in ["ISA", "GS", "GE", "IEA"] {
            if find(tag).len() != 1 {
                return Err(Error::Invalid(
                    "multiple acknowledgment groups are unsupported",
                ));
            }
        }
        let isa = &rows[0];
        let gs = &rows[1];
        let ge = &rows[rows.len() - 2];
        let iea = &rows[rows.len() - 1];
        if at(isa, 13) != at(iea, 2)
            || at(gs, 6) != at(ge, 2)
            || at(ge, 1) != "1"
            || at(iea, 1) != "1"
        {
            return Err(Error::Invalid(
                "acknowledgment envelope controls/counts differ",
            ));
        }
    } else if rows
        .iter()
        .any(|r| ["ISA", "GS", "GE", "IEA"].contains(&r[0]))
    {
        return Err(Error::Invalid("incomplete acknowledgment envelope"));
    }
    if format == "x12_999"
        && rows.iter().any(|r| {
            ![
                "ISA", "GS", "ST", "AK1", "AK2", "IK3", "IK4", "CTX", "IK5", "AK9", "SE", "GE",
                "IEA",
            ]
            .contains(&r[0])
        })
    {
        issues.push("Unsupported 999 segment requires independent review".into());
    }
    let mut outcome = "needs_review";
    if format == "x12_ta1" {
        let ta = find("TA1");
        if ta.len() != 1 || at(ta[0], 1) != ic {
            issues.push("TA1 does not uniquely reference this interchange".to_string());
        } else {
            issues.push(format!("TA1 envelope result {} / {}; transaction and payer acceptance still require separate evidence",at(ta[0],4),at(ta[0],5)));
        }
    } else if ["x12_999", "x12_277ca"].contains(&format) {
        let st = find("ST");
        let se = find("SE");
        let expected = if format == "x12_999" { "999" } else { "277" };
        if st.len() != 1
            || se.len() != 1
            || at(st[0], 1) != expected
            || at(st[0], 2) != at(se[0], 2)
        {
            return Err(Error::Invalid(
                "import one matching acknowledgment ST/SE transaction",
            ));
        }
        let start = rows.iter().position(|r| r[0] == "ST").unwrap();
        let end = rows.iter().position(|r| r[0] == "SE").unwrap();
        if end < start || at(se[0], 1).parse::<usize>().ok() != Some(end - start + 1) {
            return Err(Error::Invalid("acknowledgment SE count mismatch"));
        }
        let expected_start = if raw.starts_with("ISA") { 2 } else { 0 };
        let expected_end = if raw.starts_with("ISA") {
            rows.len() - 3
        } else {
            rows.len() - 1
        };
        if start != expected_start || end != expected_end {
            issues.push("acknowledgment has content outside its transaction set".into());
        }
        if format == "x12_999"
            && ((!at(st[0], 3).is_empty() && at(st[0], 3) != "005010X231A1")
                || rows
                    .iter()
                    .position(|r| r[0] == "AK1")
                    .is_none_or(|i| i != start + 1))
        {
            issues.push("unsupported 999 version or control segment ordering".into());
        }
        if format == "x12_999" {
            let ak2pos = rows.iter().position(|r| r[0] == "AK2");
            let ik5pos = rows.iter().position(|r| r[0] == "IK5");
            let ak9pos = rows.iter().position(|r| r[0] == "AK9");
            if !matches!((ak2pos,ik5pos,ak9pos),(Some(a),Some(i),Some(g)) if a==start+2 && a<i && i<g && g==end-1 && rows.iter().enumerate().all(|(n,r)| !["IK3","IK4","CTX"].contains(&r[0]) || n>a&&n<i))
            {
                issues.push("999 acknowledgment segment ordering requires review".into());
            }
            for tag in ["AK1", "AK2"] {
                for row in find(tag) {
                    if !at(row, 3).is_empty() && at(row, 3) != "005010X222A1" {
                        issues.push("unsupported referenced 837 implementation version".into());
                    }
                }
            }
        }
        if format == "x12_277ca" {
            issues.push("277CA retained for manual claim-control, category/status and payer control review; no automated payer acceptance".into());
        } else {
            let ak1 = find("AK1");
            let ak2 = find("AK2");
            let ik5 = find("IK5");
            let ak9 = find("AK9");
            if ak1.len() != 1
                || ak2.len() != 1
                || ik5.len() != 1
                || ak9.len() != 1
                || at(ak1[0], 1) != "HC"
                || at(ak1[0], 2) != gc
                || at(ak2[0], 1) != "837"
                || at(ak2[0], 2) != tc
            {
                issues
                    .push("999 must uniquely match this 837 group and transaction control".into());
            } else if at(ik5[0], 1) != at(ak9[0], 1) {
                issues.push("999 transaction and group outcomes disagree".into());
            } else if !["A", "R"].contains(&at(ik5[0], 1).as_str())
                || !["A", "R"].contains(&at(ak9[0], 1).as_str())
            {
                issues.push(
                    "999 partial/accepted-with-errors result requires independent review".into(),
                );
            } else {
                let accepted = at(ik5[0], 1) == "A" && at(ak9[0], 1) == "A";
                if at(ak9[0], 2) != "1"
                    || at(ak9[0], 3) != "1"
                    || at(ak9[0], 4) != if accepted { "1" } else { "0" }
                {
                    issues.push(
                        "999 included/received/accepted counts do not match one transaction".into(),
                    );
                } else if accepted && ["IK3", "IK4", "CTX"].iter().any(|s| !find(s).is_empty()) {
                    issues.push(
                        "999 contains error detail despite acceptance; review required".into(),
                    );
                } else {
                    outcome = if accepted { "accepted" } else { "rejected" };
                }
            }
        }
    } else {
        return Err(Error::Invalid("choose x12_999, x12_ta1 or x12_277ca"));
    }
    if !issues.is_empty() {
        outcome = "needs_review";
    }
    Ok(json!({"outcome":outcome,"issues":issues,"format":format,"claim_acceptance":false}))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn partner() -> PartnerContent {
        serde_json::from_value(json!({"name":"Synthetic","active":true,"sender_qualifier":"ZZ","sender_id":"SYN-SENDER","receiver_qualifier":"ZZ","receiver_id":"SYN-RECV","application_sender":"SYN-SENDER","application_receiver":"SYN-RECV","submitter_name":"Synthetic Clinic","submitter_id":"SUBMIT1","receiver_name":"Synthetic Partner","receiver_identifier":"RECV1","contact_name":"Test Operator","contact_phone":"2025550100","usage":"T","guide_reference":"Synthetic companion guide"})).unwrap()
    }
    fn claim() -> Claim {
        serde_json::from_value(json!({"id":UuidForTest::id(),"patient_id":UuidForTest::id(),"account_id":UuidForTest::id(),"payer_id":UuidForTest::id(),"control_number":"SYN-CONTROL","frequency":"original","parent_id":null,"status":"ready","version":2,"payer_control_number":"","source_history_id":null,"content":{"billing_provider_name":"Synthetic Clinic","billing_npi":"1234567893","rendering_npi":"1234567893","tax_id":"000000001","billing_address":"Synthetic original free text","patient_address":"Synthetic original free text","subscriber_address":"Synthetic original free text","subscriber_birth_date":"1988-04-03","place_of_service":"11","diagnosis_codes":["Z00.00","Z01.00"],"line_diagnosis_pointers":[[1,2]],"external_control_number":"","notes":""},"snapshot":{"patient":{"given_name":"Quinn","family_name":"Synthetic","birth_date":"1988-04-03"},"account":{"total_cents":12550,"content":{"currency":"USD","service_date":"2026-10-01","lines":[{"code_system":"CPT","code":"99213","modifiers":"25,95","units":2,"amount_cents":12550}]},"coverage_snapshot":{"coverage":{"content":{"priority":"primary","relationship":"self","member_id":"SYN-member","group_number":"SYN-group","plan_name":"Synthetic Plan"}},"payer":{"content":{"name":"Synthetic Payer","payer_code":"SYN-payer"}}}}}})).unwrap()
    }
    struct UuidForTest;
    impl UuidForTest {
        fn id() -> uuid::Uuid {
            uuid::Uuid::new_v4()
        }
    }
    fn details() -> Details {
        let a = json!({"line1":"1 Test Way","line2":"","city":"Chicago","state":"IL","postal_code":"60601"});
        serde_json::from_value(json!({"billing_address":a,"subscriber_address":a,"patient_address":a,"payer_address":a,"subscriber_given_name":"Quinn","subscriber_family_name":"Synthetic","patient_sex":"U","subscriber_sex":"U","rendering_given_name":"Test","rendering_family_name":"Clinician","billing_taxonomy":"207Q00000X","filing_indicator":"CI","signature_on_file":true,"benefits_assigned":true,"release_authorized":true,"routine_professional_reviewed":true})).unwrap()
    }
    fn ack(group: &str) -> String {
        format!("ST*999*ACK1*005010X231A1~AK1*HC*{group}*005010X222A1~AK2*837*0001*005010X222A1~IK5*A~AK9*A*1*1*1~SE*6*ACK1~")
    }
    #[test]
    fn professional_envelope_identity_precision_and_dependent_loops() {
        let mut c = claim();
        let mut p = partner();
        p.sender_id = "SYN-lower".into();
        let now = "2026-10-23T12:34:00Z".parse().unwrap();
        let d = details();
        let g = generate(&c, &p, &d, None, 42, now).unwrap();
        assert_eq!(g.payload.as_bytes()[105], b'~');
        assert!(g.payload.contains("SYN-lower      "));
        assert!(g
            .payload
            .contains("NM1*IL*1*SYNTHETIC*QUINN****MI*SYN-member~"));
        assert!(g
            .payload
            .contains("NM1*PR*2*SYNTHETIC PAYER*****PI*SYN-payer~"));
        assert!(g
            .payload
            .contains("SV1*HC:99213:25:95*125.50*UN*2*11**1:2~"));
        assert!(g.payload.contains("HI*ABK:Z0000*ABF:Z0100~"));
        assert!(g.payload.ends_with("GE*1*42~IEA*1*000000042~"));
        c.snapshot["account"]["coverage_snapshot"]["coverage"]["content"]["relationship"] =
            json!("child");
        let g = generate(&c, &p, &d, None, 43, now).unwrap();
        assert!(g
            .payload
            .contains("HL*3*2*23*0~PAT*19~NM1*QC*1*SYNTHETIC*QUINN~"));
    }
    #[test]
    fn billing_tax_id_qualifier_follows_the_recorded_identity() {
        // REF*SY carries a Social Security number; REF*EI carries an EIN. A
        // claim frozen before the type existed (no key at all, or "") is sent
        // as an EIN, exactly as before the type was recorded.
        let p = partner();
        let d = details();
        let now: DateTime<Utc> = "2026-10-23T12:34:00Z".parse().unwrap();
        for (stored, qualifier) in [
            (Value::Null, "EI"),
            (json!(""), "EI"),
            (json!("E"), "EI"),
            (json!("S"), "SY"),
        ] {
            let mut c = claim();
            if stored.is_null() {
                // An old frozen claim never recorded the type: no key at all.
                c.content.as_object_mut().unwrap().remove("tax_id_type");
            } else {
                c.content["tax_id_type"] = stored.clone();
            }
            let g = generate(&c, &p, &d, None, 46, now).unwrap();
            assert!(
                g.payload.contains(&format!("REF*{qualifier}*000000001~")),
                "stored {stored:?} must file as REF*{qualifier}"
            );
        }
    }
    #[test]
    fn blank_payer_address_omits_its_n3_n4_while_partly_filled_is_rejected() {
        let c = claim();
        let p = partner();
        let now: DateTime<Utc> = "2026-10-23T12:34:00Z".parse().unwrap();
        // A completely blank payer address is allowed and writes no address
        // segments: the payer NM1*PR is immediately followed by the next loop.
        let mut d = details();
        d.payer_address = Address {
            line1: String::new(),
            line2: String::new(),
            city: String::new(),
            state: String::new(),
            postal_code: String::new(),
        };
        let g = generate(&c, &p, &d, None, 44, now).unwrap();
        let segs: Vec<&str> = g.payload.split('~').filter(|s| !s.is_empty()).collect();
        let pr = segs
            .iter()
            .position(|s| s.starts_with("NM1*PR*"))
            .expect("payer NM1*PR present");
        assert!(
            !segs[pr + 1].starts_with("N3") && !segs[pr + 1].starts_with("N4"),
            "blank payer address must emit no N3/N4, next segment was {:?}",
            segs[pr + 1]
        );
        // A partly filled payer address (street only) is still rejected.
        d.payer_address.line1 = "1 Test Way".into();
        assert!(generate(&c, &p, &d, None, 45, now).is_err());
    }
    #[test]
    fn unsupported_codes_delimiters_consents_and_replacement_controls_are_guarded() {
        let mut c = claim();
        let p = partner();
        let mut d = details();
        let now = Utc::now();
        c.snapshot["account"]["content"]["lines"][0]["code_system"] = json!("LOCAL");
        assert!(generate(&c, &p, &d, None, 1, now).is_err());
        c = claim();
        d.billing_address.line1 = "Injected~CLM*BAD".into();
        assert!(generate(&c, &p, &d, None, 1, now).is_err());
        d = details();
        d.signature_on_file = false;
        assert!(generate(&c, &p, &d, None, 1, now).is_err());
        d = details();
        c.frequency = "replacement".into();
        assert!(generate(&c, &p, &d, None, 1, now).is_err());
        let g = generate(&c, &p, &d, Some("SYN-ORIGINAL-PCN"), 1, now).unwrap();
        assert!(!g.payload.contains("11:B:7~"));
        assert!(g
            .payload
            .contains("11:B:7*Y*A*Y*Y~REF*F8*SYN-ORIGINAL-PCN~"));
    }
    #[test]
    fn an_ndc_carrying_line_writes_loop_2410_after_its_ref_6r_and_counts_in_se() {
        let partner = partner();
        let details = details();
        let now = "2026-10-23T12:34:00Z".parse().unwrap();
        let mut c = claim();
        c.snapshot["account"]["content"]["lines"][0]["code_system"] = json!("HCPCS");
        c.snapshot["account"]["content"]["lines"][0]["code"] = json!("J0585");
        c.snapshot["account"]["content"]["lines"][0]["ndc_code"] = json!("00023114501");
        c.snapshot["account"]["content"]["lines"][0]["ndc_quantity"] = json!("100");
        c.snapshot["account"]["content"]["lines"][0]["ndc_unit"] = json!("UN");
        let g = generate(&c, &partner, &details, None, 42, now).unwrap();
        let segs: Vec<&str> = g.payload.split('~').filter(|s| !s.is_empty()).collect();
        let ref6r = segs
            .iter()
            .rposition(|s| *s == "REF*6R*1")
            .expect("the line's REF*6R segment");
        assert_eq!(segs[ref6r + 1], "LIN**N4*00023114501");
        assert_eq!(segs[ref6r + 2], "CTP****100*UN");
        // Both extra segments are inside the count SE reports. A file with a
        // drug carries exactly two more segments than the same claim without one.
        let count = |p: &str| {
            let all: Vec<&str> = p.split('~').filter(|s| !s.is_empty()).collect();
            all.iter()
                .find(|s| s.starts_with("SE*"))
                .expect("the SE segment")
                .split('*')
                .nth(1)
                .unwrap()
                .parse::<usize>()
                .unwrap()
        };
        let without = generate(&claim(), &partner, &details, None, 42, now)
            .unwrap()
            .payload;
        assert_eq!(
            count(&g.payload),
            count(&without) + 2,
            "SE must count the two drug segments"
        );
    }
    #[test]
    fn encounter_form_details_write_their_segments_in_guide_order() {
        let partner = partner();
        let details = details();
        let now = "2026-10-23T12:34:00Z".parse().unwrap();
        let plain = generate(&claim(), &partner, &details, None, 42, now)
            .unwrap()
            .payload;
        let mut c = claim();
        let service = c.snapshot["account"]["content"]["service_date"]
            .as_str()
            .unwrap()
            .to_string();
        let service: NaiveDate = service.parse().unwrap();
        let through = service + chrono::Duration::days(2);
        c.content["encounter"] = json!({
            "prior_authorization_number":"PA-SYN-1","current_illness_date":"2026-09-01",
            "hospitalization_from":"2026-09-02","hospitalization_to":"2026-09-04",
            "additional_claim_info":"Synthetic box 19","through_date":through.to_string(),
            "referring_provider_name":"Referrer, Synthetic","referring_npi":"1234567893",
            "supervising_provider_name":"Synthetic Supervisor","supervising_npi":"1234567893"
        });
        let g = generate(&c, &partner, &details, None, 42, now)
            .unwrap()
            .payload;
        let segs: Vec<&str> = g.split('~').filter(|s| !s.is_empty()).collect();
        let at = |p: &str| {
            segs.iter()
                .position(|s| s.starts_with(p))
                .unwrap_or_else(|| panic!("{p} missing"))
        };
        let clm = at("CLM*");
        assert!(clm < at("DTP*431*D8*20260901") && at("DTP*431") < at("DTP*435*D8*20260902"));
        assert!(at("DTP*435") < at("DTP*096*D8*20260904") && at("DTP*096") < at("REF*G1*PA-SYN-1"));
        assert!(at("REF*G1") < at("NTE*ADD*Synthetic box 19") && at("NTE*ADD") < at("HI*"));
        assert!(
            at("HI*") < at("NM1*DN*1*REFERRER*SYNTHETIC****XX*1234567893")
                && at("NM1*DN") < at("NM1*82*")
        );
        assert!(
            at("NM1*82*") < at("NM1*DQ*1*SUPERVISOR*SYNTHETIC****XX*1234567893")
                && at("NM1*DQ") < at("LX*1")
        );
        assert!(segs.contains(
            &format!(
                "DTP*472*RD8*{}-{}",
                service.format("%Y%m%d"),
                through.format("%Y%m%d")
            )
            .as_str()
        ));
        // Seven more segments (three dates, REF*G1, NTE, NM1*DN, NM1*DQ); the line date becomes a range in place.
        let se = |p: &str| {
            p.split('~')
                .find(|s| s.starts_with("SE*"))
                .unwrap()
                .split('*')
                .nth(1)
                .unwrap()
                .parse::<usize>()
                .unwrap()
        };
        assert_eq!(se(&g), se(&plain) + 7);
        // An empty encounter object changes nothing on the wire.
        let mut empty = claim();
        empty.content["encounter"] = json!({});
        assert_eq!(
            generate(&empty, &partner, &details, None, 42, now)
                .unwrap()
                .payload,
            plain
        );
    }
    #[test]
    fn a_claim_without_an_ndc_is_written_byte_identically() {
        let partner = partner();
        let details = details();
        let now = "2026-10-23T12:34:00Z".parse().unwrap();
        let plain = generate(&claim(), &partner, &details, None, 42, now)
            .unwrap()
            .payload;
        assert!(!plain.contains("LIN*") && !plain.contains("CTP*"));
        // Empty and blank drug fields from a stored line change nothing on the wire.
        for blank in [json!(""), json!("   "), json!(null)] {
            let mut c = claim();
            c.snapshot["account"]["content"]["lines"][0]["ndc_code"] = blank.clone();
            c.snapshot["account"]["content"]["lines"][0]["ndc_quantity"] = blank.clone();
            c.snapshot["account"]["content"]["lines"][0]["ndc_unit"] = blank.clone();
            assert_eq!(
                generate(&c, &partner, &details, None, 42, now)
                    .unwrap()
                    .payload,
                plain,
                "a blank drug field {blank} must not change the file"
            );
        }
    }
    #[test]
    fn cpt_syntax_accepts_only_documented_numeric_and_suffix_families() {
        // Synthetic lexical fixtures; no assertion that these codes are assigned
        // or valid in any edition of the licensed CPT catalog.
        for code in ["12345", "1234F", "1234T", "1234U", "1234M"] {
            assert!(cpt_service_code_syntax(code), "{code}");
        }
        for code in [
            "",
            "1234",
            "123456",
            "1234A",
            "1234Z",
            "A1234",
            "123F4",
            "12T34",
            "1234f",
            "1234*",
            "1234~",
            "123 4",
            "１２３４T",
            "123é",
        ] {
            assert!(!cpt_service_code_syntax(code), "{code}");
        }
    }
    #[test]
    fn professional_export_preserves_supported_cpt_suffixes_and_hcpcs_separation() {
        let partner = partner();
        let details = details();
        let now = "2026-10-23T12:34:00Z".parse().unwrap();
        for code in ["12345", "1234f", "1234t", "1234u", "1234m"] {
            let mut claim = claim();
            claim.snapshot["account"]["content"]["lines"][0]["code"] = json!(code);
            let result = generate(&claim, &partner, &details, None, 42, now).unwrap();
            assert!(result.payload.contains(&format!(
                "SV1*HC:{}:25:95*125.50*UN*2*11**1:2~",
                code.to_ascii_uppercase()
            )));
        }
        for code in ["1234A", "A1234", "123F4", "1234*", "1234~"] {
            let mut claim = claim();
            claim.snapshot["account"]["content"]["lines"][0]["code"] = json!(code);
            assert!(generate(&claim, &partner, &details, None, 42, now).is_err());
        }
        let mut claim = claim();
        claim.snapshot["account"]["content"]["lines"][0]["code_system"] = json!("HCPCS");
        claim.snapshot["account"]["content"]["lines"][0]["code"] = json!("1234F");
        assert!(generate(&claim, &partner, &details, None, 42, now).is_err());
        claim.snapshot["account"]["content"]["lines"][0]["code"] = json!("J1234");
        assert!(generate(&claim, &partner, &details, None, 42, now).is_ok());
    }
    #[test]
    fn fy2027_second_character_alpha_diagnosis_survives_claim_preflight_and_export() {
        // CDC FY2027 order file includes QA00101. Format/export must not assume
        // that the second ICD-10-CM character is always numeric.
        let mut claim = claim();
        claim.content["diagnosis_codes"] = json!(["QA0.0101", "Z00.00"]);
        assert!(crate::claims::preflight(&claim).unwrap().is_empty());
        let now = "2026-10-23T12:34:00Z".parse().unwrap();
        let result = generate(&claim, &partner(), &details(), None, 42, now).unwrap();
        assert!(result.payload.contains("HI*ABK:QA00101*ABF:Z0000~"));
    }
    #[test]
    fn technical_acknowledgment_controls_errors_and_versions_are_separate_from_payer_acceptance() {
        let good = ack("42");
        let r = acknowledgment(&good, "x12_999", "000000042", "42", "0001").unwrap();
        assert_eq!(r["outcome"], "accepted");
        assert_eq!(r["claim_acceptance"], false);
        assert_eq!(
            acknowledgment(&ack("WRONG"), "x12_999", "000000042", "42", "0001").unwrap()["outcome"],
            "needs_review"
        );
        assert!(acknowledgment(
            &good.replace("SE*6", "SE*5"),
            "x12_999",
            "000000042",
            "42",
            "0001"
        )
        .is_err());
        for bad in [
            good.replace("IK5*A", "IK5*E"),
            good.replace("AK9*A*1*1*1", "AK9*R*1*1*0"),
            good.replace("SE*6", "PLB*BAD~SE*7"),
        ] {
            assert_eq!(
                acknowledgment(&bad, "x12_999", "000000042", "42", "0001").unwrap()["outcome"],
                "needs_review"
            );
        }
    }
    #[test]
    fn ta1_interchange_only_and_out_of_order_999_are_reviewable() {
        let isa="ISA*00*          *00*          *ZZ*SYNTHETIC      *ZZ*RECEIVER       *261023*1200*^*00501*000000009*0*T*:~";
        assert_eq!(isa.len(), 106);
        let raw = format!("{isa}TA1*000000042*261023*1200*A*000~IEA*0*000000009~");
        let parsed = acknowledgment(&raw, "x12_ta1", "000000042", "42", "0001").unwrap();
        assert_eq!(parsed["outcome"], "needs_review");
        assert_eq!(parsed["claim_acceptance"], false);
        let full = format!(
            "{isa}GS*FA*RECEIVER*SENDER*20261023*1200*9*X*005010X231A1~{}GE*1*9~IEA*1*000000009~",
            ack("42")
        );
        assert_eq!(
            acknowledgment(&full, "x12_999", "000000042", "42", "0001").unwrap()["outcome"],
            "accepted"
        );
        assert!(acknowledgment(
            &full.replace("IEA*1*000000009", "IEA*1*000000010"),
            "x12_999",
            "000000042",
            "42",
            "0001"
        )
        .is_err());
        let bad = ack("42").replace(
            "AK2*837*0001*005010X222A1~IK5*A~",
            "IK5*A~AK2*837*0001*005010X222A1~",
        );
        assert_eq!(
            acknowledgment(&bad, "x12_999", "000000042", "42", "0001").unwrap()["outcome"],
            "needs_review"
        );
    }
    #[test]
    fn secondary_loops_preserve_payers_services_and_diagnosis_pointers() {
        let mut c = claim();
        let d = details();
        let now = "2026-10-23T12:34:00Z".parse().unwrap();
        let primary_coverage = c.snapshot["account"]["coverage_snapshot"].clone();
        c.snapshot["account"]["content"]["lines"] = json!([
            {"code_system":"CPT","code":"99213","modifiers":"25,95","units":2,"amount_cents":7000},
            {"code_system":"CPT","code":"97110","modifiers":"","units":1,"amount_cents":5550}
        ]);
        c.content["line_diagnosis_pointers"] = json!([[1, 2], [2]]);
        c.snapshot["account"]["coverage_snapshot"]["coverage"]["content"]["priority"] =
            json!("secondary");
        c.snapshot["account"]["coverage_snapshot"]["payer"]["content"]["payer_code"] =
            json!("SYN-secondary");
        let mut primary_details = details();
        primary_details.filing_indicator = "MB".into();
        c.snapshot["coordination_of_benefits"] = json!({
            "primary_claim_id":UuidForTest::id(),"primary_claim_version":5,
            "remittance_id":UuidForTest::id(),"remittance_version":3,"row_index":0,
            "payment_date":"2026-10-02","trace":"SYN-TRACE","primary_coverage":primary_coverage,
            "primary_details":primary_details,"paid_units":[2,1],"primary_credits":[],
            "crossover_reference":"Synthetic EOB reviewed","not_forwarded_confirmed":true,"payer_timing_reviewed":true,
            "adjudication":{"control_number":"SYN-PRIMARY","payer_control_number":"SYN-PCN","status":"1","patient_name":"Quinn Synthetic","charged_cents":12550,"paid_cents":8550,"patient_responsibility_cents":4000,
                "services":[{"code":"HC:99213:25:95","charged_cents":7000,"paid_cents":5000,"line_control":"1"},{"code":"HC:97110","charged_cents":5550,"paid_cents":3550,"line_control":"2"}],
                "adjustments":[{"group":"PR","reason_code":"2","amount_cents":2000,"service_index":0},{"group":"PR","reason_code":"2","amount_cents":2000,"service_index":1}]}
        });
        let generated = generate(&c, &partner(), &d, None, 42, now).unwrap();
        let segments: Vec<Vec<&str>> = generated
            .payload
            .split('~')
            .filter(|v| !v.is_empty())
            .map(|s| s.split('*').collect())
            .collect();
        let sv1: Vec<_> = segments.iter().filter(|s| s[0] == "SV1").collect();
        assert_eq!(sv1.len(), 2);
        assert_eq!(sv1[0][7], "1:2");
        assert_eq!(sv1[1][7], "2");
        assert_eq!(segments.iter().filter(|s| s[0] == "CLM").count(), 1);
        let sbr: Vec<_> = segments.iter().filter(|s| s[0] == "SBR").collect();
        assert_eq!((sbr[0][1], sbr[0][9]), ("S", "CI"));
        assert_eq!((sbr[1][1], sbr[1][9]), ("P", "MB"));
        let payers: Vec<_> = segments
            .iter()
            .filter(|s| s[0] == "NM1" && s[1] == "PR")
            .collect();
        assert_eq!(payers[0][9], "SYN-secondary");
        assert_eq!(payers[1][9], "SYN-payer");
        assert!(generated
            .payload
            .contains("SVD*SYN-payer*50.00*HC:99213:25:95**2~CAS*PR*2*20.00~DTP*573*D8*20261002~"));
        assert!(generated
            .payload
            .contains("SVD*SYN-payer*35.50*HC:97110**1~CAS*PR*2*20.00~DTP*573*D8*20261002~"));
        assert_eq!(generated.payload.matches("REF*F8*SYN-PCN").count(), 1);
        for (path, value) in [("status", json!("19")), ("paid_cents", json!(8551))] {
            let mut bad = c.clone();
            bad.snapshot["coordination_of_benefits"]["adjudication"][path] = value;
            assert!(generate(&bad, &partner(), &d, None, 43, now).is_err());
        }
        let mut bad = c.clone();
        bad.snapshot["coordination_of_benefits"]["adjudication"]["services"][1]["line_control"] =
            json!("1");
        assert!(generate(&bad, &partner(), &d, None, 43, now).is_err());
        let mut bad = c.clone();
        bad.snapshot["coordination_of_benefits"]["paid_units"] = json!([2]);
        assert!(generate(&bad, &partner(), &d, None, 43, now).is_err());
        let mut unsupported = details();
        unsupported.filing_indicator = "MB".into();
        assert!(generate(&c, &partner(), &unsupported, None, 43, now).is_err());
    }
    #[test]
    fn outer_whitespace_is_trimmed_and_never_blocks_sending() {
        let mut c = claim();
        let cov = &mut c.snapshot["account"]["coverage_snapshot"]["coverage"]["content"];
        cov["member_id"] = json!(" 1AB2CD3EF45 ");
        cov["plan_name"] = json!("Synthetic Plan\t");
        cov["group_number"] = json!("  SYN-group ");
        let payer = &mut c.snapshot["account"]["coverage_snapshot"]["payer"]["content"];
        payer["name"] = json!(" Synthetic Payer\u{a0}");
        c.snapshot["patient"]["given_name"] = json!(" Quinn ");
        c.snapshot["patient"]["family_name"] = json!("Synthetic\t");
        let g = generate(&c, &partner(), &details(), None, 42, Utc::now()).unwrap();
        assert!(g
            .payload
            .contains("NM1*IL*1*SYNTHETIC*QUINN****MI*1AB2CD3EF45~"));
        assert!(g.payload.contains("SBR*P*18*SYN-group*Synthetic Plan"));
        assert!(g
            .payload
            .contains("NM1*PR*2*SYNTHETIC PAYER*****PI*SYN-payer~"));
    }
    #[test]
    fn frozen_organization_dashes_convert_only_in_outbound_837p() {
        let mut c = claim();
        let billing = "Synthetic Development Clinic — Do Not Transmit";
        let payer = "Synthetic Local RCM Test — Do Not Transmit";
        c.content["billing_provider_name"] = json!(billing);
        c.snapshot["account"]["coverage_snapshot"]["payer"]["content"]["name"] = json!(payer);
        assert!(crate::claims::preflight(&c).unwrap().is_empty());

        let g = generate(&c, &partner(), &details(), None, 42, Utc::now()).unwrap();
        assert!(g
            .payload
            .contains("NM1*85*2*SYNTHETIC DEVELOPMENT CLINIC - DO NOT TRANSMIT*****XX*"));
        assert!(g
            .payload
            .contains("NM1*PR*2*SYNTHETIC LOCAL RCM TEST - DO NOT TRANSMIT*****PI*SYN-payer~"));
        assert_eq!(c.content["billing_provider_name"], billing);
        assert_eq!(
            c.snapshot["account"]["coverage_snapshot"]["payer"]["content"]["name"],
            payer
        );
        assert!(element("SYN—MEMBER", 2, 80, "member_id").is_err());
        assert!(organization_name("A—B~C", "payer_name").is_err());
        assert!(organization_name(&format!("{}—Z", "A".repeat(59)), "payer_name").is_err());
    }

    #[test]
    fn element_trim_and_inner_check() {
        assert_eq!(element("  ABC  ", 2, 80, "member_id").unwrap(), "ABC");
        assert_eq!(
            element("\tABC123\u{a0}".to_string().as_str(), 2, 80, "member_id").unwrap(),
            "ABC123"
        );
        assert_eq!(element("   ", 0, 50, "group_number").unwrap(), "");
    }
    #[test]
    fn inner_delimiter_and_overlong_are_named_and_plain_words() {
        // generate() runs claims::preflight first, so an inner bad character or an
        // over-long value is reported by preflight with a named message before the
        // file is ever built. The member ID and plan name carry the bad value here.
        let mut c = claim();
        c.snapshot["account"]["coverage_snapshot"]["coverage"]["content"]["member_id"] =
            json!("1AB*CD");
        let issues = crate::claims::preflight(&c).unwrap();
        assert!(
            issues
                .iter()
                .any(|i| i.starts_with("Member ID") && i.contains("plain letters")),
            "{issues:?}"
        );

        let mut c = claim();
        c.snapshot["account"]["coverage_snapshot"]["coverage"]["content"]["plan_name"] =
            json!("x".repeat(51));
        let issues = crate::claims::preflight(&c).unwrap();
        assert!(
            issues
                .iter()
                .any(|i| i.starts_with("Insurance plan name") && i.contains("plain letters")),
            "{issues:?}"
        );

        // No refusal reaches billing staff with the old technical words.
        for banned in ["EDI", "X12", "ASCII", "delimiter", "whitespace"] {
            for issue in &issues {
                assert!(!issue.contains(banned), "{banned} in {issue}");
            }
            for label in ["member_id", "plan_name", "payer_name", "address_line1"] {
                assert!(
                    !field_error(label).contains(banned),
                    "{banned} in {label} message"
                );
            }
        }
    }
}

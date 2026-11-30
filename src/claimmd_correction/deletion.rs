// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026 P Industries
use super::{db, held_records};
use crate::{
    auth::Actor,
    billing, claims,
    error::{Error, Result},
    State,
};
use axum::{
    extract::{Path, State as ExtractState},
    http::HeaderMap,
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

const EVENT: &str = "claimmd_untransmitted_deletion_reconciled";
const EVIDENCE_CONFLICT: &str = "The original delivery has conflicting or incomplete evidence.";

#[derive(Deserialize, Serialize)]
struct Source {
    report_id: Uuid,
    submission_id: Uuid,
    external_claim_id: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ReconcileDeletion {
    report_id: Uuid,
    submission_id: Uuid,
    reason: String,
}

#[derive(sqlx::FromRow)]
struct Binding {
    delivery_job_id: Uuid,
    route_key: String,
    binding_hash: String,
    receipt_reference: String,
    partner_id: Uuid,
    usage: String,
    delivered_at: DateTime<Utc>,
}

#[derive(sqlx::FromRow)]
struct Archive {
    request_id: Uuid,
    request_hash: String,
    response: Value,
    archived_at: DateTime<Utc>,
}

async fn held_source(tx: &mut Transaction<'_, Postgres>, tenant: Uuid, id: Uuid) -> Result<Source> {
    held_records(tx, tenant, &[id])
        .await?
        .into_iter()
        .find_map(|held| {
            Some(Source {
                report_id: held.report_id,
                submission_id: held.submission_id,
                external_claim_id: crate::claimmd::claim_receipt_id(&held.external_claim_id)?,
            })
        })
        .ok_or(Error::Conflict(
            "This claim is no longer held on a verified Claim.MD delivery.",
        ))
}

// Recheck the original delivery and contradictory evidence both at cancellation
// and before preparing its successor. A later provider reply may have arrived.
async fn binding(
    tx: &mut Transaction<'_, Postgres>,
    tenant: Uuid,
    id: Uuid,
    source: &Source,
    successor: Option<Uuid>,
) -> Result<Option<Binding>> {
    Ok(sqlx::query_as(
        r#"
        SELECT j.id AS delivery_job_id, j.route_key, cn.binding_hash,
               j.receipt_reference, s.partner_id, cn.usage, d.created_at AS delivered_at
        FROM ehr_claims c
        JOIN edi_submissions s ON s.tenant_id=c.tenant_id AND s.claim_id=c.id AND s.id=$3
        JOIN edi_remote_reports w ON w.tenant_id=s.tenant_id AND w.native_id=s.id AND w.id=$4
        JOIN edi_delivery_jobs j ON j.tenant_id=s.tenant_id AND j.submission_id=s.id AND j.route_key=w.route_key
        JOIN edi_connections cn ON cn.tenant_id=j.tenant_id AND cn.route_key=j.route_key
          AND cn.partner_id=s.partner_id AND cn.usage=s.partner_snapshot#>>'{content,usage}'
        JOIN claim_revisions d ON d.tenant_id=c.tenant_id AND d.claim_id=c.id
          AND d.version=s.delivered_claim_version AND d.evidence->>'delivery_job_id'=j.id::text
          AND d.evidence->>'receipt_reference'=j.receipt_reference
        WHERE c.tenant_id=$1 AND c.id=$2 AND c.frequency='original' AND c.status IN ('submitted','void')
          AND c.source_history_id IS NULL AND btrim(c.payer_control_number)=''
          AND cn.adapter='claim_md' AND s.status='delivered' AND s.technical_status='needs_review'
          AND s.payer_outcome='pending' AND j.status='delivered'
          AND w.status='retrieved' AND w.native_kind='submission' AND w.format='claimmd_status'
          AND w.metadata->>'source'='claimmd_response_api' AND w.parse_summary#>>'{message,status}'='W'
          AND ltrim(w.parse_summary->>'claimmd_id','0')=ltrim($5,'0')
          AND (
            (split_part(j.receipt_reference,':',1)='claimmd-claim'
              AND ltrim(split_part(j.receipt_reference,':',2),'0')=ltrim($5,'0'))
            OR (split_part(j.receipt_reference,':',1)='claimmd-file'
              AND ltrim(split_part(j.receipt_reference,':',2),'0')=ltrim(w.parse_summary->>'fileid','0'))
          )
          AND NOT EXISTS (
            SELECT 1 FROM claim_revisions r WHERE r.tenant_id=c.tenant_id AND r.claim_id=c.id
              AND (r.snapshot->>'status' IN ('accepted','adjudicated')
                   OR r.evidence->>'event'='claimmd_payer_acceptance'
                   OR r.evidence->>'action' IN ('record_acceptance','record_payer_acceptance')
                   OR btrim(coalesce(r.snapshot->>'payer_control_number',''))<>'')
          )
          AND NOT EXISTS (SELECT 1 FROM era_postings e WHERE e.tenant_id=c.tenant_id AND e.claim_id=c.id)
          AND NOT EXISTS (
            SELECT 1 FROM edi_remote_reports r
            WHERE r.tenant_id=j.tenant_id AND r.route_key=j.route_key AND r.status='retrieved'
              AND r.format='claimmd_status' AND r.metadata->>'source'='claimmd_response_api'
              AND ((r.native_kind='submission' AND r.native_id=s.id)
                   OR ltrim(r.parse_summary->>'claimmd_id','0')=ltrim($5,'0'))
              AND (btrim(coalesce(r.parse_summary->>'sender_icn',''))<>''
                   OR (upper(btrim(coalesce(r.parse_summary->>'senderid',''))) NOT IN ('','CLMMD')
                       AND (r.parse_summary->>'status' IN ('A','R')
                            OR r.parse_summary#>>'{message,status}' IN ('A','R'))))
          )
          AND NOT EXISTS (
            SELECT 1 FROM edi_submissions other
            LEFT JOIN edi_delivery_jobs attempt ON attempt.tenant_id=other.tenant_id AND attempt.submission_id=other.id
            WHERE other.tenant_id=c.tenant_id AND other.claim_id=c.id AND other.id<>s.id
              AND (other.status<>'cancelled' OR coalesce(attempt.attempts,0)>0
                   OR attempt.status IN ('leased','unknown','delivered'))
          )
          AND NOT EXISTS (
            SELECT 1 FROM ehr_claims later
            WHERE later.tenant_id=c.tenant_id AND later.account_id=c.account_id AND later.payer_id=c.payer_id
              AND (later.created_at,later.id)>(c.created_at,c.id)
              AND later.id IS DISTINCT FROM $6
              AND (later.status<>'void' OR EXISTS (
                SELECT 1 FROM edi_submissions prior
                WHERE prior.tenant_id=later.tenant_id AND prior.claim_id=later.id AND prior.status='delivered'
              ))
          )
        "#,
    )
    .bind(tenant)
    .bind(id)
    .bind(source.submission_id)
    .bind(source.report_id)
    .bind(&source.external_claim_id)
    .bind(successor)
    .fetch_optional(&mut **tx)
    .await?)
}

// A complete, exact echo of requested IDs proves this result was solicited.
// Older archives also have the request digest, but did not store the route.
fn archive_status(archive: &Archive, claimmd_id: &str) -> Option<&'static str> {
    let response = crate::claimmd_operations::archive_provider_result(&archive.response);
    let rows = match response.get("result")? {
        Value::Array(rows) => rows.as_slice(),
        row @ Value::Object(_) => std::slice::from_ref(row),
        _ => return None,
    };
    let ids: Option<Vec<_>> = rows
        .iter()
        .map(|row| crate::claimmd::claim_receipt_id(&row["claimid"]))
        .collect();
    let mut ids = ids?;
    let mut matching = ids
        .iter()
        .enumerate()
        .filter(|(_, id)| id.trim_start_matches('0') == claimmd_id.trim_start_matches('0'));
    let (index, _) = matching.next()?;
    if matching.next().is_some() {
        return None;
    }
    ids.sort();
    ids.dedup();
    if ids.len() != rows.len()
        || crate::oauth::hash(&serde_json::to_string(&ids).ok()?) != archive.request_hash
    {
        return None;
    }
    let row = &rows[index];
    if row["success"] != "1" && row["success"] != 1 {
        return None;
    }
    match row["delete_status"].as_str()? {
        "deleted" => Some("deleted"),
        "archived" => Some("archived"),
        _ => None,
    }
}

async fn archive(
    tx: &mut Transaction<'_, Postgres>,
    tenant: Uuid,
    source: &Source,
    binding: &Binding,
) -> Result<Option<Archive>> {
    let results: Vec<Archive> = sqlx::query_as(
        r#"
        SELECT x.request_id, x.request_hash, x.response, x.updated_at AS archived_at
        FROM claimmd_external_requests x
        JOIN edi_provider_settings p ON p.tenant_id=x.tenant_id AND p.id=x.setting_id
        CROSS JOIN LATERAL (SELECT CASE WHEN x.response?'result'
               THEN x.response->'result' ELSE x.response#>'{archive_provider_result,result}' END AS rows) payload
        WHERE x.tenant_id=$1 AND x.operation='archive' AND x.status='completed'
          AND p.provider='claim_md' AND p.partner_id=$2 AND p.usage=$3
          AND x.created_at >= $4
          AND (
            (NOT (x.response?'result')
              AND x.response#>>'{archive_execution,route_key}'=$5
              AND x.response#>>'{archive_execution,binding_hash}'=$6)
            OR (x.response?'result'
                AND 'native_claimmd_'||replace(p.id::text,'-','')||'_'||p.credential_revision=$5)
          )
          AND EXISTS (
            SELECT 1 FROM jsonb_array_elements(CASE jsonb_typeof(payload.rows)
              WHEN 'array' THEN payload.rows WHEN 'object' THEN jsonb_build_array(payload.rows)
              ELSE '[]'::jsonb END) AS item
            WHERE ltrim(item->>'claimid','0')=ltrim($7,'0')
          )
        ORDER BY x.updated_at DESC, x.request_id
        "#,
    )
    .bind(tenant)
    .bind(binding.partner_id)
    .bind(&binding.usage)
    .bind(binding.delivered_at)
    .bind(&binding.route_key)
    .bind(&binding.binding_hash)
    .bind(&source.external_claim_id)
    .fetch_all(&mut **tx)
    .await?;

    let mut deleted = None;
    for result in results {
        match archive_status(&result, &source.external_claim_id) {
            Some("deleted") if deleted.is_none() => deleted = Some(result),
            Some("archived") => {
                return Err(Error::Conflict(
                    "Claim.MD recorded a prior transmission for this claim. Review the saved history.",
                ));
            }
            _ => {}
        }
    }
    Ok(deleted)
}

async fn reconciled_source(
    tx: &mut Transaction<'_, Postgres>,
    tenant: Uuid,
    id: Uuid,
) -> Result<Option<Source>> {
    let evidence: Option<Value> = sqlx::query_scalar(
        "SELECT r.evidence->'source' FROM claim_revisions r
         JOIN ehr_claims c ON c.tenant_id=r.tenant_id AND c.id=r.claim_id
         WHERE r.tenant_id=$1 AND r.claim_id=$2 AND c.status='void' AND r.evidence->>'event'=$3
         ORDER BY r.version DESC LIMIT 1",
    )
    .bind(tenant)
    .bind(id)
    .bind(EVENT)
    .fetch_optional(&mut **tx)
    .await?;
    evidence
        .map(|value| {
            serde_json::from_value(value)
                .map_err(|_| Error::Integrity("Invalid Claim.MD deletion evidence"))
        })
        .transpose()
}

pub(crate) async fn reconciled_deleted_original(
    tx: &mut Transaction<'_, Postgres>,
    tenant: Uuid,
    id: Uuid,
) -> Result<bool> {
    deletion_still_verified(tx, tenant, id, None).await
}

pub(crate) async fn reconciled_deleted_original_for_successor(
    tx: &mut Transaction<'_, Postgres>,
    tenant: Uuid,
    id: Uuid,
    successor: Uuid,
) -> Result<bool> {
    deletion_still_verified(tx, tenant, id, Some(successor)).await
}

async fn deletion_still_verified(
    tx: &mut Transaction<'_, Postgres>,
    tenant: Uuid,
    id: Uuid,
    successor: Option<Uuid>,
) -> Result<bool> {
    let Some(source) = reconciled_source(tx, tenant, id).await? else {
        return Ok(false);
    };
    Ok(binding(tx, tenant, id, &source, successor).await?.is_some())
}

async fn require_access(state: &State, actor: &Actor) -> Result<()> {
    actor.scheduling()?;
    crate::access_policies::require_native(state, actor, "claims", "edit").await
}

pub(crate) async fn read_deletion(
    a: Actor,
    ExtractState(state): ExtractState<State>,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>> {
    require_access(&state, &a).await?;
    let mut tx = db(&state)?.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        .execute(&mut *tx)
        .await?;
    let claim = claims::claim_row(&mut tx, &a, id).await?;
    let source = held_source(&mut tx, a.tenant_id, id).await?;
    let binding = binding(&mut tx, a.tenant_id, id, &source, None)
        .await?
        .ok_or(Error::Conflict(EVIDENCE_CONFLICT))?;
    let archive = archive(&mut tx, a.tenant_id, &source, &binding).await?;
    crate::postgres::audit(&mut tx, &a, "claim.read", id).await?;
    tx.commit().await?;
    let mut result = json!({
        "claim_version":claim.version,"report_id":source.report_id,"submission_id":source.submission_id,
        "outcome":if archive.is_some() { "deleted" } else { "not_verified" },
    });
    if let Some(archive) = archive {
        result["archived_at"] = json!(archive.archived_at);
    }
    Ok(Json(result))
}

pub(crate) async fn reconcile_deletion(
    a: Actor,
    ExtractState(state): ExtractState<State>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    Json(input): Json<ReconcileDeletion>,
) -> Result<Json<Value>> {
    require_access(&state, &a).await?;
    let reason = input.reason.trim();
    crate::model::text(reason, 1000)?;
    let version = crate::expected(&headers)?;
    let mut tx = db(&state)?.begin().await?;
    billing::tenant_lock(&mut tx, &a).await?;
    let claim = claims::claim_row(&mut tx, &a, id).await?;
    let matches = |source: &Source| {
        (source.report_id, source.submission_id) == (input.report_id, input.submission_id)
    };
    let reply = |version| {
        Json(json!({"claim_id":id,"claim_version":version,"status":"void","outcome":"reconciled"}))
    };
    if claim.status == "void"
        && reconciled_source(&mut tx, a.tenant_id, id)
            .await?
            .as_ref()
            .is_some_and(matches)
    {
        tx.commit().await?;
        return Ok(reply(claim.version));
    }
    if claim.version != version {
        return Err(Error::Conflict(
            "The claim changed. Reopen it before reconciling the deletion.",
        ));
    }
    let source = held_source(&mut tx, a.tenant_id, id).await?;
    if !matches(&source) {
        return Err(Error::Conflict(
            "The original Claim.MD response or submission changed.",
        ));
    }
    crate::delivery::ensure_claim_unreserved(&mut tx, &a, id).await?;
    let binding = binding(&mut tx, a.tenant_id, id, &source, None)
        .await?
        .ok_or(Error::Conflict(EVIDENCE_CONFLICT))?;
    let archive = archive(&mut tx, a.tenant_id, &source, &binding)
        .await?
        .ok_or(Error::Conflict(
            "There is no verified Claim.MD deletion for the original delivery.",
        ))?;
    sqlx::query(
        "UPDATE ehr_claims SET status='void',version=version+1 WHERE tenant_id=$1 AND id=$2",
    )
    .bind(a.tenant_id)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    let updated = claims::revision(
        &mut tx,
        &a,
        id,
        reason,
        json!({
            "event":EVENT,"source":source,"archive_request_id":archive.request_id,
            "archive_completed_at":archive.archived_at,"delivery_job_id":binding.delivery_job_id,
            "route_key":binding.route_key,"receipt_reference":binding.receipt_reference,
            "provider_outcome":"deleted_without_transmission",
        }),
    )
    .await?;
    tx.commit().await?;
    Ok(reply(updated.version))
}

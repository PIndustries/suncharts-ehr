// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026 P Industries
use super::*;

struct Held {
    router: Router,
    db: PgPool,
    actor: Actor,
    config: suncharts_engine::delivery::Config,
    server: tokio::task::JoinHandle<()>,
    claim: Value,
    setting: Uuid,
    path: String,
    source: Value,
    version: i64,
}

impl Held {
    async fn new() -> Self {
        let (router, db, actor, _) = setup().await;
        let (claim, partner, out, receipt) = delivered_claimmd_claim(&router, &actor).await;
        Self::from_original(router, db, actor, claim, partner, out, receipt).await
    }

    async fn from_original(
        router: Router,
        db: PgPool,
        actor: Actor,
        claim: Value,
        partner: Value,
        out: Value,
        receipt: Value,
    ) -> Self {
        let control = claim["control_number"].clone();
        let mut warning = claimmd_status_claim(&control, 1, "A", "CLMMD", "");
        let mut acceptance = claimmd_status_claim(&control, 2, "A", "SYNPAYER", "PAYER123");
        let original_payer =
            &claim["snapshot"]["account"]["coverage_snapshot"]["payer"]["content"]["payer_code"];
        warning["payerid"] = original_payer.clone();
        acceptance["payerid"] = original_payer.clone();
        warning["messages"] = json!([{
            "responseid":1,"status":"W","mesgid":"WARN",
            "message":"Synthetic clearinghouse hold for service date verification"
        }]);
        let (mut config, server, _) = claimmd_feed(
            &actor,
            &partner,
            ClaimMdFeed {
                receipt,
                pages: [
                    ("0".into(), claimmd_page(vec![warning])),
                    ("1".into(), claimmd_page(vec![acceptance])),
                ]
                .into_iter()
                .collect(),
                empty: json!({}),
            },
        )
        .await;
        let setting = Uuid::new_v4();
        let partner_id = partner["id"].as_str().unwrap().parse::<Uuid>().unwrap();
        sqlx::query("INSERT INTO edi_provider_settings(tenant_id,id,partner_id,provider,usage,label,encrypted_key,credential_fingerprint,start_at) VALUES($1,$2,$3,'claim_md','T','Synthetic loopback',repeat('s',32)::bytea,$4,clock_timestamp())")
            .bind(actor.tenant_id).bind(setting).bind(partner_id)
            .bind(suncharts_engine::oauth::hash(&setting.to_string())).execute(&db).await.unwrap();
        config.routes[0].key = format!("native_claimmd_{}_1", setting.simple());
        let delivery_path = format!(
            "/api/v1/billing/submissions/{}/delivery",
            out["id"].as_str().unwrap()
        );
        let (status, job) = schedule_call(
            &router,
            &actor,
            "POST",
            &delivery_path,
            json!({"request_id":Uuid::new_v4(),"route_key":config.routes[0].key,"reason":"Deliver only to the synthetic loopback fixture"}),
            Some(1),
        )
        .await;
        assert_eq!(status, 200, "{job}");
        assert!(suncharts_engine::delivery::process_one(&db, &config)
            .await
            .unwrap());
        assert!(suncharts_engine::retrieval::poll_one(&db, &config)
            .await
            .unwrap());
        let path = format!(
            "/api/v1/billing/claims/{}/claimmd-correction/reconcile-deletion",
            claim["id"].as_str().unwrap()
        );
        let (status, source) =
            schedule_call(&router, &actor, "GET", &path, Value::Null, None).await;
        assert_eq!(status, 200, "{source}");
        assert_eq!(source["outcome"], "not_verified");
        assert_eq!(source["submission_id"], out["id"]);
        let version = source["claim_version"].as_i64().unwrap();
        Self {
            router,
            db,
            actor,
            config,
            server,
            claim,
            setting,
            path,
            source,
            version,
        }
    }

    async fn store_archive(&self, requested: &str, mut result: Value, route_key: Option<&str>) {
        if let Some(key) = route_key {
            let binding: String = sqlx::query_scalar(
                "SELECT binding_hash FROM edi_connections WHERE tenant_id=$1 AND route_key=$2",
            )
            .bind(self.actor.tenant_id)
            .bind(&self.config.routes[0].key)
            .fetch_one(&self.db)
            .await
            .unwrap();
            result = json!({"archive_provider_result":result,
                "archive_execution":{"route_key":key,"binding_hash":binding}});
        }
        let digest = suncharts_engine::oauth::hash(&json!([requested]).to_string());
        sqlx::query("INSERT INTO claimmd_external_requests(tenant_id,request_id,setting_id,operation,request_hash,actor_id,reason,status,response) VALUES($1,$2,$3,'archive',$4,$5,'Synthetic saved provider reply','completed',$6)")
            .bind(self.actor.tenant_id).bind(Uuid::new_v4()).bind(self.setting)
            .bind(digest).bind(self.actor.sub).bind(result).execute(&self.db).await.unwrap();
    }

    fn request(&self) -> Value {
        json!({"report_id":self.source["report_id"],"submission_id":self.source["submission_id"],
               "reason":"Verified Claim.MD removed the synthetic unsent claim"})
    }

    async fn reconcile(&self, request: Value, version: i64) -> (StatusCode, Value) {
        schedule_call(
            &self.router,
            &self.actor,
            "POST",
            &self.path,
            request,
            Some(version),
        )
        .await
    }
}

fn result(id: &str, status: &str, success: &str) -> Value {
    json!({"result":[{"claimid":id,"delete_status":status,"success":success}]})
}

#[tokio::test]
async fn claimmd_deletion_accepts_only_proven_exact_original_provider_record() {
    let held = Held::new().await;
    let expected_id = "902000001";
    let ledger = claimmd_ledger(&held.db, &held.actor, &held.claim).await;
    let upcoming = held.request();

    for (requested, reply, route) in [
        ("902000002", result(expected_id, "deleted", "1"), None),
        (expected_id, result(expected_id, "deleted", "0"), None),
        (
            expected_id,
            result(expected_id, "deleted", "1"),
            Some("different-account-generation"),
        ),
    ] {
        held.store_archive(requested, reply, route).await;
        assert_eq!(held.reconcile(upcoming.clone(), held.version).await.0, 409);
    }

    held.store_archive(expected_id, result(expected_id, "deleted", "1"), None)
        .await;
    let mut wrong_report = upcoming.clone();
    wrong_report["report_id"] = json!(Uuid::new_v4());
    assert_eq!(held.reconcile(wrong_report, held.version).await.0, 409);
    assert_eq!(
        held.reconcile(upcoming.clone(), held.version - 1).await.0,
        409
    );
    let (status, evidence) = schedule_call(
        &held.router,
        &held.actor,
        "GET",
        &held.path,
        Value::Null,
        None,
    )
    .await;
    assert_eq!(status, 200);
    assert_eq!(evidence["outcome"], "deleted");
    assert!(evidence["archived_at"].is_string());

    let mut read_only = held.actor.clone();
    read_only.role = Role::ReadOnly;
    assert_eq!(
        schedule_call(
            &held.router,
            &read_only,
            "POST",
            &held.path,
            upcoming.clone(),
            Some(held.version)
        )
        .await
        .0,
        403
    );
    let (status, completed) = held.reconcile(upcoming.clone(), held.version).await;
    assert_eq!(status, 200, "{completed}");
    assert_eq!(
        completed,
        json!({"claim_id":held.claim["id"],"claim_version":held.version+1,"status":"void","outcome":"reconciled"})
    );
    assert_eq!(
        held.reconcile(upcoming, held.version).await,
        (StatusCode::OK, completed)
    );

    let claim_id = held.claim["id"].as_str().unwrap().parse::<Uuid>().unwrap();
    let (status, frozen, event, artifacts, jobs): (String, Value, i64, i64, i64) = sqlx::query_as(
        "SELECT status,snapshot,
          (SELECT count(*) FROM claim_revisions r WHERE r.tenant_id=c.tenant_id AND r.claim_id=c.id AND r.evidence->>'event'='claimmd_untransmitted_deletion_reconciled'),
          (SELECT count(*) FROM edi_submissions s WHERE s.tenant_id=c.tenant_id AND s.claim_id=c.id AND s.status='delivered'),
          (SELECT count(*) FROM edi_delivery_jobs j JOIN edi_submissions s ON s.tenant_id=j.tenant_id AND s.id=j.submission_id WHERE s.tenant_id=c.tenant_id AND s.claim_id=c.id AND j.status='delivered')
          FROM ehr_claims c WHERE tenant_id=$1 AND id=$2",
    ).bind(held.actor.tenant_id).bind(claim_id).fetch_one(&held.db).await.unwrap();
    assert_eq!((status.as_str(), event, artifacts, jobs), ("void", 1, 1, 1));
    assert_eq!(frozen, held.claim["snapshot"]);
    assert_eq!(
        claimmd_ledger(&held.db, &held.actor, &held.claim).await,
        ledger
    );
    held.server.abort();
}

#[tokio::test]
async fn claimmd_deletion_rejects_prior_transmission_and_acceptance_evidence() {
    let held = Held::new().await;
    let expected_id = "902000001";
    let route = &held.config.routes[0].key;
    held.store_archive(
        expected_id,
        result(expected_id, "deleted", "1"),
        Some(route),
    )
    .await;
    let (status, evidence) = schedule_call(
        &held.router,
        &held.actor,
        "GET",
        &held.path,
        Value::Null,
        None,
    )
    .await;
    assert_eq!(status, 200, "{evidence}");
    assert_eq!(evidence["outcome"], "deleted");

    held.store_archive(
        expected_id,
        result(expected_id, "archived", "1"),
        Some(route),
    )
    .await;
    assert_eq!(held.reconcile(held.request(), held.version).await.0, 409);
    sqlx::query("UPDATE edi_connections SET next_poll_at=now() WHERE tenant_id=$1")
        .bind(held.actor.tenant_id)
        .execute(&held.db)
        .await
        .unwrap();
    assert!(
        suncharts_engine::retrieval::poll_one(&held.db, &held.config)
            .await
            .unwrap()
    );
    assert_eq!(
        held.reconcile(held.request(), held.version + 2).await.0,
        409
    );
    let state = claimmd_page_state(&held.router, &held.actor, &held.claim).await;
    assert_eq!(state["claim_status"], "accepted");
    held.server.abort();
}

async fn prepare_bluecard_hold() -> Held {
    let (r, db, a, cookie) = setup().await;
    let home = billing_payer_named(&r, &a, "Synthetic Blue Massachusetts", "00200").await;
    billing_payer_named(&r, &a, "Synthetic Horizon NJ", "22099").await;
    let (patient, visit) = billing_patient_visit(&r, &a).await;
    let base = format!("/api/v1/patients/{}", patient["id"].as_str().unwrap());
    let (status, coverage) = schedule_call(&r,&a,"POST",&format!("{base}/coverages"),
        json!({"request_id":Uuid::new_v4(),"content":coverage_content(&home),"reason":"Synthetic BlueCard coverage"}),None).await;
    assert_eq!(status, 200, "{coverage}");
    let mut charges = charge_content(&visit, Some(&coverage));
    charges["lines"] = json!([
        {"code_system":"CPT","code":"64405","description":"Synthetic occipital nerve service","modifiers":"50","units":1,"amount_cents":8500,"diagnosis_codes":["M54.81"]},
        {"code_system":"CPT","code":"20553","description":"Synthetic trigger-point procedures","modifiers":"","units":1,"amount_cents":4050,"diagnosis_codes":["M79.18"]}
    ]);
    let (status, account) = schedule_call(&r,&a,"POST",&format!("{base}/billing/accounts"),
        json!({"request_id":Uuid::new_v4(),"content":charges,"reason":"Synthetic charges to recover"}),None).await;
    assert_eq!(status, 200, "{account}");
    let visit_path = format!("/api/v1/visits/{}", visit["id"].as_str().unwrap());
    assert_eq!(schedule_call(&r,&a,"PUT",&format!("{visit_path}/note"),
        json!({"subjective":"Synthetic","objective":"Synthetic","assessment":"Synthetic","plan":"Synthetic"}),Some(1)).await.0,200);
    assert_eq!(
        schedule_call(
            &r,
            &a,
            "POST",
            &format!("{visit_path}/sign"),
            Value::Null,
            Some(2)
        )
        .await
        .0,
        200
    );
    let account_path = format!(
        "{base}/billing/accounts/{}",
        account["id"].as_str().unwrap()
    );
    assert_eq!(
        schedule_call(
            &r,
            &a,
            "POST",
            &format!("{account_path}/actions"),
            json!({"action":"post","reason":"Reviewed synthetic charges"}),
            Some(1)
        )
        .await
        .0,
        200
    );
    let mut content = claim_content();
    content["diagnosis_codes"] = json!(["M54.81", "M79.18"]);
    content["line_diagnosis_pointers"] = json!([[1], [2]]);
    let (status, claim) = schedule_call(&r,&a,"POST",&format!("{account_path}/claims"),
        json!({"request_id":Uuid::new_v4(),"frequency":"original","content":content,"reason":"Synthetic original"}),Some(2)).await;
    assert_eq!(status, 200, "{claim}");
    let path = format!("/api/v1/billing/claims/{}", claim["id"].as_str().unwrap());
    assert_eq!(
        schedule_call(
            &r,
            &a,
            "POST",
            &format!("{path}/actions"),
            json!({"action":"ready","reason":"Ready to submit synthetic original"}),
            Some(1)
        )
        .await
        .0,
        200
    );
    let (status, partner) = schedule_call(&r,&a,"POST","/api/v1/billing/clearinghouses",
        json!({"request_id":Uuid::new_v4(),"content":edi_partner_content(),"reason":"Synthetic loopback route"}),None).await;
    assert_eq!(status, 200, "{partner}");
    let (status, out) = schedule_call(&r,&a,"POST",&format!("{path}/837p"),
        json!({"request_id":Uuid::new_v4(),"partner_id":partner["id"],"partner_version":1,"details":edi_details(),"reason":"Reviewed synthetic original artifact"}),Some(2)).await;
    assert_eq!(status, 200, "{out}");

    // The practice began using its group billing identity after the original claim.
    let (status, _, organization) = json_call(&r,"POST","/api/v1/practice/billing-organizations",None,Some(&cookie),
        json!({"request_id":Uuid::new_v4(),"name":"Synthetic Group Billing","npi":"1245319599","tax_id":"000000017","tax_id_type":"E","active":true,"reason":"Review group billing NPI for future claims"})).await;
    assert_eq!(status, 200, "{organization}");
    sqlx::query("INSERT INTO practice_facilities(tenant_id,id,name,address) VALUES($1,$2,'Synthetic Group Billing','1 Synthetic Way, Chicago, IL 60601')")
        .bind(a.tenant_id).bind(Uuid::new_v4()).execute(&db).await.unwrap();
    sqlx::query("INSERT INTO patient_demographics(tenant_id,patient_id,version,content) VALUES($1,$2,1,$3)")
        .bind(a.tenant_id).bind(patient["id"].as_str().unwrap().parse::<Uuid>().unwrap())
        .bind(json!({"address":{"line1":"2 Synthetic Way","city":"Chicago","region":"IL","postal_code":"60601","country":"US"}}))
        .execute(&db).await.unwrap();
    let receipt = json!({"claim":[{
        "pcn":claim["control_number"],"remote_claimid":claim["control_number"],
        "bill_npi":"1234567893","claimmd_id":"902000001"
    }]});
    Held::from_original(r, db, a, claim, partner, out, receipt).await
}

#[tokio::test]
async fn claimmd_deletion_roundtrip_prepares_one_reviewed_original_then_sends() {
    let held = prepare_bluecard_hold().await;
    let original_id = held.claim["id"].as_str().unwrap().parse::<Uuid>().unwrap();
    let original_control = held.claim["control_number"].as_str().unwrap();
    let account_id = held.claim["account_id"]
        .as_str()
        .unwrap()
        .parse::<Uuid>()
        .unwrap();
    let mrn = held.claim["snapshot"]["patient"]["mrn"].as_str().unwrap();
    let account_content: Value =
        sqlx::query_scalar("SELECT content FROM billing_accounts WHERE tenant_id=$1 AND id=$2")
            .bind(held.actor.tenant_id)
            .bind(account_id)
            .fetch_one(&held.db)
            .await
            .unwrap();
    let ledger = claimmd_ledger(&held.db, &held.actor, &held.claim).await;
    held.store_archive(
        "902000001",
        result("902000001", "deleted", "1"),
        Some(&held.config.routes[0].key),
    )
    .await;
    let (status, reconciled) = held.reconcile(held.request(), held.version).await;
    assert_eq!(status, 200, "{reconciled}");
    let path = format!("/api/v1/billing/claims/{original_id}/claimmd-correction/prepare-original");
    let (status, review) =
        schedule_call(&held.router, &held.actor, "GET", &path, Value::Null, None).await;
    assert_eq!(status, 200, "{review}");
    assert_eq!(review["service_date"], "2026-10-01");
    assert_eq!(review["local_blue_route"]["payer_code"], "22099");
    assert_eq!(review["clinic_billing_npi"], "1245319599");
    assert_eq!(review["mrn_available"], true);
    assert_eq!(review["patient_control"]["source"], "mrn");
    assert_eq!(review["patient_control"]["value"], mrn);
    assert_eq!(review["route_selection"]["requires_choice"], true);
    assert!(review["review_token"].is_string());
    assert_eq!(
        review["lines"],
        json!([
            {"index":0,"code":"64405","modifiers":["50"]},
            {"index":1,"code":"20553","modifiers":[]}
        ])
    );
    let version = review["claim_version"].as_i64();
    let corrected_day = "2026-10-02";
    let request = json!({
        "request_id":Uuid::new_v4(),"service_date":corrected_day,
        "use_local_blue":true,"route_reviewed":true,"reason":"Reviewed exact synthetic correction",
        "review_token":review["review_token"],
        "modifiers":[{"index":0,"modifiers":["50","XS"]},{"index":1,"modifiers":[]}]
    });
    for invalid_day in [
        "2025-12-31".to_owned(),
        (Utc::now().date_naive() + chrono::Days::new(1)).to_string(),
    ] {
        let mut wrong_day = request.clone();
        wrong_day["service_date"] = json!(invalid_day);
        assert_eq!(
            schedule_call(&held.router, &held.actor, "POST", &path, wrong_day, version)
                .await
                .0,
            400
        );
    }
    let mut unreviewed = request.clone();
    unreviewed["route_reviewed"] = json!(false);
    assert_eq!(
        schedule_call(
            &held.router,
            &held.actor,
            "POST",
            &path,
            unreviewed,
            version
        )
        .await
        .0,
        400
    );
    let mut stale = request.clone();
    stale["review_token"] = json!("stale-review");
    assert_eq!(
        schedule_call(&held.router, &held.actor, "POST", &path, stale, version)
            .await
            .0,
        409
    );
    let (status, draft) = schedule_call(
        &held.router,
        &held.actor,
        "POST",
        &path,
        request.clone(),
        version,
    )
    .await;
    assert_eq!(status, 200, "{draft}");
    assert_eq!(draft["status"], "draft");
    assert_eq!(
        schedule_call(
            &held.router,
            &held.actor,
            "POST",
            &path,
            request.clone(),
            version
        )
        .await,
        (StatusCode::OK, draft.clone())
    );
    let mut duplicate = request;
    duplicate["request_id"] = json!(Uuid::new_v4());
    assert_eq!(
        schedule_call(&held.router, &held.actor, "POST", &path, duplicate, version)
            .await
            .0,
        409
    );
    let child_id = draft["claim_id"].as_str().unwrap().parse::<Uuid>().unwrap();
    let child_path = format!("/api/v1/billing/claims/{child_id}");
    let (status, detail) = schedule_call(
        &held.router,
        &held.actor,
        "GET",
        &child_path,
        Value::Null,
        None,
    )
    .await;
    assert_eq!(status, 200, "{detail}");
    let child = &detail["claim"];
    let child_control = child["control_number"].as_str().unwrap();
    assert_ne!(child_control, original_control);
    assert_ne!(child_control, mrn);
    assert_eq!(child["parent_id"], held.claim["id"]);
    assert_eq!(child["frequency"], "original");
    assert_eq!(child["content"]["billing_npi"], "1245319599");
    assert_eq!(child["content"]["rendering_npi"], "1234567893");
    assert_eq!(child["content"]["external_control_number"], mrn);
    assert_eq!(
        child["snapshot"]["claim_routing"]["home_payer_code"],
        "00200"
    );
    assert_eq!(child["snapshot"]["claim_routing"]["payer_code"], "22099");
    assert_eq!(
        child["snapshot"]["account"]["content"]["service_date"],
        corrected_day
    );
    assert_eq!(
        child["snapshot"]["claimmd_deletion_recovery"]["posted_service_date"],
        "2026-10-01"
    );
    assert_eq!(
        child["snapshot"]["account"]["content"]["lines"][0]["modifiers"],
        "50,XS"
    );
    let file_count: i64 =
        sqlx::query_scalar("SELECT count(*) FROM edi_submissions WHERE tenant_id=$1")
            .bind(held.actor.tenant_id)
            .fetch_one(&held.db)
            .await
            .unwrap();
    assert_eq!(
        file_count, 1,
        "only the stopped original has a generated file"
    );
    assert!(
        !suncharts_engine::delivery::process_one(&held.db, &held.config)
            .await
            .unwrap()
    );

    // Exercise the actual native encoder and receipt matcher only after staff review.
    let (status, ready) = schedule_call(
        &held.router,
        &held.actor,
        "POST",
        &format!("{child_path}/actions"),
        json!({"action":"ready","reason":"Reviewed synthetic successor for transmission"}),
        draft["claim_version"].as_i64(),
    )
    .await;
    assert_eq!(status, 200, "{ready}");
    let partner = held.config.routes[0].partner_id;
    let (status, out) = schedule_call(&held.router,&held.actor,"POST",&format!("{child_path}/837p"),
        json!({"request_id":Uuid::new_v4(),"partner_id":partner,"partner_version":1,"details":edi_details(),"reason":"Reviewed new original claim artifact"}),ready["version"].as_i64()).await;
    assert_eq!(status, 200, "{out}");
    let x12 = out["payload"].as_str().unwrap();
    assert!(
        x12.contains(&format!("CLM*{mrn}*125.50***11:B:1~"))
            || x12.contains(&format!("CLM*{mrn}*125.50***11:B:1*"))
    );
    assert!(x12.contains(&format!("REF*D9*{child_control}~")));
    assert!(x12.contains("SV1*HC:64405:50:XS*"));
    assert!(x12.contains("DTP*472*D8*20261002~"));
    let uploads = Arc::new(std::sync::Mutex::new(Vec::<Value>::new()));
    let captured = uploads.clone();
    let mock = Router::new().route("/services/upload/",axum::routing::post(move |body: axum::body::Bytes| {
        let captured = captured.clone();
        async move {
            let text = std::str::from_utf8(&body).unwrap();
            let envelope: Value = serde_json::from_str(text.lines().find(|line|line.starts_with('{')).unwrap()).unwrap();
            let claim = envelope["claim"][0].clone();
            let receipt = json!({"claim":[{"pcn":claim["pcn"],"remote_claimid":claim["remote_claimid"],
                "bill_npi":claim["bill_npi"],"claimmd_id":"902000002"}]});
            captured.lock().unwrap().push(claim);
            axum::Json(receipt)
        }
    }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut route = held.config.routes[0].clone();
    route.endpoint = format!("http://{}/services/upload/", listener.local_addr().unwrap());
    route.key = "synthetic-successor-send".into();
    let config = suncharts_engine::delivery::Config {
        routes: vec![route],
    };
    let server = tokio::spawn(async move { axum::serve(listener, mock).await.unwrap() });
    assert!(uploads.lock().unwrap().is_empty());
    let (status, job) = schedule_call(&held.router,&held.actor,"POST",
        &format!("/api/v1/billing/submissions/{}/delivery",out["id"].as_str().unwrap()),
        json!({"request_id":Uuid::new_v4(),"route_key":config.routes[0].key,"reason":"Approved synthetic original send"}),Some(1)).await;
    assert_eq!(status, 200, "{job}");
    assert!(suncharts_engine::delivery::process_one(&held.db, &config)
        .await
        .unwrap());
    assert!(!suncharts_engine::delivery::process_one(&held.db, &config)
        .await
        .unwrap());
    {
        let sent = uploads.lock().unwrap();
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0]["pcn"], mrn);
        assert_eq!(sent[0]["remote_claimid"], child_control);
        assert_eq!(sent[0]["payerid"], "22099");
        assert_eq!(sent[0]["bill_npi"], "1245319599");
        assert_eq!(sent[0]["prov_npi"], "1234567893");
        assert_eq!(sent[0]["charge"][0]["from_date"], corrected_day);
        assert_eq!(sent[0]["charge"][0]["mod1"], "50");
        assert_eq!(sent[0]["charge"][0]["mod2"], "XS");
    }
    let (status, receipt) = schedule_call(
        &held.router,
        &held.actor,
        "GET",
        &format!(
            "/api/v1/billing/delivery/jobs/{}",
            job["id"].as_str().unwrap()
        ),
        Value::Null,
        None,
    )
    .await;
    assert_eq!(status, 200, "{receipt}");
    assert_eq!(receipt["job"]["status"], "delivered");
    assert_eq!(
        receipt["job"]["receipt_reference"],
        "claimmd-claim:902000002"
    );
    let (status, prior) = schedule_call(
        &held.router,
        &held.actor,
        "GET",
        &format!("/api/v1/billing/claims/{original_id}"),
        Value::Null,
        None,
    )
    .await;
    assert_eq!(status, 200, "{prior}");
    assert_eq!(prior["claim"]["status"], "void");
    assert_eq!(prior["claim"]["snapshot"], held.claim["snapshot"]);
    assert_eq!(prior["claim"]["content"], held.claim["content"]);
    let after: Value =
        sqlx::query_scalar("SELECT content FROM billing_accounts WHERE tenant_id=$1 AND id=$2")
            .bind(held.actor.tenant_id)
            .bind(account_id)
            .fetch_one(&held.db)
            .await
            .unwrap();
    assert_eq!(after, account_content);
    assert_eq!(
        claimmd_ledger(&held.db, &held.actor, &held.claim).await,
        ledger
    );
    server.abort();
    held.server.abort();
}

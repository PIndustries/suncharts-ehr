// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
let ediDeliveryRoutes=[],ediDeliveryJobs=[],caDocuments=[],deliveryCurrent,caCurrent;
async function showDeliveryPanels(){const [r,j,c]=await Promise.all([api(`${ediBase}/delivery/routes`),api(`${ediBase}/delivery/jobs`),api(`${ediBase}/277ca`)]);ediDeliveryRoutes=r.items;ediDeliveryJobs=j.items;caDocuments=c.items;
 $('edi-automation').insertAdjacentHTML('beforeend',`<section class="billing-section"><div class="section-head"><h3>Automatic sending</h3><span class="pill">${r.items.length} connection${r.items.length===1?'':'s'}</span></div><p class="muted">${r.items.length?'A claim is sent again automatically only when the clearinghouse confirms it did not arrive.':'No clearinghouse is connected for automatic sending. The practice owner can connect Clearinghouse in Clearinghouse API settings.'}</p><div class="billing-table-wrap"><table class="billing-table"><thead><tr><th>Claim file / connection</th><th>Status</th><th>Attempts</th><th>Last result / confirmation</th><th></th></tr></thead><tbody>${j.items.map(v=>`<tr><td>${esc(v.submission_id.slice(0,8))}<small>${esc(v.route_key)}</small></td><td><span class="pill">${esc(v.status)}</span></td><td>${v.attempts}</td><td>${esc(v.last_result||'Waiting to send')}<small>${esc(v.receipt_reference||'Not confirmed yet')}</small></td><td><button type="button" data-delivery-open="${v.id}">Open</button></td></tr>`).join('')||'<tr><td colspan="5">Nothing has been sent automatically yet.</td></tr>'}</tbody></table></div></section><section class="billing-section"><div class="section-head"><h3>Claim acknowledgments (277CA)</h3>${billingWrite()?'<button type="button" data-ca-import>+ Add 277CA file</button>':''}</div><p class="muted">A 277CA says whether the clearinghouse or the payer accepted each claim for processing.</p><div class="billing-table-wrap"><table class="billing-table"><thead><tr><th>Received</th><th>Sent by</th><th>Claims</th><th>Problems</th><th></th></tr></thead><tbody>${c.items.map(v=>`<tr><td>${esc(date(v.created_at))}<small>${v.id.slice(0,8)}${v.source_history_id?' · Imported':''}</small></td><td>${esc(v.origin)}</td><td>${v.claim_count}</td><td>${v.issue_count}</td><td><button type="button" data-ca-open="${v.id}">Open</button></td></tr>`).join('')||'<tr><td colspan="5">No 277CA files yet.</td></tr>'}</tbody></table></div></section>`);
 await showRetrievalPanels();
}
async function showDeliverySubmission(d){
 if(d.active_delivery_job_id){
  $('edi-detail').insertAdjacentHTML('beforeend',`<section id="delivery-pane" class="billing-section"><p>This claim already has a delivery to review. Check its status before sending another file.</p><button type="button" data-delivery-open="${esc(d.active_delivery_job_id)}">View existing delivery</button></section>`);
  return;
 }
 if(d.payer_evidence_changed||d.submission.status==='prepared'&&!d.submission.payload)return;
 const s=d.submission,j=ediDeliveryJobs.find(j=>j.submission_id===s.id&&j.status!=='cancelled');const routes=ediDeliveryRoutes.filter(r=>r.partner_id===s.partner_id&&r.usage===s.partner_snapshot.content.usage);
 $('edi-detail').insertAdjacentHTML('beforeend',`<section id="delivery-pane" class="billing-section"><div class="section-head"><h3>Send through the clearinghouse</h3>${j?`<button type="button" data-delivery-open="${j.id}">View delivery (${esc(j.status)})</button>`:''}</div>${billingWrite()&&s.status==='prepared'&&!j?`<form id="delivery-queue" data-request="${crypto.randomUUID()}"><label>Clearinghouse connection<select name="route_key" required><option value="">Choose a connection</option>${routes.map(r=>`<option value="${esc(r.key)}">${esc(r.key)} · ${esc(providerNames[r.adapter]||r.adapter)} · ${r.usage==='T'?'Test':'Live'}${r.loopback_test?' · Local test only':''}${r.credential_configured?'':' · Login details missing'}</option>`).join('')}</select></label>${routes.length?'':'<p class="mapping-notice">No clearinghouse connection is set up for this file, so it cannot be sent from here.</p>'}${ediField('reason','Reason (saved in the history)','',1000)}<label class="review-ack"><input type="checkbox" required> I checked where this is going, the mode (test or live) and the claim file.</label><button type="submit" class="primary" ${routes.length?'':'disabled'}>Send claim file</button></form>`:j?`<p>Delivery: <b>${esc(j.status)}</b> · Attempts ${j.attempts} · ${esc(j.last_result||'Waiting to send')}</p>`:'<p class="muted">This file was already sent or cancelled. To send again, correct the claim and prepare a new file.</p>'}</section>`);
}
async function deliveryJobAutoRefreshLoad(){
 const id=deliveryCurrent?.job?.id;if(!id)return autoRefreshStop();
 const d=await api(`${ediBase}/delivery/jobs/${id}`);
 if(deliveryCurrent?.job?.id!==id)return autoRefreshStop();
 await showDeliveryJob(id);
 return deliveryJobStopped(d.job)?autoRefreshStop():undefined;
}
function deliveryJobStopped(j){return ['delivered','cancelled'].includes(j?.status);}
function claimMdReceiptRecoveryAvailable(attempt){
 return !!(attempt?.job_id&&attempt.submission_id&&attempt.delivery_status==='unknown'&&billingWrite()&&
  (typeof workspaceResourceAllowed!=='function'||workspaceResourceAllowed('claims','edit')));
}
async function mountClaimMdReceiptReview(host,attempt,{current,after,back,detail}={}){
 const identity=me;
 const active=()=>me===identity&&host.isConnected&&(!current||current());
 if(!active()||!claimMdReceiptRecoveryAvailable(attempt))return false;
 const path=`${ediBase}/delivery/jobs/${encodeURIComponent(attempt.job_id)}`;
 const {job,adapter}=detail||await api(path);
 if(!active())return false;
 if(job?.id!==attempt.job_id||job.submission_id!==attempt.submission_id)
  throw new Error('The delivery does not match this claim. Refresh the claim to check its current status.');
 if(job.status!=='unknown'){await after?.();return false;}
 if(adapter!=='claim_md')return false;
 host.innerHTML=`<form data-claimmd-receipt-review>
  <h4>Check this Claim.MD delivery</h4>
  <p>Enter the file ID or claim ID from the original delivery in Claim.MD.</p>
  <div class="form-grid">
   <label>Reference type<select name="claimmd_receipt_kind"><option value="file">Claim.MD file ID</option><option value="claim">Claim.MD claim ID</option></select></label>
   <label>Reference number<input name="reference" required inputmode="numeric" maxlength="40" autocomplete="off" spellcheck="false"></label>
  </div>
  <p role="status" data-receipt-result></p>
  <label class="review-ack" data-receipt-manual hidden><input type="checkbox" name="verified"><span>I matched this receipt to this claim in Claim.MD.</span></label>
  <div class="actions"><button type="submit" class="primary">Check receipt</button>${back?'<button type="button" data-receipt-back>Back to claim</button>':''}</div>
 </form>`;
 const form=host.querySelector('[data-claimmd-receipt-review]');
 const result=form.querySelector('[data-receipt-result]');
 const manual=form.querySelector('[data-receipt-manual]');
 const submit=form.querySelector('button[type="submit"]');
 const reference=form.elements.reference;
 const kind=form.elements.claimmd_receipt_kind;
 const verified=form.elements.verified;
 let checked=null,busy=false,recorded=false;
 const values=()=>({claimmd_receipt_kind:kind.value,reference:reference.value.trim()});
 const reset=()=>{
  checked=null;manual.hidden=true;verified.checked=false;result.textContent='';
  submit.textContent='Check receipt';submit.disabled=busy;
 };
 const canRecord=()=>checked?.outcome==='matched'||checked?.outcome==='not_found'&&verified.checked;
 reference.addEventListener('input',reset);
 kind.addEventListener('change',reset);
 verified.addEventListener('change',()=>{submit.disabled=busy||!canRecord();});
 form.querySelector('[data-receipt-back]')?.addEventListener('click',()=>{if(!busy&&active())back();});
 form.addEventListener('submit',event=>{
  event.preventDefault();
  if(busy||!active())return;
  const request=values();
  if(!request.reference){reference.focus();return;}
  if(!/^[0-9]{1,40}$/.test(request.reference)||!/[1-9]/.test(request.reference)||
     request.claimmd_receipt_kind==='claim'&&request.reference.length>20){
   result.textContent='Enter the numeric ID shown in Claim.MD.';reference.focus();return;
  }
  const same=checked&&checked.reference===request.reference&&checked.claimmd_receipt_kind===request.claimmd_receipt_kind;
  if(recorded||same&&!canRecord())return;
  busy=true;submit.disabled=true;kind.disabled=true;reference.disabled=true;verified.disabled=true;
  result.textContent=same?'Recording receipt…':'Checking this delivery…';
  run(async()=>{
   try{
    if(same){
     const attestation=checked.outcome==='not_found'?{staff_verified_receipt:true}:{};
     let saved;
     try{
      saved=await api(`${path}/actions`,'POST',{...request,...attestation,action:'confirmed_received',reason:'Reviewed the original Claim.MD receipt'},job.version);
     }catch(error){
      if(!active())return;
      const observed=await api(path).catch(()=>null);
      if(observed?.job?.id!==job.id||observed.job.submission_id!==job.submission_id||observed.job.status!=='delivered')throw error;
      saved=observed.job;
     }
     if(!active())return;
     if(saved?.id!==job.id||saved.submission_id!==job.submission_id||saved.status!=='delivered')throw new Error('Reload this claim to check the recorded delivery.');
     recorded=true;
     result.textContent='Receipt recorded for this delivery.';
     await after?.();
     return;
    }
    const {outcome}=await api(`${path}/claimmd-receipt/check`,'POST',request);
    if(!active())return;
    if(outcome==='matched'||outcome==='not_found'){
     checked={...request,outcome};manual.hidden=outcome==='matched';
     result.textContent=outcome==='matched'?'Matched this receipt to the original delivery.':'No matching response is saved yet. Record the receipt only if you verified this claim in Claim.MD.';
     submit.textContent='Record receipt';
    }else{
     result.textContent='This reference could not be matched safely. Check the ID and claim in Claim.MD.';
    }
   }catch(error){if(active())result.textContent=recorded?'Receipt recorded. Reopen the claim for its latest status.':error.message||'The receipt could not be checked. Try again.';}
   finally{
    busy=false;
    if(active()&&form.isConnected){
     kind.disabled=recorded;reference.disabled=recorded;verified.disabled=recorded;
     submit.disabled=recorded||!!checked&&!canRecord();
    }
   }
  });
 });
 reference.focus({preventScroll:true});
 return true;
}
async function showDeliveryJob(id){
 const identity=me,generation=ediWorkspaceGeneration,host=$('edi-detail');
 const current=()=>identity===me&&generation===ediWorkspaceGeneration&&$('edi-detail')===host;
 const d=await api(`${ediBase}/delivery/jobs/${encodeURIComponent(id)}`);
 if(!current())return;
 deliveryCurrent=d;
 const j=d.job,unknown=j.status==='unknown';
 const claimMdUnknown=unknown&&d.adapter==='claim_md';
 const attempt={job_id:j.id,submission_id:j.submission_id,delivery_status:j.status};
 const canReconcile=claimMdUnknown&&claimMdReceiptRecoveryAvailable(attempt);
 const choices=unknown?['confirmed_received','confirmed_not_received']:j.status==='blocked'?['cancel','confirmed_not_received']:['cancel'];
 const ordinaryAction=billingWrite()&&!claimMdUnknown&&['queued','retry','unknown','blocked'].includes(j.status);
 ediPane(`<section id="delivery-pane" class="billing-account-detail"><div class="section-head"><div><h2>Delivery status</h2><p>${esc(j.route_key)} · Job ${esc(j.id.slice(0,8))} · v${esc(j.version)}</p></div><div><span class="pill">${esc(j.status)}</span></div></div>
  <div class="billing-totals"><span>Attempts <b>${esc(j.attempts)}</b></span><span>Last result <b>${esc(j.last_result||'Waiting to send')}</b></span><span>Confirmation <b>${esc(j.receipt_reference||'Not confirmed')}</b></span></div>
  ${unknown?'<div class="mapping-notice"><b>Delivery unconfirmed</b><p>Check this attempt with the clearinghouse before sending again.</p></div>':''}
  ${canReconcile?'<div data-delivery-recovery-host></div>':''}
  <button type="button" data-delivery-submission="${esc(j.submission_id)}">Open claim file</button>
  ${ordinaryAction?`<form id="delivery-action">${selectField('action','What happened',choices,unknown?'confirmed_received':'cancel')}${ediField('reference','Clearinghouse reference (optional)','',200,false)}${ediField('reason','Reason (saved in the history)','',1000)}<label class="review-ack"><input type="checkbox" required> I confirmed with the clearinghouse whether this file was received.</label><button type="submit" class="primary">Save</button></form>`:''}
  ${canReconcile?`<details class="amendment" data-inline><summary>Claim.MD confirms it did not receive the file</summary><form id="delivery-action"><input type="hidden" name="action" value="confirmed_not_received">${ediField('reference','Claim.MD confirmation reference')}${ediField('reason','Reason (saved in the history)','',1000)}<label class="review-ack"><input type="checkbox" required> Claim.MD confirmed that this specific attempt did not arrive.</label><button type="submit">Retry original delivery</button></form></details>`:''}
  <h3>Delivery history</h3>${claimHistory({items:d.events})}</section>`);
 const section=$('delivery-pane'),recovery=section?.querySelector('[data-delivery-recovery-host]');
 if(recovery)await mountClaimMdReceiptReview(recovery,attempt,{
  detail:d,current:()=>current()&&$('delivery-pane')===section,after:()=>showDeliveryJob(j.id)
 });
 if(typeof registerAutoRefresh==='function'){
  unregisterAutoRefresh('delivery-job');
  if(!claimMdUnknown&&!deliveryJobStopped(j)&&section)registerAutoRefresh('delivery-job',{host:section,load:deliveryJobAutoRefreshLoad,everyMs:30000});
 }
}
function showCaImport(source=null){caCurrent={source};ediPane(`<section id="ca277-pane"><form id="ca-import" data-request="${crypto.randomUUID()}"><h2>${source?.remote_report_id?'Review 277CA from the clearinghouse':source?'Review imported 277CA':'Add a 277CA claim acknowledgment'}</h2>${sourceNotice(source?{...source,policy:'Check whether this came from the clearinghouse or the payer before matching it to claims.'}:null)}${selectField('origin','Sent by',['clearinghouse','payer'],source?.source_data.declared_origin||'clearinghouse')}<label>Choose file<input type="file" id="ca-file" accept=".277,.txt,.x12"></label><label>277CA file text<textarea name="original_text" rows="12" maxlength="48000" required>${esc(source?.source_data.original_text||'')}</textarea></label><p class="muted">Up to 48 KB and 100 claims per file. Adding a file changes no claim until you match it.</p>${ediField('reason','Reason (saved in the history)','',1000)}<button class="primary" type="submit">Add for review</button></form></section>`);}
const caStatuses=rows=>rows.map(s=>`<tr><td><b>${esc(s.category)}</b> · ${esc(s.code)}<small>${esc(s.entity||'No entity given')}</small></td><td>${esc(s.date||'No date')}<small>${esc(s.action)}</small></td><td>${s.amount_cents==null?'-':money(s.amount_cents)}</td><td>${esc(s.message||'No message')}</td></tr>`).join('');
async function showCaDocument(id){const d=await api(`${ediBase}/277ca/${id}`);caCurrent=d;const doc=d.document,p=doc.parsed;const w=await api(`${ediBase}/submissions`);ediPane(`<section id="ca277-pane"><div class="section-head"><div><h2>Claim acknowledgment (277CA)</h2><p>Sent by: <b>${esc(doc.origin)}</b> · ${p.transactions} transaction(s) · ${p.claims.length} claim row(s)</p><small>Document ${id.slice(0,8)} · ${esc(date(doc.created_at))}</small></div><span class="pill">${doc.source_history_id?'Imported':'Uploaded file'}</span></div>${p.issues.length?claimIssues(p.issues):''}${p.claims.map((r,i)=>{const review=d.reviews.find(v=>v.row_index===i);return `<fieldset class="ca-row" data-row="${i}"><legend>Claim ${i+1} · ${esc(r.control)}</legend><div class="section-head"><div><b>${esc(r.patient_name||'No patient name')}</b><p>Billing NPI ${esc(r.provider_npi)} · Member ${esc(r.member_id||'Not supplied')}</p><small>Sender ID ${esc(r.payer_id)} · Receiver ${esc(r.receiver_id)} · Payer claim ${esc(r.payer_control||'Not supplied')} · Clearinghouse claim ${esc(r.intermediary_control||'Not supplied')}</small></div><span class="pill">${esc(r.outcome)}</span></div>${r.issues.length?claimIssues(r.issues):''}<h4>Claim status</h4><table class="billing-table"><thead><tr><th>Category / status / entity</th><th>Date / action</th><th>Amount</th><th>Message</th></tr></thead><tbody>${caStatuses(r.statuses)}</tbody></table>${r.ancestor_statuses.length?`<details class="amendment"><summary>Sender, receiver and provider status</summary><table class="billing-table"><tbody>${caStatuses(r.ancestor_statuses)}</tbody></table></details>`:''}${r.services.map((s,j)=>`<details class="amendment"><summary>Service ${j+1}: ${esc(s.code)} · Line ${esc(s.line_control||'Not supplied')} · ${s.amount_cents==null?'No amount':money(s.amount_cents)}</summary><table class="billing-table"><tbody>${caStatuses(s.statuses)}</tbody></table><pre class="billing-source">${esc(JSON.stringify(s.dates,null,2))}</pre></details>`).join('')}<details><summary>Reference numbers and dates</summary><pre class="billing-source">${esc(JSON.stringify({references:r.references,dates:r.dates},null,2))}</pre></details>${review?`<div class="mapping-notice"><b>Applied ${esc(review.decision)}</b><p>${esc(review.reason)} · ${esc(date(review.created_at))}</p><small>Claim file ${esc(review.submission_id)} · Claim v${review.claim_version}</small></div>`:billingWrite()?`<form class="ca-review" data-row="${i}"><label>Sent claim file this row is for<select name="submission_id"><option value="">Choose the matching claim file</option>${w.items.filter(s=>s.status==='delivered'&&s.claim_control===r.control).map(s=>`<option value="${s.id}">${esc(s.patient_name)} · ${esc(s.interchange_control)} · ${esc(s.partner_name)}</option>`).join('')}</select></label>${ediField('lookup','Or paste the claim file ID','',100,false)}<button type="button" data-ca-inspect="${i}">Check claim</button><div class="ca-match">No claim matched yet.</div>${ediField('reason','Reason (saved in the history)','',1000)}<label class="review-ack"><input type="checkbox" required> I checked the sender, claim number, payer, member, billing NPI, dates and service lines.</label><button type="submit" class="primary" ${p.issues.length||r.issues.length?'disabled':''}>Apply to claim</button></form>`:''}</fieldset>`;}).join('')}<details class="amendment"><summary>Original 277CA file · ID ${esc(doc.original_hash.slice(0,16))}</summary><pre class="billing-source">${esc(doc.original_text.replaceAll('~','~\n'))}</pre></details></section>`);}
async function inspectCaRow(index){const row=$('ca277-pane').querySelector(`[data-row="${index}"].ca-row`),f=row.querySelector('form'),id=f.elements.lookup.value.trim()||f.elements.submission_id.value;if(!id)throw new Error('Choose a claim file first.');const d=await api(`${ediBase}/submissions/${encodeURIComponent(id)}`),c=d.claim,s=d.submission;f.reviewed={submission_id:s.id,submission_version:s.version,claim_version:c.version};f.querySelector('.ca-match').innerHTML=`<b>${esc(c.snapshot.patient.given_name)} ${esc(c.snapshot.patient.family_name)}</b><p class="claim-control">${esc(c.control_number)} · Claim ${esc(c.status)} v${c.version} · Claim file ${esc(s.status)} v${s.version}</p><p>Charges ${money(c.snapshot.account.total_cents)} · Payer ${esc(c.snapshot.account.coverage_snapshot.payer.content.name)} · Member ${esc(c.snapshot.account.coverage_snapshot.coverage.content.member_id)} · Billing NPI ${esc(c.content.billing_npi)}</p>`;}
document.addEventListener('change',e=>{if(e.target.id==='ca-file')run(async()=>{const f=e.target.files[0];if(!f)return;if(f.size>48000)throw new Error('File is larger than 48 KB.');$('ca-import').elements.original_text.value=await f.text();});const f=e.target.closest('.ca-review');if(f&&['submission_id','lookup'].includes(e.target.name)){f.reviewed=null;f.querySelector('.ca-match').textContent='Use Check claim again.';}});
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b||b.closest('#provider-operations')||b.closest('#provider-detail')||b.type==='submit'||(!b.closest('#edi-automation')&&!b.closest('#delivery-pane')&&!b.closest('#ca277-pane')))return;run(async()=>{if(b.dataset.deliveryOpen){await showDeliveryJob(b.dataset.deliveryOpen);return;}if(b.dataset.deliverySubmission){await ediRefreshDetail(b.dataset.deliverySubmission);return;}if(b.hasAttribute('data-ca-import')){showCaImport();return;}if(b.dataset.caOpen){await showCaDocument(b.dataset.caOpen);return;}if(b.dataset.caInspect!==undefined)await inspectCaRow(Number(b.dataset.caInspect));});});
document.addEventListener('submit',e=>{const f=e.target;if(!['delivery-queue','delivery-action','ca-import'].includes(f.id)&&!f.classList.contains('ca-review'))return;e.preventDefault();run(async()=>{const d=Object.fromEntries(new FormData(f));if(f.id==='delivery-queue'){const j=await api(`${ediBase}/submissions/${ediCurrent.submission.id}/delivery`,'POST',{...d,request_id:f.dataset.request},ediCurrent.submission.version);await showEdiWorkspace();await showDeliveryJob(j.id);}if(f.id==='delivery-action'){await api(`${ediBase}/delivery/jobs/${deliveryCurrent.job.id}/actions`,'POST',d,deliveryCurrent.job.version);await showEdiWorkspace();await showDeliveryJob(deliveryCurrent.job.id);}if(f.id==='ca-import'){const doc=await api(`${ediBase}/277ca`,'POST',{...d,request_id:f.dataset.request,source_history_id:caCurrent.source?.source_history_id||null,remote_report_id:caCurrent.source?.remote_report_id||null});await showEdiWorkspace();await showCaDocument(doc.id);}if(f.classList.contains('ca-review')){if(!f.reviewed)throw new Error('Use Check claim before applying this row.');await api(`${ediBase}/277ca/${caCurrent.document.id}/rows/${f.dataset.row}/apply`,'POST',{...f.reviewed,reason:d.reason},1);await showEdiWorkspace();await showCaDocument(caCurrent.document.id);}notice('Saved.');});});

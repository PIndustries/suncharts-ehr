// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const claimMdExtendedBase='/api/v1/billing/claimmd';
let claimMdConnections=[];
let claimMdRecentClaims=[];

function claimMdConnectionField(){
 if(claimMdConnections.length<=1)return '';
 return `<label>Clearinghouse connection<select name="setting_id" required><option value="">Choose connection</option>${claimMdConnections.map(c=>`<option value="${esc(c.id)}">${esc(c.label)} · ${c.usage==='P'?'Production':'Test'}</option>`).join('')}</select></label>`;
}
function claimMdOperationRows(items){
 return items.map(item=>`<tr><td>${esc(human(item.kind))}</td><td><span class="pill">${esc(human(item.status))}</span></td><td>${esc(date(item.created_at))}</td><td><a class="button" href="${esc(item.external_url)}" target="_blank" rel="noopener noreferrer">Continue at the clearinghouse ↗</a></td></tr>`).join('')||'<tr><td colspan="4">No enrollment or appeal sessions have been started.</td></tr>';
}
function claimMdDocumentRows(items){
 return items.map(item=>`<tr><td>${esc(item.eraid)}</td><td>${esc(human(item.kind))}${item.pcn?`<small>Acct # ${esc(item.pcn)}</small>`:''}</td><td>${esc(date(item.fetched_at))}</td><td><a class="button" href="${claimMdExtendedBase}/era-documents/${esc(item.id)}" target="_blank" rel="noopener noreferrer">Open evidence</a></td></tr>`).join('')||'<tr><td colspan="4">No clearinghouse ERA PDF or structured evidence retrieved.</td></tr>';
}
// Provider event, as labelled rows. The signed payload stays available under
// "Show technical details" for support, not as the first thing staff read.
function claimMdEvidenceCell(content){
 const rows=typeof timelineProviderRows==='function'?timelineProviderRows(content):[];
 const table=typeof timelineFieldTable==='function'?timelineFieldTable(rows):'<p class="muted">Nothing readable was recorded for this item.</p>';
 const technical=typeof timelineTechnical==='function'?timelineTechnical([JSON.stringify(content||{},null,2)]):'';
 return `<details class="amendment"><summary>Details</summary>${table}${technical}</details>`;
}
function claimMdEventRows(items){
 return items.map(item=>`<tr><td>${esc(date(item.received_at))}</td><td>${esc(item.event_id)}</td><td>${esc(claimMdEventLabel((item.payload||{}).type||(item.payload||{}).event_type||(item.payload||{}).status||'Clearinghouse event'))}<small>Clearinghouse account ending ${esc(claimMdAccountTail(item.account_number))}</small></td><td>${claimMdEvidenceCell(item.payload)}</td></tr>`).join('')||'<tr><td colspan="4">No signed enrollment or appeal events received.</td></tr>';
}
// Event type names come from Claim.MD; spell out the ones we know, keep the rest as given.
const claimMdEventLabels={enrollment_submitted:'Enrollment started',enrollment_completed:'Enrollment completed',enrollment_approved:'Enrollment approved',enrollment_denied:'Enrollment denied',appeal_submitted:'Appeal started',appeal_completed:'Appeal completed',appeal_approved:'Appeal approved',appeal_denied:'Appeal denied'};
function claimMdEventLabel(value){return claimMdEventLabels[String(value)]||String(value);}
function claimMdAccountTail(account){const text=String(account??'').replace(/\s+/g,'');return text?text.slice(-4):'not given'}
async function showClaimMdExtended(){
 const host=$('edi-automation');if(!host||me.role!=='owner')return;
 const [data,settings,submissions]=await Promise.all([api(`${claimMdExtendedBase}/operations`),api('/api/v1/billing/provider-settings'),api('/api/v1/billing/submissions')]);
 claimMdConnections=(settings.items||[]).filter(item=>item.enabled&&item.verified);
 claimMdRecentClaims=submissions.items||[];
 host.insertAdjacentHTML('beforeend',`<section id="claimmd-native-operations" class="billing-section"><div class="section-head"><div><h3>Clearinghouse native services</h3><p class="muted">ERA evidence · Provider enrollment · Claim appeals · Signed event updates</p></div></div>
  <p class="muted">These actions use the clinic's saved AccountKey. The key is never shown in this workspace. Enrollment and appeal links continue on the clearinghouse; returning webhook events remain immutable review evidence until staff reconcile them.</p>${claimMdConnections.map(item=>`<details class="amendment"><summary>Signed event callback · ${esc(item.label)}</summary><p class="muted">Enter this connection-specific HTTPS endpoint in the clearinghouse. Signatures are verified against this connection before event JSON is parsed.</p><code>${esc(`${location.origin}${claimMdExtendedBase}/webhook/${item.id}`)}</code></details>`).join('')}
  <div class="provider-grid"><article class="provider-card"><h4>ERA documents</h4><p class="muted">Retrieve the clearinghouse human-readable PDF or structured remittance for a known ERA ID.</p><button type="button" data-claimmd-era>Retrieve ERA evidence</button></article><article class="provider-card"><h4>Provider enrollment</h4><p class="muted">Start a payer-service enrollment and continue using the secure clearinghouse form.</p><button type="button" data-claimmd-enroll>Start enrollment</button></article><article class="provider-card"><h4>Claim appeal</h4><p class="muted">Start an appeal for an exact clearinghouse or SunCharts remote claim identity.</p><button type="button" data-claimmd-appeal>Start appeal</button></article></div>
  <div id="claimmd-operation-editor"></div>
  <h4>Enrollment and appeal sessions</h4><div class="billing-table-wrap"><table class="billing-table"><thead><tr><th>Type</th><th>Status</th><th>Started</th><th></th></tr></thead><tbody>${claimMdOperationRows(data.operations||[])}</tbody></table></div>
  <h4>ERA evidence</h4><div class="billing-table-wrap"><table class="billing-table"><thead><tr><th>ERA ID</th><th>Format</th><th>Retrieved</th><th></th></tr></thead><tbody>${claimMdDocumentRows(data.era_documents||[])}</tbody></table></div>
  <h4>Signed enrollment and appeal events</h4><div class="billing-table-wrap"><table class="billing-table"><thead><tr><th>Received</th><th>Event ID</th><th>Event</th><th></th></tr></thead><tbody>${claimMdEventRows(data.webhook_events||[])}</tbody></table></div></section>`);
}

function claimMdEditor(html){const host=$('claimmd-operation-editor');if(host){host.innerHTML=html;host.scrollIntoView({block:'nearest'});}}
function showClaimMdEraEditor(){claimMdEditor(`<form id="claimmd-era-form"><h4>Retrieve ERA evidence</h4><div class="form-grid">${claimMdConnectionField()}<label>Clearinghouse ERA ID<input name="eraid" inputmode="numeric" pattern="[0-9]{1,20}" maxlength="20" required></label><label>Evidence format<select name="kind"><option value="pdf">Human-readable PDF</option><option value="structured">Structured claim and adjustment data</option></select></label><label>Patient account / PCN filter (PDF only)<input name="pcn" maxlength="150"></label></div><label>Retrieval reason<input name="reason" maxlength="1000" required></label><button class="primary" type="submit">Retrieve and preserve evidence</button></form>`);}
function showClaimMdEnrollmentEditor(professional=null){
 const host=$('claimmd-operation-editor');
 if(!host)return;
 for(let parent=host.closest('details');parent;parent=parent.parentElement.closest('details'))parent.open=true;
 claimMdEditor(`<form id="claimmd-enrollment-form"><h4>${professional?'Review professional claim enrollment':'Start provider enrollment'}</h4><div class="form-grid">${claimMdConnectionField()}<label>Payer ID<input name="payerid" maxlength="20" value="${esc(professional?.payerid||'')}" required></label><label>Enrollment service<select name="enroll_type"><option value="era">ERA / 835</option><option value="1500"${professional?' selected':''}>Professional claims / 837P</option><option value="ub">Institutional claims / 837I</option><option value="elig">Eligibility</option><option value="attach">Electronic attachments</option></select></label><label>Provider tax ID<input name="prov_taxid" maxlength="20" value="${esc(professional?.prov_taxid||'')}" required></label><label>Provider NPI<input name="prov_npi" maxlength="10" value="${esc(professional?.prov_npi||'')}"></label><label>Provider organization / last name<input name="prov_name_l" maxlength="120" value="${esc(professional?.prov_name_l||'')}"></label><label>Provider first name<input name="prov_name_f" maxlength="80"></label><label>Enrollment contact<input name="contact" maxlength="120"></label><label>Contact title<input name="contact_title" maxlength="120"></label><label>Contact email<input name="contact_email" type="email" maxlength="320"></label><label>Contact phone<input name="contact_phone" maxlength="30"></label></div><label>Enrollment reason<input name="reason" maxlength="1000" value="${professional?'Review submitter approval for professional claims':''}" required></label><button class="primary" type="submit">Start enrollment at the clearinghouse</button></form>`);
}
function claimMdAppealEditorMarkup(visit=false){return `<form id="claimmd-appeal-form">${visit?'':'<h4>Start claim appeal</h4>'}<div class="form-grid">${claimMdConnectionField()}<label>SunCharts claim<select name="native_claim_id"><option value="">Use a clearinghouse claim ID instead</option>${claimMdRecentClaims.map(item=>`<option value="${esc(item.claim_id)}">${esc(item.patient_name)} · ${esc(item.claim_control)}</option>`).join('')}</select></label><label>Clearinghouse claim ID<input name="claimid" maxlength="80"></label><label>Appeal contact name<input name="contact_name" maxlength="120"></label><label>Contact title<input name="contact_title" maxlength="120"></label><label>Contact email<input name="contact_email" type="email" maxlength="320"></label><label>Contact phone<input name="contact_phone" maxlength="30"></label></div>${visit?'':'<p class="muted">Select a native SunCharts claim or enter its clearinghouse claim ID, not both. A selected native claim remains linked to this appeal in the audit trail.</p>'}<label>Appeal reason<input name="reason" maxlength="1000" required></label><button class="primary" type="submit">Start appeal at the clearinghouse</button></form>`;}
function showClaimMdAppealEditor(){claimMdEditor(claimMdAppealEditorMarkup());}

document.addEventListener('click',event=>{const button=event.target.closest('button');if(!button||!button.closest('#claimmd-native-operations'))return;if(button.hasAttribute('data-claimmd-era'))showClaimMdEraEditor();if(button.hasAttribute('data-claimmd-enroll'))showClaimMdEnrollmentEditor();if(button.hasAttribute('data-claimmd-appeal'))showClaimMdAppealEditor();});
document.addEventListener('submit',event=>{const form=event.target;if(!['claimmd-era-form','claimmd-enrollment-form','claimmd-appeal-form'].includes(form.id))return;event.preventDefault();run(async()=>{const context=form.visitAppealContext;if(context&&(me!==context.identity||selected!==context.patient||activeVisit?.id!==context.visit))throw new Error('The encounter changed. Open the appeal again.');const values=Object.fromEntries(new FormData(form));if(context&&(values.native_claim_id!==context.claimId||values.claimid))throw new Error('Use the denied claim selected for this appeal.');for(const key of Object.keys(values))if(values[key]==='')delete values[key];if(form.id==='claimmd-era-form'){const kind=values.kind,eraid=values.eraid;delete values.kind;delete values.eraid;if(kind==='structured')delete values.pcn;await api(`${claimMdExtendedBase}/eras/${encodeURIComponent(eraid)}/${kind}`,'POST',values);notice('Clearinghouse ERA evidence retrieved and preserved.');}
 else if(form.id==='claimmd-enrollment-form'){const result=await api(`${claimMdExtendedBase}/enrollments`,'POST',values);window.open(result.external_url,'_blank','noopener,noreferrer');notice('Enrollment session recorded. Continue at the clearinghouse.');}
 else {const result=await api(`${claimMdExtendedBase}/appeals`,'POST',values);window.open(result.external_url,'_blank','noopener,noreferrer');notice('Appeal session recorded. Continue at the clearinghouse.');}
 if(context){if(me===context.identity&&selected===context.patient&&activeVisit?.id===context.visit){closeVisitDenialSheet(form);await loadEncounterRevenueStatus(encounterChargeAccount(),true);}return;}await showEdiWorkspace();});});

function claimMdClaimRecordMatches(record,claim){
 const identities=[claim.id,claim.control_number,claim.payer_control_number].filter(Boolean).map(String);
 const direct=[record.remote_id,record.claimmd_id,record.patient_control_number].filter(Boolean).map(String);
 if(direct.some(value=>identities.includes(value)))return true;
 const content=JSON.stringify(record.content||{});
 return identities.some(value=>content.includes(`"${value}"`));
}

// Claim.MD notes, website edits and archived state, as labelled rows per record.
function claimMdClaimActivityRows(records){
 const kindLabels=typeof timelineRecordKindLabels==='object'&&timelineRecordKindLabels?timelineRecordKindLabels:{};
 return records.map(record=>`<li><span class="pill">${esc(kindLabels[record.kind]||human(record.kind))}</span><div><b>${esc(record.claimmd_id||record.remote_id||record.patient_control_number||'Clearinghouse update')}</b><small>${esc(date(record.recorded_at))}</small>${claimMdEvidenceCell(record.content)}</div></li>`).join('');
}

// The claim page already knows the Claim.MD claim ID from the status reports and the delivery
// receipt (claimmd-claim:<id>) before any note or change record exists; use it as a fallback.
async function claimMdKnownClaimId(claim){
 try{
  const [detail,history]=await Promise.all([api(`/api/v1/billing/claims/${claim.id}`),api(`/api/v1/billing/claims/${claim.id}/history`)]);
  const items=Array.isArray(history)?history:(history?.items||[]);
  if(typeof claimMdClaimId==='function')return claimMdClaimId([],detail?.tracking||{},items);
  const fromReport=(detail?.tracking?.reports||[]).map(report=>report?.evidence?.claimmd_id).find(Boolean);
  return fromReport?String(fromReport):'';
 }catch{return '';}
}
async function showClaimMdClaimActivity(claim){
 const context=typeof claimContextSnapshot==='function'?claimContextSnapshot():null,identity=me;
 const lifecycle=(typeof claimWorkspaceHost==='function'?claimWorkspaceHost(context):$('claims-detail'))?.querySelector('.claim-lifecycle');if(!lifecycle)return;
 const current=()=>identity===me&&(!context||claimContextCurrent(context))&&(typeof claimWorkspaceHost==='function'?claimWorkspaceHost(context):$('claims-detail'))?.querySelector('.claim-lifecycle')===lifecycle;
 const active=claimMdConnectionState?.active;
 if(!active?.id){
  if(claimMdConnectionState?.connected===false&&['draft','ready'].includes(claim.status))lifecycle.insertAdjacentHTML('afterend','<section class="claimmd-claim-activity mapping-notice"><b>Clearinghouse not connected</b><p>Check Claim connections before sending this claim.</p></section>');
  return;
 }
 let account,extended;
 try{[account,extended]=await Promise.all([api(`/api/v1/billing/claimmd/${active.id}/operations`),api('/api/v1/billing/claimmd/operations')]);}
 catch(error){if(!current())return;lifecycle.insertAdjacentHTML('afterend','<section class="claimmd-claim-activity mapping-notice"><b>Clearinghouse evidence could not be loaded</b><p>The native claim remains available. Refresh this claim to try the provider evidence request again.</p></section>');return;}
 if(!current())return;
 const records=(account.records||[]).filter(record=>['modification','note','archive','uploaded_file'].includes(record.kind)&&claimMdClaimRecordMatches(record,claim));
 const appeals=(extended.operations||[]).filter(operation=>operation.kind==='appeal'&&operation.claim_id===claim.id);
 const eraDocuments=(extended.era_documents||[]).filter(document=>document.pcn&&[claim.control_number,claim.payer_control_number].filter(Boolean).includes(document.pcn));
 const remoteId=records.map(record=>record.claimmd_id).find(Boolean)||await claimMdKnownClaimId(claim),production=active.usage==='P',synthetic=claim.content?.synthetic_test===true||String(claim.control_number||'').startsWith('SCTEST');
 if(!current())return;
 const patient=claim.snapshot?.patient||{};claimMdConnections=[active];claimMdRecentClaims=[{claim_id:claim.id,patient_name:`${patient.given_name||''} ${patient.family_name||''}`.trim()||'Current patient',claim_control:claim.control_number}];
 lifecycle.insertAdjacentHTML('afterend',`<section id="claimmd-native-operations" class="claimmd-claim-activity"><div class="section-head"><div><p class="eyebrow">CLEARINGHOUSE ACTIVITY</p><h3>Provider evidence attached to this claim</h3><p class="muted">Status, notes, modifications, appeals and ERA documents stay with the native claim record.</p></div><div class="claimmd-activity-badges"><span class="status-badge ${production?'':'test-badge'}">${production?'PRODUCTION ACCOUNT':'TEST ACCOUNT'}</span>${synthetic?'<span class="status-badge test-badge">SUNCHARTS TEST CLAIM</span>':''}</div></div>${production?'<div class="notice"><b>Live clearinghouse account</b><p>Any synthetic validation must use synthetic patient data and be labeled <strong>SUNCHARTS TEST CLAIM</strong> before transmission.</p></div>':'<div class="mapping-notice"><b>Test traffic</b><p>Submissions from this connection are visibly identified as Clearinghouse test-account activity.</p></div>'}<div class="claimmd-evidence-grid"><article><b>Native status</b><span>${esc(human(claim.status))}</span><small>${claim.payer_control_number?`Payer control ${esc(claim.payer_control_number)}`:'Awaiting payer control'}</small></article><article><b>Claim updates</b><span>${records.length}</span><small>Notes, modifications and archived state</small></article><article><b>Appeals</b><span>${appeals.length}</span><small>Claim-linked appeal sessions</small></article><article><b>ERA evidence</b><span>${eraDocuments.length}</span><small>Documents matched by patient control</small></article></div>${records.length?`<ol class="claimmd-activity-list">${claimMdClaimActivityRows(records)}</ol>`:'<p class="pathway-empty">No clearinghouse note, modification or archive evidence is attached to this claim yet.</p>'}${appeals.map(operation=>`<div class="timeline-row"><div><b>Claim appeal · ${esc(human(operation.status))}</b><small>${esc(date(operation.created_at))}</small></div><a class="button" href="${esc(operation.external_url)}" target="_blank" rel="noopener noreferrer">Continue appeal ↗</a></div>`).join('')}${eraDocuments.map(document=>`<div class="timeline-row"><div><b>ERA ${esc(document.eraid)} · ${esc(human(document.kind))}</b><small>${esc(date(document.fetched_at))}</small></div><a class="button" href="${claimMdExtendedBase}/era-documents/${esc(document.id)}" target="_blank" rel="noopener noreferrer">Open ERA evidence ↗</a></div>`).join('')}<div id="claimmd-operation-editor"></div><div class="actions">${remoteId?`<button type="button" data-claimmd-claim-sync="modifications" data-claimmd-id="${esc(remoteId)}" data-native-claim="${esc(claim.id)}">Refresh modifications</button><button type="button" data-claimmd-claim-sync="notes" data-claimmd-id="${esc(remoteId)}" data-native-claim="${esc(claim.id)}">Refresh notes</button>`:''}${['rejected','accepted','submitted','adjudicated'].includes(String(claim.status).toLowerCase())?'<button type="button" data-claimmd-appeal>Start claim appeal</button>':''}<button type="button" data-claimmd-operations="${esc(active.id)}">Review transmitted files & account activity</button></div>${remoteId?'':'<p class="muted">The notes and changes refresh buttons appear once The clearinghouse has given this claim an ID. Native status and submission receipts remain in claim history.</p>'}</section>`);
}

document.addEventListener('click',event=>{
 const button=event.target.closest('[data-claimmd-claim-sync]');if(!button)return;
 event.preventDefault();event.stopImmediatePropagation();
 const {claimmdClaimSync:kind,claimmdId,nativeClaim:id}=button.dataset,setting=claimMdConnectionState?.active?.id,identity=me;
 const context=typeof claimContextSnapshot==='function'?claimContextSnapshot():null;
 const current=()=>identity===me&&button.isConnected!==false&&claimMdConnectionState?.active?.id===setting&&(!context||(claimContextCurrent(context)&&context.claim===id&&(!context.detailRequest||context.detailRequest.kind==='claim'&&context.detailRequest.id===id)));
 run(async()=>{
  if(!current())return;
  if(!setting||!['notes','modifications'].includes(kind))throw new Error('Clearinghouse connection or activity type is unavailable.');
  const label=kind==='notes'?'notes':'changes';
  try{await api(`${claimMdExtendedBase}/${setting}/${kind}/sync`,'POST',{claimmd_id:claimmdId});}
  catch(error){if(current())notice(`Clearinghouse ${label} could not be refreshed just now. What is listed here is unchanged. Try again shortly, and if it keeps happening check the claim in the clearinghouse.`,true);return;}
  if(typeof invalidateClaimTimeline==='function')invalidateClaimTimeline(id);
  if(!current())return;
  notice(`Clearinghouse ${label} refreshed for this claim.`);await showClaim(id);
 });
},true);

// The encounter uses the same appeal form and endpoint as the claim page.
async function startVisitClaimAppeal(claimId){
 const patient=selected,identity=me,visit=activeVisit?.id;
 const [detail,settings]=await Promise.all([api(`/api/v1/billing/claims/${encodeURIComponent(claimId)}`),api('/api/v1/billing/provider-settings')]);
 if(selected!==patient||me!==identity||activeVisit?.id!==visit)return;
 if(detail.claim?.patient_id!==patient)throw new Error('This claim does not belong to the open patient.');
 claimMdConnections=(settings.items||[]).filter(item=>item.enabled&&item.verified);
 if(!claimMdConnections.length)throw new Error('Connect claim services in Claim connections before starting an appeal.');
 claimMdRecentClaims=[{claim_id:claimId,patient_name:'Current patient',claim_control:detail.claim.control_number}];
 const content=openVisitDenialSheet('Start claim appeal',claimMdAppealEditorMarkup(true));
 const form=content.querySelector('form');
 form.visitAppealContext={patient,identity,visit,claimId};
 form.elements.native_claim_id.value=claimId;
 form.elements.claimid.closest('label').hidden=true;
 form.elements.native_claim_id.required=true;
}

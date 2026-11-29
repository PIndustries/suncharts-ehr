// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const patientIdentityDrafts=new Map(),patientIdentityStates=new Map(),patientIdentityBaselines=new WeakMap();let patientIdentityGeneration=0;
function patientIdentityHasDrafts(){return patientIdentityDrafts.size>0;}
function clearPatientIdentitySession(){patientIdentityDrafts.clear();patientIdentityStates.clear();patientIdentityGeneration++;}
function identityValues(form){const data=Object.fromEntries(new FormData(form));return {given_name:data.given_name,family_name:data.family_name,birth_date:data.birth_date,reason:data.reason||''};}
function capturePatientIdentityDraft(){const f=$('patient-identity-form');if(!f)return;const values=identityValues(f),baseline=patientIdentityBaselines.get(f);if(baseline===JSON.stringify(values)){patientIdentityDrafts.delete(f.dataset.patient);return;}patientIdentityDrafts.set(f.dataset.patient,{version:Number(f.dataset.version),values});}
function identityFields(patient,age=null){
 const birthday=displayDate(patient.birth_date);
 return [
  ['MRN',patient.mrn],
  ['Legal name',[patient.given_name,patient.family_name].filter(Boolean).join(' ')],
  ['Date of birth',birthday&&age!==null?`${birthday} · ${age} years old`:birthday]
 ];
}
function identitySummary(patient){
 return `<dl>${identityFields(patient).map(([label,value])=>`<dt>${label}</dt><dd>${esc(value)}</dd>`).join('')}</dl>`;
}
function identityHistory(data){return `<details><summary>Change history</summary>${data.history.map(h=>`<section class="amendment"><p>v${h.version} · ${esc(date(h.created_at))}<br>${esc(h.actor_label||h.actor_id||'Earlier registration')} · ${esc(h.reason)}</p>${identitySummary(h.snapshot)}</section>`).join('')||'<p>No changes yet.</p>'}${data.history_truncated?'<p>Older revisions are omitted from this view.</p>':''}</details>`;}
let profileIdentitySheet;
function renderPatientIdentitySummary(host,data,personal=workspace.demographics?.content||{}){
 const patient=data.patient,born=new Date(patient.birth_date+'T00:00:00'),today=new Date();
 const beforeBirthday=today.getMonth()<born.getMonth()||(today.getMonth()===born.getMonth()&&today.getDate()<born.getDate());
 const age=Number.isNaN(born.getTime())?null:today.getFullYear()-born.getFullYear()-Number(beforeBirthday);
 const fields=[
  ...identityFields(patient,age),
  ['Preferred name',personal.preferred_name],
  ['Pronouns',personal.pronouns],
  ['Administrative gender',personal.administrative_gender?displayStatus(personal.administrative_gender):null]
 ];
 const editIdentity=data.can_edit?'<button type="button" data-profile-identity>Edit identity</button>':'';
 const editPersonal=['owner','clinician','front_desk'].includes(me.role)?'<button type="button" data-profile-preferred>Edit personal details</button>':'';
 host.hidden=chartSection!=='profile';
 host.innerHTML=`<div class="section-head"><h2>Demographics</h2>${editIdentity||editPersonal?`<div class="profile-identity-actions">${editIdentity}${editPersonal}</div>`:''}</div>
  <dl class="profile-facts">${fields.map(([label,value])=>`<div><dt>${label}</dt><dd${value?'':' class="muted"'}>${esc(value||'Not recorded')}</dd></div>`).join('')}</dl>
  ${identityHistory(data)}`;
}
function refreshPatientIdentitySummary(patientId,personal){
 const host=$('patient-identity-panel'),data=patientIdentityStates.get(patientId);
 if(host&&data&&patientId===selected&&chartSection==='profile')renderPatientIdentitySummary(host,data,personal);
}
function showPatientIdentity(data,editing=false){
 const host=$('patient-identity-panel');if(!host)return;
 if(!editing){
  if(profileIdentitySheet?.isConnected){capturePatientIdentityDraft();sheetClose(profileIdentitySheet);}
  renderPatientIdentitySummary(host,data);
  return;
 }
 const patient=selected,draft=patientIdentityDrafts.get(patient),values=draft?.values||{...data.patient,reason:''},stale=!!draft&&draft.version!==data.version;
 if(data.reason_required===undefined)data.reason_required=true;
 const editor=document.createElement('div');editor.innerHTML=`<div class="section-head"><h2>Name and date of birth</h2></div><p class="muted">Fix a misspelled name or a wrong date of birth. The record number never changes.</p>${!data.can_edit?identitySummary(data.patient):`<form id="patient-identity-form" data-patient="${esc(patient)}" data-version="${draft?.version??data.version}">${draft?'<p role="status">You have unsaved changes.</p>':''}${stale?`<section role="status"><p>The saved identity changed. Compare it with your edits before saving.</p>${identitySummary(data.patient)}<button type="button" data-identity-rebase>Keep corrections against current version</button></section>`:''}<div class="form-grid"><div><span class="muted">Medical record number</span><p><b>${esc(data.patient.mrn)}</b><small>Assigned automatically</small></p></div><label>Given name<input name="given_name" required maxlength="100" value="${esc(values.given_name)}"></label><label>Family name<input name="family_name" required maxlength="100" value="${esc(values.family_name)}"></label><label>Birth date<input name="birth_date" type="date" required value="${esc(values.birth_date)}"></label></div>${data.reason_required?`<label>Reason for the change<input name="reason" required maxlength="1000" value="${esc(values.reason)}"></label>`:'<p class="muted">Changes are saved with your name and the time.</p>'}<div class="actions"><button type="submit" ${stale?'disabled':''}>Save changes</button><button type="button" data-identity-reload>Reload saved</button>${draft?'<button type="button" data-identity-discard>Discard changes</button>':''}</div></form>`}${identityHistory(data)}`;
 if(profileIdentitySheet?.isConnected)sheetClose(profileIdentitySheet);profileIdentitySheet=sheetOpen('Edit demographics',editor);profileIdentitySheet.addEventListener('close',capturePatientIdentityDraft);
 const f=$('patient-identity-form');if(f)patientIdentityBaselines.set(f,JSON.stringify(identityValues(f)));
}
async function renderPatientIdentity(){const patient=selected,account=me,generation=++patientIdentityGeneration;if(!patient)return;capturePatientIdentityDraft();let host=$('patient-identity-panel');if(!host){host=document.createElement('section');host.id='patient-identity-panel';host.className='panel';$('chart').insertBefore(host,$('patient-demographics'));}host.hidden=chartSection!=='profile';host.textContent='Loading registration identity…';try{const data=await api(`/api/v1/patients/${patient}/identity`);if(selected!==patient||me!==account||generation!==patientIdentityGeneration||$('patient-identity-panel')!==host)return;patientIdentityStates.set(patient,data);showPatientIdentity(data);}catch(error){if(selected===patient&&me===account&&$('patient-identity-panel')===host)host.textContent=`Identity unavailable: ${error.message}`;}}
document.addEventListener('input',e=>{if(e.target.closest?.('#patient-identity-form'))capturePatientIdentityDraft();});
document.addEventListener('click',e=>{const b=e.target.closest?.('[data-identity-reload],[data-identity-rebase],[data-identity-discard]');if(!b)return;e.preventDefault();e.stopImmediatePropagation();run(async()=>{capturePatientIdentityDraft();const patient=selected,data=patientIdentityStates.get(patient);if(!data)return;if(b.hasAttribute('data-identity-reload')){await renderPatientIdentity();return;}if(b.hasAttribute('data-identity-discard')){if(!await confirmAction('Unsaved patient identity corrections will be removed.',{title:'Discard identity corrections?',confirmLabel:'Discard edits',tone:'danger'}))return;patientIdentityDrafts.delete(patient);}if(b.hasAttribute('data-identity-rebase')){const d=patientIdentityDrafts.get(patient);if(d)d.version=data.version;}showPatientIdentity(data);});},true);
document.addEventListener('submit',e=>{const f=e.target;if(f.id!=='patient-identity-form')return;e.preventDefault();e.stopImmediatePropagation();run(async()=>{capturePatientIdentityDraft();if(typeof captureVisitDrafts==='function')captureVisitDrafts();const patient=f.dataset.patient,account=me,submitted=identityValues(f),version=Number(f.dataset.version);const data=await api(`/api/v1/patients/${patient}/identity`,'PUT',submitted,version);if(me!==account)return;if($('patient-identity-form')===f)capturePatientIdentityDraft();const draft=patientIdentityDrafts.get(patient);if(!draft||JSON.stringify(draft.values)===JSON.stringify(submitted)){patientIdentityDrafts.delete(patient);patientIdentityBaselines.set(f,JSON.stringify(submitted));}patientIdentityStates.set(patient,data);if(selected!==patient)return;if(workspace?.patient?.id===patient)workspace.patient={...workspace.patient,...data.patient};if(typeof patients!=='undefined')patients=patients.map(p=>p.id===patient?{...p,...data.patient}:p);if(!patientIdentityDrafts.has(patient)&&typeof renderChart==='function'){if(profileIdentitySheet?.isConnected)sheetClose(profileIdentitySheet);renderPatients();renderChart();}else showPatientIdentity(data,true);notice('Registration identity corrected with attributed history.');});},true);

document.addEventListener('click',event=>{if(event.target.closest?.('[data-profile-identity]'))showPatientIdentity(patientIdentityStates.get(selected),true);if(event.target.closest?.('[data-profile-preferred]'))demographicsEdit('personal');});

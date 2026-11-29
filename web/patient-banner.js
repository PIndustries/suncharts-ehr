// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// The patient banner: one compact strip that stays in view while a chart is open.
// It only reads. Identity, allergies and coverage come from the chart that is already
// loaded; the next and last visit, balance, latest eligibility answer and flags come
// from GET /api/v1/patients/{id}/banner. Every item links to the place that changes it.
let patientBanner={patient:null,identity:null,data:null,failed:false,revision:null,stale:false,own:false,request:null,timer:null,open:null};
function clearPatientBannerSession(){clearTimeout(patientBanner.timer);patientBanner={patient:null,identity:null,data:null,failed:false,revision:null,stale:false,own:false,request:null,timer:null,open:null};}
function patientBannerCurrent(){return typeof selected!=='undefined'&&!!selected&&typeof workspace!=='undefined'&&workspace?.patient?.id===selected&&patientBanner.patient===selected&&patientBanner.identity===me;}

// Dates, times, ages, statuses and counts are worded by display-format.js, like the rest of the app.
function patientBannerSameDay(a,b){return a.getFullYear()===b.getFullYear()&&a.getMonth()===b.getMonth()&&a.getDate()===b.getDate();}
function patientBannerMoney(cents){return new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);}
function patientBannerCan(resource){return typeof workspaceResourceAllowed!=='function'||workspaceResourceAllowed(resource);}
function patientBannerArea(key){return typeof chartAreaEnabled!=='function'||chartAreaEnabled(key);}

// Allergies. "No known allergies" is shown only when a clinician recorded exactly that.
// The schedule's appointment panel passes the clinical lists it read for its own patient.
function patientBannerAllergies(clinical=workspace.clinical||{items:[],reviews:[]}){
 const active=(clinical.items||[]).filter(e=>e.kind==='allergy'&&e.content?.status==='active'&&!['refuted','entered_in_error'].includes(e.content.verification));
 const review=(clinical.reviews||[]).find(r=>r.kind==='allergy')?.review_state||'unknown';
 if(active.length){
  const detail=e=>[e.content.title,[e.content.detail?.reaction,e.content.detail?.severity].filter(Boolean).join(', '),e.content.verification&&e.content.verification!=='confirmed'?displayStatus(e.content.verification):''].filter(Boolean).join(' — ');
  return {state:'recorded',names:active.map(e=>e.content.title),text:'Allergies: '+active.slice(0,2).map(e=>e.content.title).join(', '),more:active.length>2?`+${active.length-2}`:'',title:'Allergies: '+active.map(detail).join('; ')+'. Open the allergy list.'};
 }
 if(review==='no_known')return {state:'none',names:[],text:'No known allergies',title:'Reviewed: no known allergies. Open the allergy list.'};
 if(review==='reviewed')return {state:'empty',names:[],text:'No allergies recorded',title:'The allergy list was reviewed and has no active allergies. Open the allergy list.'};
 return {state:'unreviewed',names:[],text:'Allergy list unconfirmed',title:'This chart has no confirmed allergy-list review. Open Allergies to review the list.'};
}
// Coverage in force today, primary first, from the coverage the chart already loaded.
function patientBannerCoverages(now=new Date(),serviceDate=null){
 if(!workspace.billing)return null;
 const today=serviceDate||`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`,order=['primary','secondary','tertiary'];
 return (workspace.billing.coverages||[]).filter(c=>c.content?.status==='active'&&(!c.content.effective_date||c.content.effective_date<=today)&&(!c.content.end_date||c.content.end_date>=today)).sort((a,b)=>order.indexOf(a.content.priority)-order.indexOf(b.content.priority));
}
function patientBannerPayer(coverage){
 const id=coverage.content.payer_id,payer=typeof billingPayers==='undefined'?null:(billingPayers||[]).find(p=>p.id===id);
 return payer?.content?.name||(typeof payerName==='function'?payerName(id):'')||'Insurance';
}
// The insurer's latest answer, in the same four words the eligibility card uses.
function patientBannerEligibility(coverage,serviceDate){
 const checks=patientBanner.data?.eligibility;if(!Array.isArray(checks)||!patientBannerCurrent())return null;
 const check=checks.find(item=>item.coverage_id===coverage.id&&(!serviceDate||(item.request_snapshot?.service_date||item.service_date)===serviceDate));
 const appointment=(workspace.appointments||[]).find(a=>a.id===(typeof activeVisit!=='undefined'?activeVisit?.appointment_id:null));
 const reason=typeof scheduleInsuranceCheckMessage==='function'?scheduleInsuranceCheckMessage(appointment):'';
 if(!check)return {state:'none',icon:'–',label:reason||'Not checked',title:reason||'Eligibility has not been checked with the insurer. Open Insurance to check it.',differs:[]};
 const when=displayDate(check.completed_at||check.created_at),label=typeof claimmdStatusLabel==='function'?claimmdStatusLabel(check):'Could not confirm';
 if(check.status==='pending')return {state:'pending',icon:'…',label:'Waiting for the insurer',title:`Asked the insurer ${when}. No answer yet.`,differs:[]};
 if(check.status==='failed')return {state:'failed',icon:'!',label:'Check failed',title:`Eligibility check failed on ${when}. Open Insurance to review the recorded result.`,differs:[]};
 if(check.status!=='completed')return {state:'unknown',icon:'!',label,title:`The status of the check on ${when} is unavailable.`,differs:[]};
 const summary=typeof claimmdEligibilitySummary==='function'?claimmdEligibilitySummary(check):{status:'unknown',differs:[]};
 if(summary.status==='active')return {state:'active',icon:'✓',label,title:`Active as of ${when}`,differs:summary.differs||[]};
 if(summary.status==='inactive')return {state:'inactive',icon:'✕',label,title:`The insurer answered "not active" on ${when}`,differs:summary.differs||[]};
 return {state:'unknown',icon:'!',label,title:`The insurer's answer on ${when} did not say whether coverage is active`,differs:summary.differs||[]};
}
function patientBannerVisits(now=new Date()){
 const data=patientBannerCurrent()?patientBanner.data:null;if(!data)return null;
 const next=data.next_appointment,last=data.last_visit,out={next:null,last:last?{text:'Last: '+displayDate(last.starts_at),title:`Last visit ${displayDate(last.starts_at)} · ${last.title||'Office visit'}`}:null};
 if(next){
  const starts=new Date(next.starts_at),today=patientBannerSameDay(starts,now),status=['checked_in','in_progress'].includes(next.status)?displayStatus(next.status):'';
  // Today's visit keeps its status in view; a later one keeps its type for wider screens.
  out.next=today||status?{today:true,text:`${today?'Today '+displayTime(next.starts_at):displayDateTime(next.starts_at)} · ${status||next.title||'Office visit'}`,extra:'',title:`${next.title||'Office visit'} · ${status||displayStatus(next.status)}`}
   :{today:false,text:`Next: ${displayDateTime(next.starts_at)}`,extra:next.title||'Office visit',title:`Next appointment ${displayDateTime(next.starts_at)} · ${next.title||'Office visit'}`};
 }
 return out;
}
function patientBannerFlags(insurance){
 const flags=[],data=patientBannerCurrent()?patientBanner.data:null,f=data?.flags||{},portal=['owner','clinician','front_desk'].includes(me?.role);
 const add=(key,text,tone,attrs,title)=>flags.push({key,text,tone,attrs,title});
 if(patientBanner.stale&&patientBannerCurrent())add('stale','Updated — refresh','info','data-action="reload" aria-label="This chart was updated elsewhere. Refresh"','Someone changed this chart after you opened it. Refresh to see the latest.');
 if(workspace.patient.archived)add('archived','Archived','muted','data-patient-lifecycle-open','This chart is archived. Restore it to book or start an encounter.');
 if(insurance?.eligibility?.differs?.length)add('differs','Insurer has different details','warning','data-chart-section="insurance"',`The insurer's answer shows a different ${insurance.eligibility.differs.join(', ')}. Open Insurance to compare.`);
 if(f.intake_to_review>0)add('intake-review','Intake form to review','warning',patientBannerArea('documents')?'data-patient-intakes-open':'',f.intake_to_review===1?'The patient sent in an intake form that nobody has reviewed yet.':`${displayCount(f.intake_to_review,'intake form')} are waiting for review.`);
 if(f.intake_sent>0)add('intake-sent','Intake form sent','muted',patientBannerArea('documents')?'data-patient-intakes-open':'','An intake form was sent and the patient has not finished it yet.');
 // The badge names the encounter whose note is open and goes to it, so it never reads as being
 // about the signed encounter on screen.
 {const open=(workspace.visits||[]).filter(v=>v.status==='in_progress'),here=typeof activeVisit!=='undefined'&&activeVisit?activeVisit.id:null,number=v=>typeof encounterNumberText==='function'?encounterNumberText(v):'';
  if(open.length===1){const v=open[0],n=number(v);add('unsigned',v.id===here||!n?'Unsigned note':`Unsigned note · ${n}`,'warning',v.id===here?'data-chart-section="visits"':`data-visit="${esc(v.id)}"`,v.id===here?'This encounter note is still open and has not been signed.':`The note for ${n||'another encounter'} is still open and has not been signed. Press to open it.`);}
  else if(open.length>1)add('unsigned',`${open.length} unsigned notes`,'warning','data-chart-section="visits"',`${open.map(number).filter(Boolean).join(', ')||'Several encounters'}: notes still open and not signed.`);}
 if(f.portal_status==='active')add('portal','Portal active','success',portal?`data-portal-access="${esc(selected)}"`:'','The patient has an active portal account.');
 return flags;
}
// One primary button for what usually comes next, using the same actions the chart already has.
function patientBannerNewEncounter(){
 if(!patientBannerArea('visits')||!patientBannerCan('clinical')||typeof canStartEncounterFlow!=='function'||!canStartEncounterFlow())return '';
 return '<button type="button" class="primary" data-start-encounter-flow="new" aria-haspopup="dialog">New encounter</button>';
}
function patientBannerPrimary(now=new Date()){
 const v=typeof activeVisit==='undefined'?null:activeVisit,archived=workspace.patient.archived,rooming=typeof isRoomingStaff==='function'&&isRoomingStaff(),clinician=['owner','clinician'].includes(me?.role);
 const create=patientBannerNewEncounter();
 if(v)return create;
 // A note left open is picked up again before anything new is started.
 const open=(workspace.visits||[]).filter(visit=>visit.status==='in_progress'),mine=open.find(visit=>visit.clinician_id===me?.user_id)||open[0];
 if(mine)return `<button type="button" class="quiet" data-visit="${esc(mine.id)}">Continue encounter</button>${create}`;
 if(archived)return '';
 const today=(workspace.appointments||[]).filter(a=>patientBannerSameDay(new Date(a.starts_at),now)).sort((a,b)=>String(a.starts_at).localeCompare(String(b.starts_at)));
 const ready=today.find(a=>a.status==='checked_in'&&(rooming||(clinician&&a.clinician_id===me.user_id)));
 if(ready)return create||`<button type="button" class="primary" data-start="${esc(ready.id)}">Start encounter</button>`;
 if(create)return create;
 const booked=today.find(a=>a.status==='booked');
 if(booked&&['owner','clinician','front_desk'].includes(me?.role))return `<button type="button" class="primary" data-check-in="${esc(booked.id)}">Check in</button>`;
 return '';
}
// Keep the visit being worked on visible in every part of this patient's chart.
function patientBannerEncounterContext(){
 if(!patientBannerArea('visits')||!patientBannerCan('clinical'))return '';
 const visit=typeof activeVisit==='undefined'?null:activeVisit;
 if(!visit&&!workspace.visits?.length)return '';
 const appointment=visit&&(workspace.appointments||[]).find(a=>a.id===visit.appointment_id);
 const number=visit&&typeof encounterNumberText==='function'?encounterNumberText(visit):'';
 const when=appointment?.starts_at||visit?.created_at||visit?.signed_at;
 const title=appointment?.title||visit?.category||'Encounter';
 const summary=visit?[number,title].filter(Boolean).join(' · '):'No encounter selected';
 const detail=visit?[when?displayDateTime(when):'',displayStatus(visit.status)].filter(Boolean).join(' · '):'';
 const onVisit=typeof chartSection!=='undefined'&&chartSection==='visits';
 const label=visit&&!onVisit?`<button type="button" class="text-button" data-banner-item="current-encounter" data-chart-section="visits" title="Open the selected encounter">${esc(summary)}</button>`:`<strong>${esc(summary)}</strong>`;
 return `<div class="patient-banner-encounter" data-banner-encounter="${esc(visit?.id||'')}"><div><span class="patient-banner-encounter-caption">${visit?'Current encounter':'Encounter'}</span>${label}${detail?`<small>${esc(detail)}</small>`:''}</div><button type="button" class="quiet" data-banner-item="switch-encounter" data-encounter-switch aria-haspopup="dialog">${visit?'Switch encounter':'Choose encounter'}</button></div>`;
}
function patientBannerMenu(facts){
 const items=[],lifecycle=typeof patientLifecycleStates==='undefined'?null:patientLifecycleStates.get(selected);
 if(patientBannerArea('profile'))items.push('<button type="button" role="menuitem" data-chart-section="profile">Contact details</button>');
 if(['owner','clinician','front_desk'].includes(me?.role))items.push(`<button type="button" role="menuitem" data-portal-access="${esc(selected)}">Patient portal</button>`);
 if(patientBannerArea('documents')&&patientBannerCan('clinical'))items.push('<button type="button" role="menuitem" data-patient-intakes-open>Intake forms</button>');
 items.push('<button type="button" role="menuitem" data-action="reload" aria-label="Reload patient chart">Refresh</button>');
 const help=typeof supportHelpButton==='function'?supportHelpButton('patient','role="menuitem"'):'';if(help)items.push(help);
 // Archiving keeps today's rule: only people the server says may manage the chart see it.
 if(lifecycle?.can_manage&&!lifecycle.archived&&!workspace.patient.archived)items.push('<button type="button" role="menuitem" class="patient-banner-danger" data-patient-lifecycle-open>Archive this patient…</button>');
 return `<details data-menu class="patient-banner-more" data-banner-pop="more"${['more','details'].includes(patientBanner.open)?' open':''}><summary aria-label="More patient actions">More</summary><div class="patient-banner-menu" role="menu" aria-label="More patient actions">${items.join('')}${facts?`<div class="patient-banner-menu-facts">${facts}</div>`:''}</div></details>`;
}
function patientBannerDetails(allergies,coverages,visits,flags){
 const p=workspace.patient,c=patientBannerCan('clinical')?workspace.demographics?.content||{}:{},a=c.address,data=patientBannerCurrent()?patientBanner.data:null;
 const row=(label,value)=>`<div><dt>${esc(label)}</dt><dd>${esc(value||'Not recorded')}</dd></div>`,rows=[];
 rows.push(row('Name',`${p.family_name}, ${p.given_name}`),row('MRN',p.mrn),row('Date of birth',displayBirthDate(p.birth_date)));
 if(patientBannerCan('clinical')){
  rows.push(row('Phone',c.phone),row('Email',c.email),row('Address',a?[a.line1,a.line2,a.city,a.region,a.postal_code].filter(Boolean).join(', '):''));
  if(c.preferred_name)rows.push(row('Goes by',c.preferred_name));
  if(c.pronouns)rows.push(row('Pronouns',c.pronouns));
  if(c.language)rows.push(row('Language',c.language));
 }
 rows.push(row('Allergies',allergies.names.length?allergies.names.join(', '):allergies.text));
 if(coverages)rows.push(coverages.length?coverages.map(cv=>row(`${displayStatus(cv.content.priority)} insurance`,[patientBannerPayer(cv),cv.content.plan_name,cv.content.member_id?'Member '+cv.content.member_id:''].filter(Boolean).join(' · '))).join(''):row('Insurance','Self-pay'));
 if(visits){rows.push(row('Last visit',visits.last?visits.last.title.replace(/^Last visit /,''):'None yet'));rows.push(row('Next appointment',visits.next?[visits.next.text.replace(/^Next: /,''),visits.next.extra].filter(Boolean).join(' · '):'None booked'));}
 if(flags.length)rows.push(row('Flags',flags.map(f=>f.text).join(', ')));
 if(data?.flags)rows.push(row('Patient portal',{active:'Active',invited:'Invited, not signed in yet',revoked:'Access removed'}[data.flags.portal_status]||'Not invited'));
 return `<details class="patient-banner-details" data-banner-pop="details"${patientBanner.open==='details'?' open':''}><summary aria-label="More about this patient">Details</summary><div class="patient-banner-panel"><dl>${rows.join('')}</dl>${patientBannerArea('profile')?'<button type="button" class="text-button" data-chart-section="profile">Edit contact details</button>':''}</div></details>`;
}
function patientBannerMarkup(now=new Date()){
 const p=workspace.patient,contact=patientBannerCan('clinical')?workspace.demographics?.content||{}:{};
 const onEncounter=typeof chartSection!=='undefined'&&chartSection==='visits'&&typeof activeVisit!=='undefined'&&activeVisit?.patient_id===p.id;
 const age=displayAge(p.birth_date,now),sexWord={female:'Female',male:'Male',other:'Other'}[contact.administrative_gender]||'';
 const name=`${p.family_name}, ${p.given_name}`;
 const encounterDate=onEncounter&&typeof revenueServiceDate==='function'?(typeof encounterChargeAccount==='function'?encounterChargeAccount()?.content?.service_date:null)||revenueServiceDate((workspace.appointments||[]).find(a=>a.id===activeVisit.appointment_id)||{starts_at:activeVisit.created_at}):null;
 const allergies=patientBannerAllergies(),coverages=patientBannerArea('insurance')?patientBannerCoverages(now,encounterDate):null,visits=patientBannerVisits(now);
 const item=(key,attrs,body,title,cls='')=>attrs?`<button type="button" class="patient-banner-item ${cls}" data-banner-item="${key}" ${attrs} title="${esc(title)}">${body}</button>`:`<span class="patient-banner-item ${cls}" data-banner-item="${key}" title="${esc(title)}">${body}</span>`;
 const who=`<div class="patient-banner-who"><span class="avatar" aria-hidden="true">${esc((p.given_name||'')[0]||'')}${esc((p.family_name||'')[0]||'')}</span><div class="patient-banner-identity"><h2 class="patient-banner-name" title="${esc(name)}">${esc(name)}</h2><p class="patient-banner-facts"><span class="patient-banner-mrn">MRN ${esc(p.mrn)}</span><span title="Date of birth">${esc(displayDate(p.birth_date))}${age===null?'':` (${age})`}</span>${sexWord?`<span>${esc(sexWord)}</span>`:''}</p></div></div>`;
 const allergyIcon={recorded:'⚠',unreviewed:'!',none:'✓',empty:'✓'}[allergies.state];
 const allergy=item('allergies','data-clinical-focus="allergy"',`<span class="patient-banner-icon" aria-hidden="true">${allergyIcon}</span><span class="patient-banner-text">${esc(allergies.text)}</span>${allergies.more?`<span class="patient-banner-count">${esc(allergies.more)}</span>`:''}`,allergies.title,`patient-banner-allergies is-${allergies.state}`);
 let insurance=null,insuranceHtml='';
 if(coverages){
  if(coverages.length){
   const primary=coverages[0],eligibility=patientBannerEligibility(primary,encounterDate),payer=patientBannerPayer(primary);
   const planName=String(primary.content.plan_name||'').trim(),plan=planName.toLowerCase()===String(payer).trim().toLowerCase()?'':planName;
   const copay=!onEncounter&&Number.isSafeInteger(primary.content.copay_cents)?patientBannerMoney(primary.content.copay_cents).replace(/\.00$/,'')+' copay':'',more=coverages.length-1;
   insurance={eligibility};
   const title=[`${displayStatus(primary.content.priority)} insurance: ${payer}${plan?' · '+plan:''}`,eligibility?.title,copay,more?`${displayCount(more,'more coverage')}: ${coverages.slice(1).map(patientBannerPayer).join(', ')}`:'','Open Insurance.'].filter(Boolean).join('. ');
   insuranceHtml=item('insurance','data-chart-section="insurance"',`<span class="patient-banner-text"><b>${esc(payer)}</b>${plan?` <span class="patient-banner-plan patient-banner-wide">${esc(plan)}</span>`:''}</span>${eligibility?`<span class="eligibility-pill patient-banner-pill ${eligibility.state==='none'?'':eligibility.state}" data-eligibility-state="${eligibility.state}"><span aria-hidden="true">${eligibility.icon}</span> ${esc(eligibility.label)}</span>`:''}${copay?`<span class="patient-banner-sub patient-banner-mid">${esc(copay)}</span>`:''}${more?`<span class="patient-banner-sub patient-banner-more-count">+${more} more</span>`:''}`,title,'patient-banner-insurance');
  }else insuranceHtml=item('insurance','data-chart-section="insurance"','<span class="patient-banner-text patient-banner-quiet">Self-pay</span>','No active insurance on file. Open Insurance to add coverage.','patient-banner-insurance');
 }
 const billing=patientBannerCurrent()&&patientBannerArea('billing')&&patientBannerCan('billing')?patientBanner.data?.billing:null;
 let balanceHtml='';
 if(onEncounter&&billing?.card_on_file){
  balanceHtml=item('balance','data-chart-section="billing"','Card on file','Open the patient’s billing record.','patient-banner-balance');
 }else if(!onEncounter&&billing&&Number.isSafeInteger(billing.patient_due_cents)){
  const owes=billing.patient_due_cents>0,count=Number(billing.open_invoice_count)||0,recheck=Number(billing.invoice_review_count)||0;
  const title=[owes?`Patient owes ${patientBannerMoney(billing.patient_due_cents)} across their visits. Money still with insurance is not counted`:'Nothing is owed by the patient. Money still with insurance is not counted',recheck?`${displayCount(recheck,'invoice')} to re-check`:'',billing.card_on_file?'A card is saved on file':'','Open Billing.'].filter(Boolean).join('. ');
  balanceHtml=item('balance','data-chart-section="billing"',`<span class="patient-banner-text ${owes?'patient-banner-owes':'patient-banner-quiet'}">${owes?'Owes '+esc(patientBannerMoney(billing.patient_due_cents)):'No balance'}</span>${billing.card_on_file?'<span class="patient-banner-sub patient-banner-card">Card on file</span>':''}`,title,'patient-banner-balance');
 }
 let visitHtml='';
 if(visits){
  const book=(onEncounter||!visits.next)&&typeof canSchedule==='function'&&canSchedule()&&!p.archived?`<button type="button" class="text-button patient-banner-book" data-chart-book="${esc(selected)}">${onEncounter?'Book next visit':'Book'}</button>`:'';
  const nextText=visits.next?visits.next.text:'No upcoming appointment';
  visitHtml=onEncounter&&!visits.next?book:`<span class="patient-banner-visit" data-banner-item="visit">${item('visit-link','data-chart-section="visits"',`<span class="patient-banner-text${visits.next?.today?' patient-banner-today':visits.next?'':' patient-banner-quiet'}">${visits.last&&!onEncounter?`<span class="patient-banner-wide">${esc(visits.last.text)} · </span>`:''}${esc(nextText)}${visits.next?.extra?`<span class="patient-banner-wide"> · ${esc(visits.next.extra)}</span>`:''}</span>`,[visits.last?.title,visits.next?.title,'Open appointments and visits.'].filter(Boolean).join('. '),'patient-banner-visit-link')}${book}</span>`;
 }
 const flags=patientBannerFlags(insurance),visibleFlags=onEncounter?flags.filter(f=>f.key!=='unsigned'):flags;
 const flagHtml=visibleFlags.length?`<span class="patient-banner-flags" data-banner-item="flags">${visibleFlags.map(f=>f.attrs?`<button type="button" class="patient-banner-flag is-${f.tone}" data-banner-flag="${f.key}" ${f.attrs} title="${esc(f.title)}">${esc(f.text)}</button>`:`<span class="patient-banner-flag is-${f.tone}" data-banner-flag="${f.key}" title="${esc(f.title)}">${esc(f.text)}</span>`).join('')}</span>`:'';
 const loading=!patientBannerCurrent()||(!patientBanner.data&&!patientBanner.failed)?'<span class="patient-banner-loading" role="status">Loading…</span>':patientBanner.failed&&!patientBanner.data?'<span class="patient-banner-loading" role="status">Some details could not be loaded. Use Refresh in More.</span>':'';
 return `<div class="patient-banner-row patient-banner-top">${who}${patientBannerEncounterContext()}<div class="patient-banner-actions">${patientBannerPrimary(now)}${patientBannerMenu(patientBannerDetails(allergies,coverages,visits,flags)+loading)}</div></div><div class="patient-banner-bottom">${allergy}${insuranceHtml}${balanceHtml}${visitHtml}${flagHtml}${loading}${patientBannerClaimMarkup()}</div>`;

}
function patientBannerStickyOffset(host){
 const chart=$('chart');if(chart?.style?.setProperty&&host?.getBoundingClientRect)chart.style.setProperty('--frame-banner-height',Math.round(host.getBoundingClientRect().height)+'px');
 const header=document.querySelector?.('.workspace-header'),style=header&&typeof getComputedStyle==='function'?getComputedStyle(header):null;
 if(host?.style?.setProperty)host.style.setProperty('--patient-banner-top',(style?.position==='sticky'?Math.round(header.getBoundingClientRect().height):0)+'px');
}
let patientBannerPainted={host:null,html:''};
function renderPatientBanner(){
 const host=$('patient-banner');if(!host||typeof workspace==='undefined'||!workspace?.patient||workspace.patient.id!==selected)return;
 const html=patientBannerMarkup();
 if(patientBannerPainted.host!==host||patientBannerPainted.html!==html){
  const focus=typeof document!=='undefined'&&document.activeElement&&host.contains?.(document.activeElement)?document.activeElement:null,key=focus?.dataset?.bannerItem,flag=focus?.dataset?.bannerFlag,pop=focus?.tagName==='SUMMARY'?focus.parentElement?.dataset?.bannerPop:null;
  host.innerHTML=html;patientBannerPainted={host,html};
  // Keep the keyboard where it was when the banner repaints under it.
  if(pop)host.querySelector?.(`[data-banner-pop="${pop}"]>summary`)?.focus?.({preventScroll:true});
  else if(key)host.querySelector?.(`[data-banner-item="${key}"]`)?.focus?.({preventScroll:true});
  else if(flag)host.querySelector?.(`[data-banner-flag="${flag}"]`)?.focus?.({preventScroll:true});
 }
 // A redrawn header keeps the open encounter's timeline: it is put back from the money already read.
 if(typeof activeVisit!=='undefined'&&activeVisit&&typeof encounterRevenueState!=='undefined'&&encounterRevenueState?.visit===activeVisit.id&&encounterRevenueState.data?.summary&&typeof patientBannerEncounterSync==='function'&&!host.querySelector?.('.encounter-timeline'))patientBannerEncounterSync(encounterRevenueState.data.summary,activeVisit);
 patientBannerStickyOffset(host);
}
// Chart opened or redrawn: paint from what is in memory, then read the rest.
function patientBannerChartRendered(){
 if(patientBanner.patient!==selected||patientBanner.identity!==me){clearTimeout(patientBanner.timer);patientBanner={patient:selected,identity:me,data:null,failed:false,revision:null,stale:false,own:false,request:null,timer:null,open:null};}
 // A fresh chart read is the new baseline for "someone else changed this chart".
 if(patientBanner.chart!==workspace){patientBanner.chart=workspace;patientBanner.own=true;patientBanner.stale=false;}
 renderPatientBanner();
 return loadPatientBanner();
}
async function loadPatientBanner(){
 if(!selected||typeof workspace==='undefined'||!workspace?.patient)return;
 const state=patientBanner,patient=selected,identity=me;
 // One read at a time; a change that lands meanwhile asks for one more afterwards.
 if(state.request){state.again=true;return state.request;}
 const own=state.own;state.own=false;
 state.request=(async()=>{
  try{
   const data=await api(`/api/v1/patients/${patient}/banner`);
   if(patientBanner!==state||selected!==patient||me!==identity)return;
   if(data.patient_id!==patient)throw new Error('The banner details do not match this chart.');
   // The chart in memory was read before this answer. If its records changed since and
   // it was not this person's own save, say so instead of quietly showing an old chart.
   if(own||state.revision===null){state.revision=data.revision;state.stale=false;}
   else if(data.revision!==state.revision)state.stale=true;
   state.data=data;state.failed=false;
  }catch{if(patientBanner===state&&selected===patient&&me===identity)state.failed=true;}
  finally{
   if(patientBanner===state){
    state.request=null;
    if(selected===patient&&me===identity){renderPatientBanner();if(state.again){state.again=false;void loadPatientBanner();}}
   }
  }
 })();
 return state.request;
}
// Called after every successful save in the app. A short pause groups a burst of saves
// (and lets a chart reload, which repaints the banner anyway, go first).
function patientBannerChanged(){
 if(!patientBannerCurrent()||!$('patient-banner'))return;
 patientBanner.own=true;
 const state=patientBanner;clearTimeout(state.timer);
 state.timer=setTimeout(()=>{state.timer=null;if(patientBanner===state&&patientBannerCurrent()&&$('patient-banner'))void loadPatientBanner();},400);
}
function patientBannerClosePop(focus=false){
 const host=$('patient-banner'),open=host?.querySelector?.('details[data-banner-pop][open]');patientBanner.open=null;
 if(!open)return;open.open=false;if(focus)open.querySelector('summary')?.focus();
}
if(typeof document!=='undefined'&&document.addEventListener){
 document.addEventListener('toggle',event=>{const pop=event.target;if(!pop?.dataset?.bannerPop)return;if(pop.open){patientBanner.open=pop.dataset.bannerPop;for(const other of $('patient-banner')?.querySelectorAll?.('details[data-banner-pop][open]')||[])if(other!==pop&&!other.contains?.(pop)&&!pop.contains?.(other))other.open=false;}else if(patientBanner.open===pop.dataset.bannerPop)patientBanner.open=null;},true);
 // Listens ahead of the action handlers (several of them stop the click) and only closes.
 (typeof window!=='undefined'&&window.addEventListener?window:document).addEventListener('click',event=>{
  const inside=event.target.closest?.('details[data-banner-pop]');
  if(!inside){patientBannerClosePop();return;}
  // Choosing something from a menu or panel closes it; the action itself is handled elsewhere.
  if(event.target.closest('.patient-banner-menu button,.patient-banner-panel button'))patientBannerClosePop();
 },true);
 document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&patientBanner.open){patientBannerClosePop(true);return;}
  const menu=event.target.closest?.('.patient-banner-menu');if(!menu||!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
  const items=[...menu.querySelectorAll('button')].filter(node=>node.offsetParent!==null),at=items.indexOf(document.activeElement);if(!items.length)return;
  event.preventDefault();(event.key==='Home'?items[0]:event.key==='End'?items[items.length-1]:items[(at+(event.key==='ArrowDown'?1:-1)+items.length)%items.length]).focus();
 });
 // Coming back to the tab is the cheap moment to notice a change made somewhere else.
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&patientBannerCurrent()&&$('patient-banner')&&!patientBanner.request)void loadPatientBanner();});
 if(typeof window!=='undefined'&&window.addEventListener)window.addEventListener('resize',()=>{const host=$('patient-banner');if(host)patientBannerStickyOffset(host);});
}

// The claim being worked on for this patient, as a thin progress bar under the banner: always in
// view whichever tab or page staff are on. Hovering a step shows its words; clicking opens the claim.
let patientBannerClaim={patient:null,claim:null,bar:'',now:''};
function patientBannerClaimMarkup(){
 const c=patientBannerClaim;
 if(!c.claim||c.patient!==selected||!c.bar)return '';
 const service=c.claim.snapshot?.account?.content?.service_date;
 return `<div class="patient-banner-row patient-banner-claim" id="patient-banner-claim"><button type="button" class="patient-banner-claim-name" data-claim-open="${esc(c.claim.id)}" data-claim-visit title="Open this claim">Claim${(()=>{const visit=(workspace?.visits||[]).find(v=>v.id===c.claim.snapshot?.account?.content?.visit_id);const n=typeof encounterNumberText==='function'?encounterNumberText(visit):'';return n?' · '+esc(n):service?' · '+esc(typeof visitBillingDate==='function'?visitBillingDate(service):service):'';})()}</button>${c.bar}<span class="patient-banner-claim-now">${esc(c.now)}</span></div>`;
}
// An encounter is open on the chart: the header then shows that encounter's one timeline, the same
// steps the encounter page and the lists show. The claim's own detailed steps stay inside the claim.
function patientBannerEncounterOpen(){return typeof activeVisit!=='undefined'&&!!activeVisit&&['in_progress','signed'].includes(activeVisit.status);}
// Called whenever the open encounter's money is read: the header line follows that encounter.
// A line left over from another encounter's claim is taken down.
function patientBannerEncounterSync(summary,visit){
 if(!visit)return;
 // Encounter progress belongs to the stepper; keep the patient header at two lines.
 if(typeof document!=='undefined')document.getElementById?.('patient-banner-claim')?.remove?.();
}

function patientBannerClaimSet(claim,bar,now){
 if(!claim||claim.patient_id!==selected)return;
 // With an encounter open the header shows its timeline instead of this strip.
 if(patientBannerEncounterOpen())return;
 patientBannerClaim={patient:selected,claim,bar,now};
 const node=typeof document!=='undefined'?document.getElementById?.('patient-banner-claim'):null,html=patientBannerClaimMarkup();
 if(node){node.outerHTML=html;return;}
 const banner=typeof document!=='undefined'?document.getElementById?.('patient-banner'):null;
 if(banner?.insertAdjacentHTML)(banner.querySelector?.('.patient-banner-bottom')||banner).insertAdjacentHTML('beforeend',html);
}

// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {JSDOM}=require('jsdom');
const claimsBase='/api/v1/billing/claims';
const eraBase='/api/v1/billing/remittances';
const coverageBase='/api/v1/billing/coverage-needs-action';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const claim=(n,status,fields={})=>({
 id:id(n),patient_name:'Synthetic Patient',patient_id:id(100+n),account_id:id(200+n),
 control_number:`SYN-${n}`,payer_name:'Synthetic Payer',frequency:'original',
 service_date:'2026-11-01',status,total_cents:10000,snapshot:{account:{content:{}}},...fields
});
const payment=(n,status)=>({
 id:id(n),payer_name:'Synthetic Payer',trace:'Shared trace',status,
 payment_date:'2026-11-15',total_paid_cents:2000,claim_count:1,version:2
});
const claims=[
 claim(1,'draft'),claim(2,'ready'),claim(3,'submitted',{claimmd_position:{acknowledged:true}}),
 claim(4,'accepted'),claim(5,'submitted',{claimmd_position:{needs_correction:true}}),
 claim(6,'rejected'),claim(7,'adjudicated',{remittance_posted:true,payer_denied:false,paid_cents:2000}),claim(8,'adjudicated'),
 claim(9,'submitted',{crossover_tracking_only:true}),
 claim(10,'void',{claimmd_position:{needs_correction:true}}),claim(11,'paid')
];
const remittances=[payment(30,'staged'),payment(31,'reconciled'),payment(32,'posted'),
 payment(33,'reversed'),payment(34,'rejected'),payment(35,'unrecognized')];

function fixture({write=true,claimRows=claims,remittanceRows=remittances,history=false,modifierPicker=false}={}){
 const dom=new JSDOM('<nav id="workspace-navigation"><button id="nav-claims"></button></nav><div id="clinical-workspace" hidden></div><div id="tools"></div>',{runScripts:'outside-only',pretendToBeVisual:true,url:'https://suncharts.test/'});
 const ctx=dom.getInternalVMContext(),doc=ctx.document,calls=[],routes=new Map(),opened=[],panels=[];
 const $=name=>doc.getElementById(name);
 let pageClaims=claimRows,pageEras=remittanceRows,nextClaims=null,nextEras=null,afterClaims=[],afterEras=[];
 ctx.HTMLElement.prototype.scrollIntoView=function(){};
 ctx.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 ctx.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new ctx.Event('close'));};
 ctx.matchMedia=()=>({matches:true});
 ctx.scrollTo=()=>{};
 Object.assign(ctx,{
  $,me:{user_id:'synthetic-staff',tenant_id:'synthetic-tenant',role:write?'owner':'nurse'},
  esc:value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),
  encounterNumberLabel:sequence=>sequence?`ENC-${String(sequence).padStart(4,'0')}`:'',
  money:value=>`$${(value/100).toFixed(2)}`,human:String,notice(){},billingWrite:()=>write,
  billingPayers:[],payerName:()=> 'Synthetic Payer',billingField:()=> '<input name="reason">',
  showTool:()=>{$('nav-claims').setAttribute('aria-current','page');$('tools').hidden=false;$('clinical-workspace').hidden=true;},captureVisitDrafts(){},busy:false,
  claimMdConnectionState:{connected:true},loadClaimMdConnection:async()=>({connected:true}),
  showEraAutomation:async()=>panels.push('automation'),showRecoupments:async()=>panels.push('recoupments'),
  showEraBatches:async()=>panels.push('batch'),showProviderSettlement:async key=>panels.push(key),
  showClinical:async()=>opened.push(['chart']),
  selectPatient:async (p,visit)=>{opened.push([p,visit]);ctx.selected=p;ctx.activeVisit={id:visit};},
  setEncounterSection:step=>opened.push([step]),
  run:action=>{ctx.pending=action();return ctx.pending.catch(()=>{});},
  async api(path,method='GET',body,version){
   calls.push([path,method]);
   if(routes.has(path))return await routes.get(path)(method,body,version);
   if(path===claimsBase)return {items:pageClaims.map(c=>({...c})),next_cursor:nextClaims};
   if(path===`${claimsBase}?after=${encodeURIComponent(nextClaims)}`)return {items:afterClaims.map(c=>({...c})),next_cursor:null};
   if(path===eraBase)return {items:[...pageEras],next_cursor:nextEras};
   if(path===`${eraBase}?after=${encodeURIComponent(nextEras)}`)return {items:[...afterEras],next_cursor:null};
   if(path===coverageBase)return {items:[],can_apply_coverage:write,can_prepare_claim:write};
   if(path==='/api/v1/billing/payers')return {items:[]};
   if(path==='/api/v1/billing/remittance-sources')return {items:[{source_history_id:id(40),source_id:'Synthetic import',source_instance:'Archive'}]};
   if(path.startsWith(claimsBase+'/')){
    if(path.endsWith('/history'))return {items:[]};
    const key=path.slice(claimsBase.length+1),row=[...pageClaims,...afterClaims].find(c=>c.id===key);
    assert.ok(row,`Fixture claim ${key} must exist`);
    return {claim:row,canceled_claim_recovery:row.canceled_claim_recovery,claimmd_position:row.claimmd_position,
     submission_issues:row.worklist_issue?[row.worklist_issue]:[],tracking:{remittance_posted:row.remittance_posted===true}};
   }
   if(path.startsWith(eraBase+'/')){
    if(path.endsWith('/history'))return {items:[]};
    const key=path.slice(eraBase.length+1),row=[...pageEras,...afterEras].find(r=>r.id===key);
    assert.ok(row,`Fixture remittance ${key} must exist`);
    return {remittance:{...row,matches:[],document_hash:'synthetic-hash',document:{
     claims:[],payment_date:row.payment_date,total_paid_cents:row.total_paid_cents,currency:'USD',payer_code:'SYN'
    }},issues:[],postings:[],ready_to_post:row.status==='reconciled'};
   }
   throw new Error(`Unexpected API ${path}`);
  }
 });
 if(modifierPicker){
  for(const file of ['typeahead.js','billing.js'])vm.runInContext(fs.readFileSync('web/'+file,'utf8'),ctx);
  ctx.billingWrite=()=>write;
 }
 for(const file of ['display-format.js','visit-billing.js','claim-problems.js','claims.js'])vm.runInContext(fs.readFileSync('web/'+file,'utf8'),ctx);
 // Exercise the real record-loader and its guards with a lightweight claim-detail template.
 ctx.claimScreenMarkup=row=>`<p data-opened-claim="${row.id}">${row.control_number}</p>`;
 ctx.showEncounterClaim=async (key,account)=>opened.push([key,account]);
 ctx.openClaimMdSubmissionReview=async key=>opened.push(['review',key]);
 ctx.mountVisitSignedHeldEditor=(_dialog,_host,{claimId})=>({dirty:()=>false,open:async line=>opened.push(['held',claimId,line.index,line.code])});
 if(history)vm.runInContext(fs.readFileSync('web/navigation-history.js','utf8'),ctx);
 const $q=selector=>doc.querySelector(selector);
 const stage=key=>$q(`[data-claim-status="${key}"]`);
 const stageCounts=()=>Object.fromEntries(Array.from(doc.querySelectorAll('[data-claim-status]'),button=>[button.dataset.claimStatus,Number(button.querySelector('span').textContent)]));
 const visibleRows=kind=>Array.from(doc.querySelectorAll(`[data-${kind==='claim'?'claim':'era'}-worklist]:not([hidden]) [data-${kind}-open]`),button=>button.dataset[kind+'Open']);
 const choose=value=>{const select=$('billing-all-claims');select.value=value;select.dispatchEvent(new ctx.Event('change',{bubbles:true}));};
 const refine=(key,value)=>{const input=$q(`[data-claim-filter="${key}"]`);input.value=value;input.dispatchEvent(new ctx.Event(key==='search'?'input':'change',{bubbles:true}));};
 const click=selector=>{$q(selector).click();return ctx.pending;};
 return {ctx,dom,calls,paths:()=>calls.map(([path])=>path),routes,opened,panels,$,$q,stage,stageCounts,visibleRows,choose,refine,click,
  setClaims:(rows,next=null,after=[])=>{pageClaims=rows;nextClaims=next;afterClaims=after;},
  setRemittances:(rows,next=null,after=[])=>{pageEras=rows;nextEras=next;afterEras=after;}};
}
const hasIds=(f,kind,ids)=>assert.deepEqual(f.visibleRows(kind),ids.map(id));
const waitFor=async test=>{
 for(let attempt=0;attempt<30;attempt++){
  if(test())return;
  await new Promise(resolve=>setTimeout(resolve,10));
 }
 assert.fail('The expected navigation state did not appear');
};

(async()=>{
 const f=fixture();
 f.setClaims(claims,'claims cursor',[claim(12,'accepted',{claimmd_position:{needs_correction:true}})]);
 f.setRemittances(remittances,'payments cursor',[payment(36,'posted'),payment(37,'staged')]);
 await f.ctx.showClaimsWorkspace();
 assert.deepEqual(f.stageCounts(),{action:3,send:2,wait:2,history:5});
 assert.deepEqual(Array.from(f.ctx.document.querySelectorAll('[data-claim-status]'),button=>button.firstChild.textContent.trim()),
  ['Needs action','To send','In flight','History']);
 assert.equal(f.stage('action').getAttribute('aria-pressed'),'true');
 assert.equal(f.$('nav-claims').getAttribute('aria-current'),'page');
 assert.ok(f.paths().includes(claimsBase+'?after=claims%20cursor'));
 assert.ok(!f.paths().includes(claimsBase+'/status-counts'));
 assert.ok(!f.paths().some(path=>path.startsWith(claimsBase+'/')),'worklist payment state comes from the list response');
 hasIds(f,'claim',[5,6,12]);hasIds(f,'era',[]);
 await waitFor(()=>f.$q('[data-coverage-worklist]').hidden);
 const queries=f.calls.length;
 f.stage('wait').focus();f.stage('wait').click();
 assert.equal(f.ctx.document.activeElement,f.stage('wait'));
 hasIds(f,'claim',[3,4]);
 assert.match(f.$q('[data-claim-worklist]').textContent,/Claim.MD received/);
 f.stage('history').click();hasIds(f,'claim',[7,8,9,10,11]);
 f.choose('fix');hasIds(f,'claim',[5,6,12]);
 f.choose('remittance-review');hasIds(f,'era',[30,31]);hasIds(f,'claim',[]);
 assert.equal(f.$('nav-claims').getAttribute('aria-current'),'page','remittance filters stay in Claims & remittances');
 f.choose('posted');hasIds(f,'era',[32]);
 f.choose('payments');hasIds(f,'era',[30,31,32,33,34,35]);
 assert.match(f.$q(`[data-era-open="${id(35)}"]`).closest('tr').textContent,/Status unavailable/);
 f.choose('all');hasIds(f,'claim',[1,2,3,4,5,6,7,8,9,10,11,12]);
 assert.match(f.$q(`[data-claim-open="${id(7)}"]`).closest('tr').textContent,/Payment posted/);
 assert.match(f.$q(`[data-claim-open="${id(8)}"]`).closest('tr').textContent,/Payer response received/);
 assert.match(f.$q(`[data-claim-open="${id(11)}"]`).closest('tr').textContent,/Claim status unavailable/);
 f.choose('void');hasIds(f,'claim',[10]);
 assert.equal(f.calls.length,queries,'stage changes only filter the returned records');
 assert.match(f.$q('[data-era-more]').textContent,/counts reflect loaded records/);
 f.choose('posted');
 await f.click('[data-era-next]');
 assert.ok(f.paths().includes(eraBase+'?after=payments%20cursor'));
 assert.deepEqual(f.stageCounts(),{action:3,send:2,wait:2,history:5});
 hasIds(f,'era',[32,36]);assert.equal(f.$q('[data-era-more]').hidden,true);
 assert.deepEqual(f.panels,['automation','recoupments','batch']);
 assert.ok(f.$q('[data-era-source]'));assert.ok(f.$q('[data-payment-settings]'));
 await f.ctx.showClaimsWorkspace({filter:'send'});hasIds(f,'claim',[1,2]);
 await f.ctx.showClaimsWorkspace({filter:'payments'});hasIds(f,'era',[30,31,32,33,34,35,36,37]);
 console.log('PASS action-first worklist, precise counts and states, shortcuts, older remittances, and legacy management');

 const empty=fixture({claimRows:[],remittanceRows:[payment(35,'unrecognized')]});
 empty.setRemittances([payment(35,'unrecognized')],'next',[payment(32,'posted')]);
 await empty.ctx.showClaimsWorkspace();
 assert.deepEqual(empty.stageCounts(),{action:0,send:0,wait:0,history:0});
 assert.match(empty.$q('[data-claim-worklist]').textContent,/No claims need staff action/);
 empty.choose('fix');assert.match(empty.$q('[data-claim-worklist]').textContent,/No claims need correction/);
 empty.choose('posted');assert.match(empty.$q('[data-era-worklist]').textContent,/No posted remittances in the loaded records/);
 await empty.click('[data-era-next]');hasIds(empty,'era',[32]);
 empty.choose('remittance-review');assert.match(empty.$q('[data-era-worklist]').textContent,/No remittances to review\./);
 console.log('PASS empty and unknown states, including a zero count on a partial list');

 const actions=fixture({history:true});
 await actions.ctx.showClaimsWorkspace({filter:'remittance-review'});
 await actions.click(`[data-era-open="${id(31)}"]`);
 assert.equal(actions.ctx.eraCurrent.id,id(31));
 assert.equal(actions.ctx.location.hash,`#/remittances/${id(31)}`);
 assert.deepEqual(Array.from(actions.$('era-action').querySelectorAll('option'),option=>option.value),['post','reject']);
 actions.ctx.history.back();
 await waitFor(()=>actions.ctx.location.hash==='#/claims/remittance-review'&&!actions.$('era-action'));
 assert.equal(actions.$('billing-all-claims').value,'remittance-review');
 actions.ctx.history.forward();
 await waitFor(()=>actions.$('era-action')&&actions.ctx.eraCurrent.id===id(31));
 await new Promise(resolve=>actions.ctx.requestAnimationFrame(()=>actions.ctx.requestAnimationFrame(resolve)));
 actions.choose('posted');await actions.click(`[data-era-open="${id(32)}"]`);
 assert.equal(actions.$('era-action').querySelector('option').value,'reverse');
 actions.choose('payments');await actions.click(`[data-era-open="${id(35)}"]`);
 assert.match(actions.$('claims-detail').textContent,/Payment status unavailable/);
 assert.doesNotMatch(actions.$('claims-detail').textContent,/Payment file rejected/);
 assert.equal(actions.$('era-action'),null);
 actions.stage('send').click();
 await actions.click(`[data-claim-open="${id(2)}"]`);
 assert.equal(actions.ctx.claimCurrent.id,id(2));assert.equal(actions.ctx.location.hash,`#/claims/${id(2)}`);
 assert.ok(actions.$q(`[data-opened-claim="${id(2)}"]`));
 actions.routes.set(claimsBase+'/'+id(1),()=>({claim:claims[1]}));
 await assert.rejects(actions.click(`[data-claim-open="${id(1)}"]`),/does not match the selected claim/);
 assert.ok(actions.$q(`[data-opened-claim="${id(2)}"]`));
 assert.ok(actions.calls.every(([,method])=>method==='GET'));
 const readOnly=fixture({write:false});
 await readOnly.ctx.showClaimsWorkspace({filter:'remittance-review'});
 await readOnly.click(`[data-era-open="${id(31)}"]`);
 assert.equal(readOnly.ctx.eraCurrent.id,id(31));assert.equal(readOnly.$('era-action'),null);
 assert.equal(readOnly.$q('[data-payment-settings]'),null);
 assert.ok(!readOnly.paths().includes('/api/v1/billing/remittance-sources'));
 const visit=fixture({claimRows:[claim(1,'draft',{snapshot:{account:{content:{visit_id:id(400)}}}})]});
 await visit.ctx.showClaimsWorkspace({filter:'send'});
 await visit.click(`[data-claim-open="${id(1)}"]`);
 assert.deepEqual(visit.opened,[['review',id(1)]]);
 assert.ok(visit.$q(`dialog[data-worklist-claim-dialog][open] [data-opened-claim="${id(1)}"]`));
 console.log('PASS exact claim, encounter and remittance IDs, Back and Forward, and writer-only remittance actions');

 const hold=claim(61,'submitted',{service_date:'2026-11-27',snapshot:{account:{content:{visit_id:id(461)}}},claimmd_position:{needs_correction:true,correction:{at:'2026-11-25T08:00:00Z',line:{index:0,code:'64405'},message:'NCCI - Procedure Code [64405] requires an appropriate modifier when procedure [20553] present.'}}});
 const reasons=fixture({claimRows:[hold,
  claim(71,'rejected',{worklist_return_reason:'Code 496 - Submitter not approved for electronic claim submissions on behalf of this entity.Billing Provider'}),
  claim(72,'rejected',{worklist_return_reason:'Code 25 - <img src=x> '+ 'A'.repeat(200)}),
  claim(73,'rejected'),claim(74,'adjudicated',{payer_denied:true,worklist_denial_codes:['CO-16','<img src=x>']}),
  claim(75,'accepted',{worklist_return_reason:'Old response must stay hidden'})]});
 await reasons.ctx.showClaimsWorkspace({filter:'all'});
 const rowReason=n=>reasons.$q(`[data-claim-open="${id(n)}"]`).closest('tr').querySelector('[data-claim-response-reason]');
 assert.equal(rowReason(61).textContent,'64405 needs a modifier when billed with 20553');
 assert.equal(rowReason(71).textContent,'Code 496 · Submitter not approved for this billing provider');
 assert.match(rowReason(72).textContent,/^Code 25 - <img src=x>/);
 assert.equal(rowReason(72).querySelector('img'),null);
 assert.match(rowReason(72).textContent,/…$/);
 assert(rowReason(72).textContent.length<=160);
 assert.equal(rowReason(73).textContent,'No return reason recorded');
 assert.equal(rowReason(74).textContent,'Remittance adjustment CO-16');
 assert.equal(rowReason(75),null);
 assert(!reasons.paths().some(path=>path.startsWith(claimsBase+'/')),'reasons are already in the worklist response');
 const filter=(name,value)=>{
  const select=reasons.$q(`[data-claim-filter="${name}"]`);
  select.value=value;
  select.dispatchEvent(new reasons.ctx.Event('change',{bubbles:true}));
 };
 filter('reason','enrollment');hasIds(reasons,'claim',[71]);
 filter('owner','coding');hasIds(reasons,'claim',[]);
 filter('reason','');hasIds(reasons,'claim',[61]);
 filter('owner','');filter('reason','returned');
 assert.deepEqual(Array.from(reasons.ctx.document.querySelectorAll('[data-claim-worklist] tbody [data-claim-open]'),button=>button.dataset.claimOpen).sort(),[id(72),id(73)].sort());
 const firstReturn=reasons.$q('[data-claim-worklist] tbody [data-claim-open]');
 const firstId=firstReturn.dataset.claimOpen;
 await reasons.click(`[data-claim-worklist] [data-claim-open="${firstId}"]`);
 const next=reasons.$q('[data-next-worklist-claim]');
 assert.equal(next.hidden,false,'next claim stays in the filtered queue');
 await reasons.click('[data-next-worklist-claim]');
 assert.notEqual(reasons.ctx.claimCurrent.id,firstId);
 assert.equal(reasons.$q('[data-claim-filter="reason"]').value,'returned');
 console.log('PASS compact return, hold and remittance reasons without extra requests or unescaped messages');
 const zip=claim(62,'draft',{service_date:'2026-11-21',status_at:'2026-11-27T09:00:00Z',snapshot:{account:{content:{visit_id:id(462)}}},worklist_issue:{field:'subscriber_address',part:'postal_code',message:'Policyholder ZIP code is missing'}});
 const unconfirmed=claim(63,'ready',{claim_handoff:{delivery_status:'unknown',outcome:'waiting',attempt_at:'2026-11-26T12:00:00Z'},snapshot:{account:{content:{visit_id:id(463)}}}});
 const matched=payment(64,'reconciled');
 const paidRow=claim(64,'accepted',{worklist_remittance:{id:matched.id,at:'2026-11-27T09:15:00Z',row_index:0}});
 const guided=fixture({claimRows:[zip,paidRow,unconfirmed,hold,claim(65,'submitted')],remittanceRows:[matched]});
 guided.ctx.document.body.insertAdjacentHTML('beforeend','<div id="visit-page-host"></div>');
 guided.ctx.visitOpenCurrentEncounterClaim=async ()=>{throw new Error('Worklist actions should stay in the drawer');};
 await guided.ctx.showClaimsWorkspace();
 hasIds(guided,'claim',[61,63,62]);
 assert.deepEqual(Array.from(guided.ctx.document.querySelectorAll('[data-claim-worklist] tbody tr time'),node=>node.dateTime),['2026-11-25T08:00:00Z','2026-11-26T12:00:00Z','2026-11-27T09:00:00Z','2026-11-27T09:15:00Z'],'active evidence, rather than service date, orders the queue');
 assert.equal(guided.stageCounts().wait,1);
 guided.stage('wait').click();hasIds(guided,'claim',[65]);
 for(const [row,label,opened] of [
  [hold,'Fix modifier 64405',['held',hold.id,0,'64405']],
  [zip,'Add ZIP code',['review',zip.id]],
  [unconfirmed,'Check delivery',null]
 ]){
  await guided.ctx.showClaimsWorkspace({filter:'action'});
  const button=`[data-claim-open="${row.id}"]`;
  assert.equal(guided.$q(button).textContent,label);
  const before=guided.opened.length;
  await guided.click(button);
  assert.ok(guided.$q(`dialog[data-worklist-claim-dialog][open] [data-opened-claim="${row.id}"]`));
  assert.deepEqual(guided.opened.slice(before),opened?[opened]:[]);
 }
 await guided.ctx.showClaimsWorkspace({filter:'action'});
 const remitPath=eraBase+'/'+matched.id;
 const remitLink=`[data-claim-worklist] [data-era-open="${matched.id}"]`;
 guided.routes.set(remitPath,()=>({remittance:{...matched,matches:[],document:{claims:[]}},postings:[],issues:[]}));
 await assert.rejects(guided.click(remitLink),/payment match changed/);
 guided.routes.set(remitPath,()=>({remittance:{...matched,document_hash:'synthetic-hash',matches:[{claim_id:paidRow.id,row_index:0,claim_version:2,account_version:2,writeoff_adjustments:[]}],document:{claims:[{control_number:paidRow.control_number,patient_name:'Synthetic Patient',paid_cents:2000,charged_cents:10000,patient_responsibility_cents:0,adjustments:[],services:[]}],total_paid_cents:2000,payment_date:'2026-11-27',payer_code:'SYN',currency:'USD'}},postings:[],issues:[]}));
 await guided.click(remitLink);
 assert.equal(guided.ctx.eraCurrent.id,matched.id);
 assert.equal(guided.ctx.document.activeElement.dataset.row,'0');
 assert(guided.calls.every(([,method])=>method==='GET'),'the worklist opens decisions without carrying them out');
 console.log('PASS exact worklist actions, evidence age, and matched payment focus');

 const recovery={claim_id:id(66),account_id:id(266),encounter_id:id(466),version:4,account_version:9};
 const corrected=claim(66,'void',{version:4,visit_id:recovery.encounter_id,snapshot:{account:{content:{visit_id:recovery.encounter_id}}},canceled_claim_recovery:recovery});
 const older=claim(67,'void',{version:3,visit_id:recovery.encounter_id,account_id:recovery.account_id,snapshot:corrected.snapshot});
 const canceled=fixture({claimRows:[older,corrected]});
 canceled.ctx.visitResubmitFromWorklist=async data=>canceled.opened.push(['resubmit',JSON.parse(JSON.stringify(data))]);
 await canceled.ctx.showClaimsWorkspace();
 assert.equal(canceled.stageCounts().action,1);
 assert.equal(canceled.stageCounts().send,0,'a canceled claim is not a draft ready for delivery');
 hasIds(canceled,'claim',[66]);
 const resubmit=`[data-claim-open="${corrected.id}"]`;
 assert.equal(canceled.$q(resubmit).textContent,'Resubmit claim');
 assert.match(canceled.$q(resubmit).closest('tr').textContent,/Canceled before sending/);
 const inactive=`[data-claim-open="${older.id}"]`;
 canceled.choose('void');
 assert.equal(canceled.$q(inactive).textContent,'Review cancellation');
 assert.equal(canceled.$q(inactive).hasAttribute('data-claim-visit'),false,'older void opens history directly');
 await canceled.click(inactive);
 assert.deepEqual(canceled.opened,[]);
 assert.equal(canceled.ctx.claimCurrent.id,older.id);
 assert.match(canceled.ctx.claimPrimaryActionMarkup(corrected,{canceled_claim_recovery:recovery}),/data-claim-intent="resubmit"[^>]*>Resubmit claim/);
 assert.doesNotMatch(canceled.ctx.claimPrimaryActionMarkup(older,{tracking:{submissions:[{status:'prepared',id:id(300)}]}}),/Resubmit claim|data-claim-existing-submission/);
 await canceled.click(resubmit);
 assert.deepEqual(canceled.opened,[[corrected.patient_id,recovery.encounter_id],['resubmit',recovery]],'skip the patient directory and select the linked visit directly');
 canceled.opened.length=0;
 const changed={...recovery,account_version:10};
 canceled.routes.set(claimsBase+'/'+corrected.id,()=>({claim:corrected,canceled_claim_recovery:changed}));
 await assert.rejects(canceled.click(resubmit),/posted charges changed/);
 assert.deepEqual(canceled.opened,[],'a stale recovery link cannot open or prepare a different account version');
 assert(canceled.calls.every(([,method])=>method==='GET'));
 console.log('PASS canceled recovery opens the exact corrected encounter while older voids stay in history');

 const coverageRow={account_id:id(201),account_version:5,patient_id:id(101),patient_name:'Synthetic Patient',visit_id:id(401),
  encounter_number:12,service_date:'2026-11-19',total_cents:47500,patient_paid_cents:2500,patient_owes_now_cents:45000,
  choices:[{id:id(75),payer_name:'Synthetic Primary Payer'}],state:'apply_coverage'};
 const blockedCoverage={...coverageRow,account_id:id(202),visit_id:id(402),encounter_number:13,
  blocker_code:'pending_payment',blocked_reason:'Resolve the pending card payment before applying insurance.'};
 const preparedCoverage={...coverageRow,account_id:id(203),visit_id:id(403),encounter_number:14,state:'prepare_claim',patient_owes_now_cents:0};
 const coverage=fixture({claimRows:[claim(1,'draft')],remittanceRows:[],history:true});
 const queueResult={can_apply_coverage:true,can_prepare_claim:true};
 coverage.routes.set(coverageBase,()=>({...queueResult,items:[coverageRow],next_cursor:'next coverage'}));
 coverage.routes.set(coverageBase+'?after=next%20coverage',()=>({items:[blockedCoverage,preparedCoverage]}));
 coverage.ctx.workspace={};
 let latestAccountVersion=5;
 coverage.ctx.selectPatient=async (patient,visit,current)=>{
  if(!current())return;
  coverage.opened.push([patient,visit]);
  coverage.ctx.selected=patient;coverage.ctx.activeVisit={id:visit};
  coverage.ctx.chartSection='visits';coverage.ctx.encounterSection='charges';
  coverage.$('clinical-workspace').hidden=false;coverage.$('tools').hidden=true;
  const row=[coverageRow,blockedCoverage,preparedCoverage].find(item=>item.visit_id===visit);
  coverage.ctx.workspace={billing:{accounts:[{id:row.account_id,version:latestAccountVersion,status:'posted',content:{visit_id:visit}}]}};
 };
 coverage.ctx.openEncounterCoverageWorklistAction=async (...args)=>coverage.opened.push(args);
 coverage.ctx.invoiceTabSet=tab=>coverage.opened.push([tab]);
 await coverage.ctx.showClaimsWorkspace();
 assert.equal(coverage.stageCounts().action,3);
 assert.equal(coverage.stageCounts().send,1,'a charge account does not count as a claim awaiting send');
 const apply=`[data-coverage-worklist-account="${coverageRow.account_id}"]`;
 const blocked=`[data-coverage-worklist-account="${blockedCoverage.account_id}"]`;
 const prepare=`[data-coverage-worklist-account="${preparedCoverage.account_id}"]`;
 const amountCells=selector=>Array.from(coverage.$q(selector).closest('tr').querySelectorAll('dl div'),item=>[item.querySelector('dt').textContent,item.querySelector('dd').textContent]);
 assert.deepEqual(amountCells(apply),[['Posted charges','$475.00'],['Patient paid','$25.00'],['Patient balance','Review insurance first']]);
 assert.deepEqual(amountCells(prepare),[['Posted charges','$475.00'],['Patient paid','$25.00'],['Patient balance','$0.00']]);
 assert.match(coverage.$q(apply).closest('tr').textContent,/ENC-0012 · Nov 19, 2026/);
 assert.equal(coverage.$q(apply).textContent,'Apply insurance and review claim');
 assert.equal(coverage.$q(blocked).textContent,'Review payments');
 assert.match(coverage.$q(blocked).closest('tr').textContent,/Resolve the pending card payment/);
 assert.equal(coverage.$q(prepare).textContent,'Finish claim');
 coverage.stage('send').click();assert.equal(coverage.$q('[data-coverage-worklist]').hidden,true);
 coverage.stage('action').click();assert.equal(coverage.$q('[data-coverage-worklist]').hidden,false);
 await coverage.click(apply);
 assert.deepEqual(coverage.opened.splice(0),[[coverageRow.patient_id,coverageRow.visit_id],['charges'],[coverageRow.account_id,'apply_coverage',coverageRow.account_version]]);
 assert.equal(coverage.ctx.location.hash,`#/patients/${coverageRow.patient_id}/encounter/${coverageRow.visit_id}/charges`);
 coverage.ctx.history.back();
 await waitFor(()=>coverage.ctx.location.hash==='#/claims'&&!coverage.$('tools').hidden&&coverage.stage('action').getAttribute('aria-pressed')==='true');
 await new Promise(resolve=>coverage.ctx.requestAnimationFrame(()=>coverage.ctx.requestAnimationFrame(resolve)));
 await coverage.click(blocked);
 assert.deepEqual(coverage.opened.splice(0),[[blockedCoverage.patient_id,blockedCoverage.visit_id],['charges'],['payments']]);
 await coverage.ctx.showClaimsWorkspace({filter:'action'});
 await coverage.click(prepare);
 assert.deepEqual(coverage.opened.splice(0),[[preparedCoverage.patient_id,preparedCoverage.visit_id],['charges'],[preparedCoverage.account_id,'prepare_claim',preparedCoverage.account_version]]);
 coverage.routes.set(coverageBase+'?after=next%20coverage',()=>({items:[blockedCoverage]}));
 coverage.ctx.history.back();
 await waitFor(()=>coverage.ctx.location.hash==='#/claims'&&!coverage.$('tools').hidden&&!coverage.$q(prepare));
 await new Promise(resolve=>coverage.ctx.requestAnimationFrame(()=>coverage.ctx.requestAnimationFrame(resolve)));
 latestAccountVersion++;
 await assert.rejects(coverage.click(apply),/posted charges changed/);
 assert(!coverage.opened.some(([,action])=>action==='apply_coverage'),'a stale account can never launch an apply or prepare action');
 assert(coverage.calls.every(([,method])=>method==='GET'),'row actions hand off to the encounter and do not submit claims');
 coverage.routes.set(coverageBase,()=>{throw new Error('Service unavailable');});
 await coverage.ctx.showClaimsWorkspace({filter:'action'});
 assert.match(coverage.$q('[data-coverage-worklist]').textContent,/Could not check for insurance added after posting/);
 assert.equal(coverage.stageCounts().action,0);hasIds(coverage,'claim',[]);
 coverage.routes.set(coverageBase,()=>({items:[coverageRow],can_apply_coverage:true,can_prepare_claim:false}));
 await coverage.click('[data-refresh-coverage-worklist]');
 assert.equal(coverage.$q(apply).textContent,'Apply insurance');
 assert.equal(coverage.stageCounts().action,1);
 coverage.ctx.workspaceResourceAllowed=resource=>resource!=='clinical';
 await coverage.ctx.claimsAutoRefreshLoad();
 assert.equal(coverage.$q(apply),null,'view-only chart restrictions apply to queue navigation');
 const slowCoverage=fixture({claimRows:[claim(1,'draft')],remittanceRows:[]});
 let resolveCoverage;
 slowCoverage.routes.set(coverageBase,()=>new Promise(resolve=>{resolveCoverage=resolve;}));
 await slowCoverage.ctx.showClaimsWorkspace();
 hasIds(slowCoverage,'claim',[]);
 assert.match(slowCoverage.$q('[data-coverage-worklist]').textContent,/Checking posted charges/);
 resolveCoverage({items:[coverageRow],...queueResult});
 await waitFor(()=>slowCoverage.$q(apply));
 assert.equal(slowCoverage.$q(apply).textContent,'Apply insurance and review claim');
 console.log('PASS coverage worklist totals, granular actions, retry, access and independent loading');

 const refresh=fixture();
 refresh.setRemittances([payment(30,'staged')],'older',[payment(36,'posted')]);
 await refresh.ctx.showClaimsWorkspace({filter:'posted'});
 await refresh.click('[data-era-next]');
 const detail=refresh.$('claims-detail');
 detail.innerHTML='<form id="claim-editor-form"><textarea>Unsaved correction</textarea></form>';
 const editor=detail.querySelector('form'),data=detail.querySelector('textarea');
 refresh.setRemittances([payment(30,'posted')],'older',[payment(36,'posted')]);
 refresh.setClaims([claim(45,'submitted',{claimmd_position:{needs_correction:true}})]);
 const from=refresh.paths().length;
 await refresh.ctx.claimsAutoRefreshLoad();
 assert.deepEqual(refresh.paths().slice(from),[claimsBase,eraBase,coverageBase,eraBase+'?after=older']);
 hasIds(refresh,'era',[30,36]);assert.equal(refresh.stageCounts().action,1);
 assert.equal(refresh.$('claims-detail'),detail);assert.equal(detail.querySelector('form'),editor);
 assert.equal(data.value,'Unsaved correction');
 let resolveStale;
 refresh.routes.set(eraBase,()=>new Promise(resolve=>{resolveStale=resolve;}));
 const staleRefresh=refresh.ctx.claimsAutoRefreshLoad();
 refresh.ctx.me={user_id:'new-staff',tenant_id:'another-tenant',role:'owner'};
 refresh.routes.delete(eraBase);
 refresh.setClaims([claim(50,'draft')]);
 refresh.setRemittances([payment(51,'staged')],'tenant-owned-cursor',[payment(52,'staged')]);
 await refresh.ctx.showClaimsWorkspace();
 resolveStale({items:[payment(99,'posted')],next_cursor:null});
 await staleRefresh;
 assert.equal(refresh.stage('action').getAttribute('aria-pressed'),'true');
 hasIds(refresh,'claim',[]);assert.equal(refresh.stageCounts().send,1);
 refresh.choose('remittance-review');hasIds(refresh,'era',[51]);
 console.log('PASS quiet refresh preserves details, loaded pages, and session isolation');

 const sameAccount={patient_id:id(180),account_id:id(280),patient_name:'Synthetic García, Avery',encounter_number:42,payer_id:id(90)};
 const returned=claim(80,'rejected',{...sameAccount,coverage_priority:'primary',worklist_return_reason:'Earlier billing NPI return'});
 const delivered=claim(81,'submitted',{...sameAccount,parent_id:returned.id,coverage_priority:'primary',payer_id:id(91),payer_name:'Synthetic Local Blue',total_cents:47300,service_date:'2026-11-12',created_at:'2026-11-13',claimmd_position:{acknowledged:true}});
 const secondary=claim(82,'ready',{...sameAccount,parent_id:delivered.id,coordination_primary_claim_id:delivered.id,payer_id:id(92),payer_name:'Synthetic Secondary'});
 const siblingDraft=claim(85,'draft',{...sameAccount,parent_id:returned.id,coverage_priority:'primary',created_at:'2026-11-16'});
 const needsCorrection=claim(86,'rejected',{worklist_return_reason:'Incomplete billing address'});
 const canceledCorrection=claim(87,'void',{patient_id:needsCorrection.patient_id,account_id:needsCorrection.account_id,parent_id:needsCorrection.id});
 const canceledOriginal=claim(88,'void');
 const copied=claim(89,'draft',{patient_id:canceledOriginal.patient_id,account_id:canceledOriginal.account_id,copied_from_claim_id:canceledOriginal.id});
 const unlinked=claim(90,'ready',{...sameAccount,total_cents:5000,service_date:'2026-11-10'});
 const lineage=fixture({history:true});
 lineage.setClaims([returned,secondary,siblingDraft,needsCorrection,canceledCorrection,canceledOriginal],'lineage cursor',[delivered,copied,unlinked]);
 await lineage.ctx.showClaimsWorkspace();
 assert.deepEqual(lineage.stageCounts(),{action:1,send:3,wait:1,history:4},'old return/copy and unresolved sibling are history, secondary and unrelated are active');
 hasIds(lineage,'claim',[86]);
 assert.equal(lineage.ctx.claimWorklistActive(returned).id,delivered.id);
 assert.deepEqual(Array.from(lineage.ctx.claimWorklistAttempts(delivered),row=>row.id),[siblingDraft.id,returned.id]);
 assert.equal(lineage.ctx.claimWorklistActive(secondary).id,secondary.id);
 assert.equal(lineage.ctx.claimWorklistActive(canceledCorrection).id,needsCorrection.id);
 assert.equal(lineage.ctx.claimWorklistActive(canceledOriginal).id,copied.id);
 lineage.stage('history').click();
 assert.equal(lineage.ctx.location.hash,'#/claims/history');
 const oldRow=lineage.$q(`[data-claim-open="${returned.id}"]`);
 assert.equal(oldRow.dataset.claimIntent,'history');
 assert.doesNotMatch(oldRow.textContent,/resend|fix/i);
 assert.match(oldRow.closest('tr').textContent,/Earlier billing NPI return/);
 lineage.stage('wait').click();
 lineage.refine('search','SYN-80');hasIds(lineage,'claim',[81]);
 assert.match(lineage.$q('[data-claim-worklist]').textContent,/Waiting for Synthetic Local Blue/);
 lineage.refine('search','Garcia ENC0042');hasIds(lineage,'claim',[81]);
 lineage.refine('payer',id(92));hasIds(lineage,'claim',[]);
 assert.deepEqual(lineage.stageCounts(),{action:0,send:1,wait:0,history:0});
 lineage.$q('[data-clear-claim-filters]').click();
 lineage.choose('all');lineage.refine('amount_min','45');lineage.refine('service_from','2026-11-10');
 lineage.refine('sort','amount_desc');hasIds(lineage,'claim',[81,90]);
 lineage.refine('sort','amount_asc');hasIds(lineage,'claim',[90,81]);
 lineage.refine('amount_max','100');hasIds(lineage,'claim',[90]);
 assert(lineage.calls.every(([,method])=>method==='GET'));
 console.log('PASS claim lineage across pages, independent secondary and unrelated claims, canceled fallback, and complete queue filters');

 {
 const originalJob={id:id(94),submission_id:id(95),status:'unknown',version:4,claim_md:true,route_key:'synthetic-claim-md'};
 const recoveryClaim=claim(93,'ready',{version:2,claim_handoff:{outcome:'waiting',delivery_status:'unknown'}});
 const receiptFlow=fixture({claimRows:[recoveryClaim]});
 receiptFlow.ctx.ediBase='/api/v1/billing';
 for(const file of ['delivery.js','claimmd-native.js'])vm.runInContext(fs.readFileSync(`web/${file}`,'utf8'),receiptFlow.ctx);
 receiptFlow.ctx.loadClaimMdConnection=async()=>({connected:true});
 receiptFlow.ctx.claimMdClaimLifecycle=()=>'';
 receiptFlow.ctx.startClaimMdTracking=()=>{};
 receiptFlow.ctx.claimScreenMarkup=(row,detail)=>`<section class="billing-account-detail" data-opened-claim="${row.id}">${receiptFlow.ctx.claimPrimaryActionMarkup(row,detail,{issues:[],inDrawer:true})}</section>`;
 const detail=()=>({claim:recoveryClaim,tracking:{submissions:[{id:originalJob.submission_id,status:originalJob.status==='unknown'?'prepared':'delivered',delivery_job:originalJob}]}});
 receiptFlow.routes.set(`${claimsBase}/${recoveryClaim.id}`,detail);
 const jobPath=`/api/v1/billing/delivery/jobs/${originalJob.id}`;
 receiptFlow.routes.set(jobPath,()=>({adapter:'claim_md',job:{...originalJob}}));
 const checked=[];
 receiptFlow.routes.set(`${jobPath}/claimmd-receipt/check`,(method,body)=>{
  assert.equal(method,'POST');checked.push(body);
  return {outcome:{111:'needs_review',222:'not_found',333:'matched'}[body.reference]};
 });
 const records=[];
 receiptFlow.routes.set(`${jobPath}/actions`,(method,body,version)=>{
  assert.equal(method,'POST');assert.equal(version,4);records.push(body);
  originalJob.status='delivered';originalJob.receipt_reference='claimmd-file:333';
  recoveryClaim.status='submitted';recoveryClaim.claim_handoff={outcome:'delivered',delivery_status:'delivered'};
  throw new Error('Simulated loss of the response after recording');
 });
 await receiptFlow.ctx.showClaimsWorkspace();
 assert.match(receiptFlow.$q('[data-claim-worklist] [data-claim-open]').textContent,/Check delivery/);
 await receiptFlow.click(`[data-claim-worklist] [data-claim-open="${recoveryClaim.id}"]`);
 const receiptForm=receiptFlow.$q('[data-claimmd-receipt-review]');
 assert.ok(receiptForm.closest(`[data-opened-claim="${recoveryClaim.id}"]`));
 const receiptInput=receiptForm.elements.reference,submit=receiptForm.querySelector('button[type="submit"]');
 const enter=value=>{receiptInput.value=value;receiptInput.dispatchEvent(new receiptFlow.ctx.Event('input',{bubbles:true}));};
 const submitReceipt=async()=>{receiptForm.dispatchEvent(new receiptFlow.ctx.Event('submit',{bubbles:true,cancelable:true}));await receiptFlow.ctx.pending;};
 enter('111');await submitReceipt();assert.match(receiptForm.textContent,/could not be matched safely/);assert.equal(submit.textContent,'Check receipt');
 enter('222');await submitReceipt();assert.equal(submit.disabled,true);assert.equal(receiptForm.querySelector('[data-receipt-manual]').hidden,false);assert.equal(records.length,0);
 enter('333');
 vm.runInContext('updateClaimStatusSurfaces(claimCurrent,claimContextSnapshot(),claimDetailCache(claimCurrent))',receiptFlow.ctx);
 assert.ok(receiptForm.isConnected);assert.equal(receiptInput.value,'333');
 await submitReceipt();assert.match(receiptForm.textContent,/Matched this receipt/);
 assert.equal(records.length,0);await submitReceipt();
 assert.deepEqual(checked.map(body=>body.reference),['111','222','333']);
 assert.equal(records.length,1);assert.equal(records[0].reference,'333');assert.equal(records[0].action,'confirmed_received');
 assert.equal(records[0].staff_verified_receipt,undefined);
 assert.equal(receiptFlow.$q('[data-claimmd-receipt-review]'),null);
 assert.ok(receiptFlow.$q(`[data-opened-claim="${recoveryClaim.id}"]`));
 assert(!receiptFlow.paths().some(path=>path.endsWith('/837p')||path.endsWith('/delivery')));
 console.log('PASS Check delivery matches the original Claim.MD receipt in the same claim drawer');
 receiptFlow.dom.window.close();
 }

 {
 const original=claim(120,'void',{version:7,claimmd_deletion_reconciled:true});
 const draft=claim(121,'draft',{version:1,parent_id:original.id,patient_id:original.patient_id,account_id:original.account_id});
 const path=`${claimsBase}/${original.id}/claimmd-correction/prepare-original`;
 const home={payer_name:'Synthetic home payer',payer_code:'00200'},local={payer_name:'Synthetic Local Blue',payer_code:'22099'};
 const review={claim_version:7,service_date:'2026-11-01',clinic_billing_npi:'1234567893',review_token:'a'.repeat(64),
  lines:[{index:0,code:'64405',modifiers:['50']},{index:1,code:'20553',modifiers:[]}],
  patient_control:{source:'mrn',value:'SYN-MRN-120'}};
 const savedLocal={effective:'local_blue',selectable:['home','local_blue'],requires_choice:false,home,local_blue:local};
 const fixedLocal={...savedLocal,selectable:['local_blue']};
 const undecided={...savedLocal,effective:null,requires_choice:true};
 async function recoveryFixture(routing,patientControl=review.patient_control){
  const f=fixture({claimRows:[original],modifierPicker:true});
  const posted=[];
  f.routes.set(path,(method,body,version)=>{
   if(method==='GET')return {...review,route_selection:routing,patient_control:patientControl};
   assert.equal(version,original.version);
   posted.push(JSON.parse(JSON.stringify(body)));
   f.setClaims([original,draft]);
   return {claim_id:draft.id,claim_version:draft.version,status:'draft'};
  });
  await f.ctx.showClaimsWorkspace();
  await f.click(`[data-claim-open="${original.id}"]`);
  const form=f.$q('[data-claimmd-prepare-form]');
  assert.ok(form);
  assert.equal(form.querySelector('input[type="checkbox"]'),null);
  assert.match(form.textContent,/Clinic billing NPI\s*1234567893/);
  assert.ok([...form.querySelectorAll('[name="modifiers"]')].every(input=>input.type==='hidden'));
  form.elements.recovery_reason.value='Synthetic recovery review';
  const submit=()=>form.dispatchEvent(new f.ctx.Event('submit',{bubbles:true,cancelable:true}));
  return {f,form,posted,submit};
 }
 const {f:focused,form,posted,submit}=await recoveryFixture(savedLocal);
 assert.equal(form.elements.payer_route.value,'local_blue','keep the independently known destination');
 assert.match(form.textContent,/SYN-MRN-120 \(patient MRN\)/);
 const firstLine=form.querySelector('[data-claimmd-modifier-line="0"]');
 const secondLine=form.querySelector('[data-claimmd-modifier-line="1"]');
 const changeNote=form.querySelector('[data-claimmd-modifier-changes]');
 const prepare=form.querySelector('button[type="submit"]');
 assert.equal(changeNote.hidden,true);
 assert.equal(prepare.textContent,'Review & prepare draft');
 const search=firstLine.querySelector('[data-claim-modifier-search]');
 const query=value=>{search.value=value;search.dispatchEvent(new focused.ctx.Event('input',{bubbles:true}));};
 const find=value=>[...firstLine.querySelectorAll('[role="option"]')].find(option=>option.querySelector('b').textContent===value);
 search.focus();
 assert.ok(firstLine.querySelectorAll('[role="option"]').length>12,'the entire shared catalog is available');
 query('separate structure');
 assert.match(find('XS').textContent,/Separate structure/);
 assert.equal(firstLine.querySelectorAll('[role="option"]').length,1);
 query('XS');
 search.blur();
 assert.equal(firstLine.querySelector('[name="modifiers"]').value,'50','unselected search is not a modifier edit');
 search.focus();find('XS').click();
 assert.equal(firstLine.querySelector('[name="modifiers"]').value,'50 XS');
 assert.match(changeNote.textContent,/Line 1 50 → 50 XS/);
 assert.equal(prepare.textContent,'Confirm changes & prepare draft');
 assert.equal(secondLine.querySelector('[name="modifiers"]').value,'');
 firstLine.querySelector('[data-modifier-toggle="XS"]').click();
 assert.equal(changeNote.hidden,true,'returning to the saved order clears the note');
 search.focus();query('XS');find('XS').click();
 assert.equal(posted.length,0,'the picker and route controls make no write');
 submit();
 assert.equal(posted.length,1);
 assert.equal(posted[0].use_mrn,undefined,'the server applies the reviewed MRN default');
 assert.equal(posted[0].use_local_blue,true);
 assert.equal(posted[0].route_reviewed,true);
 assert.equal(posted[0].review_token,review.review_token);
 assert.deepEqual(posted[0].modifiers,[{index:0,modifiers:['50','XS']},{index:1,modifiers:[]}]);
 await new Promise(resolve=>setTimeout(resolve,0));
 assert.ok(focused.$q(`[data-opened-claim="${draft.id}"]`));
 assert.ok(!focused.paths().some(route=>route.endsWith('/837p')||route.endsWith('/delivery')));
 focused.dom.window.close();

 const explicit=await recoveryFixture(undecided,{source:'generated_native'});
 assert.equal(explicit.form.elements.payer_route.value,'','an available alternative is not a saved decision');
 assert.match(explicit.form.textContent,/SunCharts claim number \(no usable MRN\)/);
 explicit.submit();assert.equal(explicit.posted.length,0);
 explicit.form.elements.payer_route.value='home';
 explicit.submit();assert.equal(explicit.posted[0].use_local_blue,false);
 explicit.f.dom.window.close();

 const fixed=await recoveryFixture(fixedLocal);
 assert.equal(fixed.form.elements.payer_route,undefined,'a single confirmed destination needs no control');
 assert.match(fixed.form.textContent,/Synthetic Local Blue · 22099/);
 fixed.submit();assert.equal(fixed.posted[0].use_local_blue,undefined);
 fixed.f.dom.window.close();
 console.log('PASS deleted claim recovery shows confirmed billing details and selects ordered catalog modifiers without sending');
 }

 for(const item of [f,empty,actions,readOnly,visit,guided,canceled,coverage,slowCoverage,refresh,lineage])item.dom.window.close();
})().catch(error=>{console.error(error);process.exitCode=1;});

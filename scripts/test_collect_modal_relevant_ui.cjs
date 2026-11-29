// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {JSDOM}=require('jsdom');
const root=path.resolve(__dirname,'..');
const source=fs.readFileSync(path.join(root,'web/patient-revenue.js'),'utf8');
const sharedSheets=fs.readFileSync(path.join(root,'web/claims.js'),'utf8');
const sheetSource=sharedSheets.slice(sharedSheets.indexOf('function sheetOpen('),sharedSheets.indexOf('// Extra detail on an encounter'));
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const wait=()=>new Promise(resolve=>setImmediate(resolve));

function fixture({due=6500,draft=false,available=true,operations=[]}={}){
 const dom=new JSDOM('<main><section id="visit-billing-collect" hidden><section id="encounter-hosted-copay" data-appointment="appt"></section><div id="encounter-hosted-copay-reader"></div></section><div id="insurance-hosted-copay-reader"></div></main>',{runScripts:'outside-only',url:'https://synthetic.example/'});
 const w=dom.window,d=w.document,ctx=dom.getInternalVMContext(),calls=[],notices=[];
 const patient={id:'patient',given_name:'Synthetic',family_name:'Patient'};
 const appointment={id:'appt',patient_id:patient.id,status:'checked_in',title:'Synthetic visit',starts_at:'2026-11-11T14:00:00Z',timezone:'UTC'};
 const visit={id:'visit',appointment_id:appointment.id,status:draft?'in_progress':'signed',version:1};
 const account={id:'account',status:draft?'draft':'posted',version:1,content:{visit_id:visit.id,lines:[]}};
 const coverage={id:'coverage',content:{priority:'primary',status:'active',effective_date:'2026-01-01',copay_cents:2500}};
 const summary={patient_id:patient.id,visit,account,patient:{copay_cents:2500,copay_due_cents:draft?due:0,copay_paid_cents:draft?0:2500,owes_now_cents:draft?0:due,unapplied_cents:0},receipts:[],insurance:{insured:true}};
 const find=selector=>d.querySelector(selector);
 w.HTMLElement.prototype.scrollIntoView=function(){};
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
 Object.assign(ctx,{
  me:{role:'owner'},selected:patient.id,chartSection:'visits',encounterSection:'charges',activeVisit:visit,
  workspace:{patient,appointments:[appointment],visits:[visit],billing:{accounts:[account],entries:[],copays:[],coverages:[coverage]}},
  $:id=>d.getElementById(id),esc,date:String,human:String,displayStatus:String,
  money:n=>`$${(n/100).toFixed(2)}`,dollars:n=>(n/100).toFixed(2),cents:s=>Math.round(Number(s)*100),
  billingCan:()=>true,invoicePaymentMethod:String,encounterNumberText:()=>'ENC-0007',
  notice:message=>notices.push(message),run:action=>{ctx.pending=Promise.resolve().then(action);return ctx.pending;},
  api:async(...args)=>{
   calls.push(args);
   if(args[0].endsWith('/billing/encounters'))return {items:[{appointment_id:'past',owes_now_cents:2500}]};
   return {items:operations,availability:{available,livemode:false}};
  },
  readersForPayment:async()=>[{id:'reader-1',name:'Front desk reader',online:true}],
  savedCardsForCharge:async()=>({cards:[{brand:'Visa',last4:'4242',setup_id:'set-1',charge_later:true}],inPerson:0}),
  readerChoiceMarkup:readers=>`<input type="hidden" name="reader" value="${readers[0].id}">`,
  savedCardChoiceMarkup:found=>`<input type="hidden" name="card" value="${found.cards[0].setup_id}">`,
  stopReaderPayment(){},flashUpdated(){},testPaymentLabel:()=>'Test payment',
  matchMedia:()=>({matches:true})
 });
 vm.runInContext(sheetSource,ctx);
 vm.runInContext(source,ctx);
 vm.runInContext(`encounterRevenueState={patient:selected,identity:me,visit:"visit",account:"account",version:1,data:{summary:${JSON.stringify(summary)}}};`,ctx);
 return {
  w,ctx,find,calls,notices,close:()=>w.close(),
  async open(){assert.equal(ctx.openCollectModal(),true);await wait();return find('dialog');},
  async method(key){find(`[data-collect-method="${key}"]`).click();await wait();return find('[data-collect-holder]');},
 };
}

(async()=>{
 const active=fixture();
 try{
  const dialog=await active.open();
  assert.equal(dialog.querySelector('h3').textContent,'Take payment');
  assert.equal(dialog.dataset.method,'cash','opening the sheet starts with a usable default even when card options are available');
  assert.equal(dialog.querySelector('[name=amount]').value,'65.00');
  assert.equal(dialog.querySelectorAll('form input:not([type=hidden])').length,1);
  assert.equal(dialog.querySelector('[data-collect-target]'),null);
  assert.equal(dialog.querySelector('[data-collect-submit]').textContent,'Record $65.00 cash');
  const disclosure=dialog.querySelector('[data-collect-past-balances]');
  assert.equal(disclosure.open,false);
  const prior=disclosure.querySelector('[data-collect-encounter=past]');
  assert.equal(prior.checked,false);
  disclosure.open=true;prior.click();await wait();
  assert.equal(dialog.querySelector('[data-collect-past-balances]').open,true);
  assert.equal(dialog.querySelector('[name=amount]').value,'90.00');
  assert.equal(dialog.querySelectorAll('form [name=amount]').length,1);
  assert.equal(dialog.querySelector('.collect-test-badge').textContent,'Test mode');
  assert.deepEqual(active.notices,[]);
  assert.equal(active.calls.some(call=>call[1]==='POST'),false);
 }finally{active.close();}

 const withoutAppointment=fixture();
 try{
  const f=withoutAppointment;
  const account={...f.ctx.workspace.billing.accounts[0],patient_id:'patient',content:{visit_id:'visit',service_date:'2026-11-11',lines:[]}};
  f.ctx.workspace.appointments=[];
  f.ctx.workspace.billing.accounts=[account];
  f.w.document.querySelector('main').insertAdjacentHTML('beforeend','<section id="visit-page-host"><div data-step-payment><button type="button" data-open-encounter-payment-history>Payment history</button></div></section>');
  let historyOpened=false;
  f.find('[data-open-encounter-payment-history]').onclick=()=>{historyOpened=true;};
  f.ctx.visitBillingDate=String;
  f.ctx.renderEncounterRevenue=()=>{};
  f.ctx.loadEncounterRevenueStatus=async()=>{};
  f.ctx.api=async(...args)=>{
   f.calls.push(args);
   if(args[1]==='POST')return {id:'ledger-entry',account:{...account,version:2}};
   return {...f.ctx.workspace.billing,accounts:[{...account,version:2}]};
  };
  f.ctx.openVisitCollect();
  const dialog=f.find('dialog'),form=dialog.querySelector('[data-encounter-balance-payment]');
  assert.match(dialog.textContent,/ENC-0007/);
  assert.equal(form.elements.amount.value,'65.00');
  assert.deepEqual(f.calls,[],'opening the exact visit balance makes no payment or statement call');
  form.elements.amount.value='65.01';
  form.querySelector('button').click();await wait();
  assert.deepEqual(f.calls,[],'an amount above current patient responsibility cannot be recorded');
  form.elements.amount.value='65.00';
  form.querySelector('button').click();await wait();
  const [path,method,body,version]=f.calls[0];
  assert.equal(path,'/api/v1/patients/patient/billing/accounts/account/entries');
  assert.equal(method,'POST');
  assert.equal(version,1);
  assert.equal(body.reviewed_patient_balance_cents,6500);
  assert.equal(body.amount_cents,6500);
  assert.match(dialog.textContent,/\$65\.00 payment recorded/);
  dialog.querySelector('[data-recorded-payment-history]').click();
  assert.ok(historyOpened,'opens the same scoped Payment history for the existing ledger entry');
  assert.equal(f.calls.filter(call=>call[1]==='POST').length,1);
  assert.equal(f.ctx.activeVisit.id,'visit');
 }finally{withoutAppointment.close();}

 for(const draft of [false,true]){
  const f=fixture({due:draft?2500:6500,draft});
  try{
   await f.open();
   for(const [key,id,button] of [
    ['reader','reader-copay-form','Take payment'],
    ['saved','saved-card-copay-form','Charge card on file'],
    ['link','hosted-copay-form','Prepare secure card checkout'],
   ]){
    const holder=await f.method(key),form=holder.querySelector('#'+id);
    assert.ok(form,holder.innerHTML);
    assert.equal(form.querySelector('[name=amount]').value,draft?'25.00':'65.00');
    assert.match(form.querySelector('[name=amount]').closest('label').textContent,draft?/Copay amount/:/^Amount \(USD\)$/);
    assert.equal(form.querySelector('[type=submit]').textContent,button);
    assert.equal(f.find('dialog').querySelectorAll('form [name=amount]').length,1);
   }
   assert.equal(f.calls.some(call=>call[1]==='POST'),false,'choosing a tender never records or charges a payment');
  }finally{f.close();}
 }

 const saved=fixture();
 try{
  const requests=[];
  let release;
  const response=new Promise(resolve=>{release=resolve;});
  saved.ctx.createSavedCardCopay=async(state,body,panel)=>{
   requests.push({patient:state.patient,appointment:state.appointment,body,panel});
   await response;
  };
  const dialog=await saved.open();
  await saved.method('saved');
  const form=dialog.querySelector('#saved-card-copay-form'),charge=form.querySelector('[type=submit]');
  assert.equal(charge.textContent,'Charge card on file');
  assert.equal(requests.length,0);
  charge.click();await wait();
  assert.ok(charge.disabled,'the charge stays disabled until its response');
  form.dispatchEvent(new saved.w.Event('submit',{bubbles:true,cancelable:true}));
  await wait();
  assert.equal(requests.length,1);
  assert.equal(requests[0].appointment,'appt');
  assert.equal(requests[0].patient,'patient');
  assert.equal(requests[0].body.amount_cents,6500);
  assert.equal(requests[0].body.saved_card_setup_id,'set-1');
  assert.ok(requests[0].body.request_id);
  assert.ok(requests[0].body.payment_group_id);
  assert.equal(requests[0].panel,'encounter-hosted-copay');
  assert.equal(dialog.querySelector('#saved-card-copay-confirm'),null);
  release();await wait();
  saved.ctx.activeVisit={id:'other-visit',appointment_id:'other-appt'};
  form.dispatchEvent(new saved.w.Event('submit',{bubbles:true,cancelable:true}));
  await assert.rejects(saved.ctx.pending,/Open the payment window for the current encounter/);
  assert.equal(requests.length,1);
 }finally{saved.close();}

 const reopening=fixture({available:false});
 try{
  const posts=[];
  let release,allowRefresh;
  const response=new Promise(resolve=>{release=resolve;});
  const refresh=new Promise(resolve=>{allowRefresh=resolve;});
  const read=reopening.ctx.api;
  reopening.ctx.api=async(path,method,body)=>{
   if(method!=='POST')return read(path,method,body);
   posts.push(body);return response;
  };
  const receipt={id:'recorded',patient_id:'patient',appointment_id:'appt'};
  reopening.ctx.loadEncounterRevenueStatus=async()=>{
   await refresh;
   vm.runInContext(`encounterRevenueState.data.summary.receipts=[${JSON.stringify(receipt)}];encounterRevenueState.data.summary.patient.owes_now_cents=0;`,reopening.ctx);
  };
  const original=await reopening.open();
  original.querySelector('[data-collect-submit]').click();await wait();
  assert.equal(posts.length,1);
  assert.ok(original.querySelector('[data-sheet-close]').disabled);
  original.querySelector('[data-sheet-close]').click();
  original.dispatchEvent(new reopening.w.Event('cancel',{cancelable:true}));
  original.dispatchEvent(new reopening.w.MouseEvent('click',{bubbles:true}));
  assert.ok(original.open,'close, Escape and backdrop cannot dismiss a pending write');
  original.close();original.remove(); // The chart can still be replaced independently of user dismissal.
  const second=await reopening.open();
  assert.notEqual(second,original);
  assert.match(second.querySelector('[data-collect-availability]').textContent,/Checking the payment and current balance/);
  assert.equal(second.querySelector('form'),null);
  assert.ok(Array.from(second.querySelectorAll('[data-collect-method]')).every(button=>button.disabled));
  release(receipt);await wait();
  assert.match(second.querySelector('[data-collect-availability]').textContent,/Checking the payment and current balance/);
  assert.equal(second.querySelector('form'),null);
  allowRefresh();await wait();
  assert.match(second.querySelector('[data-collect-availability]').textContent,/No patient amount due/);
  assert.equal(second.querySelector('form'),null);
  assert.equal(posts.length,1);
 }finally{reopening.close();}

 const uncertain=fixture({available:false});
 try{
  const posts=[];
  const receipt={id:'same-request-receipt',patient_id:'patient',appointment_id:'appt'};
  const read=uncertain.ctx.api;
  uncertain.ctx.api=async(path,method,body)=>{
   if(method!=='POST')return read(path,method,body);
   posts.push(body);
   if(posts.length===1)throw new Error('Connection interrupted');
   return receipt;
  };
  uncertain.ctx.loadEncounterRevenueStatus=async()=>{
   if(posts.length>1)vm.runInContext(`encounterRevenueState.data.summary.receipts=[${JSON.stringify(receipt)}];encounterRevenueState.data.summary.patient.owes_now_cents=0;`,uncertain.ctx);
  };
  const original=await uncertain.open();
  original.querySelector('[data-collect-submit]').click();
  await assert.rejects(uncertain.ctx.pending,/Connection interrupted/);
  original.querySelector('[data-sheet-close]').click();
  const again=await uncertain.open();
  assert.equal(again.querySelector('[data-collect-submit]'),null);
  again.querySelector('[data-encounter-tender-reconcile="retry"]').click();
  await uncertain.ctx.pending;
  assert.equal(posts.length,2);
  assert.equal(posts[1],posts[0],'retry sends the identical body and request ID');
  assert.match(again.querySelector('[data-collect-availability]').textContent,/No patient amount due/);
 }finally{uncertain.close();}

 const unavailable=fixture({available:false});
 try{
  const dialog=await unavailable.open();
  assert.equal(dialog.dataset.method,'cash');
  assert.ok(dialog.querySelector('[data-collect-method=reader]').hidden);
  assert.ok(dialog.querySelector('[data-collect-method=saved]').hidden);
  assert.ok(dialog.querySelector('[data-collect-method=link]').hidden);
  Object.defineProperty(unavailable.w.navigator,'onLine',{configurable:true,value:false});
  unavailable.w.dispatchEvent(new unavailable.w.Event('offline'));
  assert.match(dialog.querySelector('[data-collect-availability]').textContent,/You’re offline/);
  assert.ok(dialog.querySelector('[data-collect-submit]').disabled);
 }finally{unavailable.close();}

 const settled=fixture({due:0});
 try{
  const dialog=await settled.open();
  assert.match(dialog.textContent,/No patient amount due/);
  assert.equal(dialog.querySelector('[data-collect-method]'),null);
  assert.deepEqual(settled.calls,[['/api/v1/patients/patient/appointments/appt/copay-checkouts']]);
 }finally{settled.close();}

 // A newly loaded chart recovers the server's attempt without any browser-side request state.
 const operation={id:'open',patient_id:'patient',appointment_id:'appt',status:'needs_review',channel:'saved_card',amount_cents:6500};
 const pending=fixture({operations:[operation]});
 try{
  const base='/api/v1/patients/patient/appointments/appt/copay-checkouts',details=[];
  const list=pending.ctx.api;
  pending.ctx.api=async(...args)=>{
   if(args[0]!==`${base}/${operation.id}`)return list(...args);
   details.push(args);
   if(details.length===1)throw new Error('Connection interrupted');
   return {operation:{...operation,status:'paid',receipt_id:'confirmed'}};
  };
  pending.ctx.loadEncounterRevenueStatus=async(_account,force,options)=>{
   assert.equal(force,true);assert.equal(options.prepare,false);
   if(details.length===3)vm.runInContext('encounterRevenueState.data.summary.receipts=[{id:"confirmed"}];encounterRevenueState.data.summary.patient.owes_now_cents=0;',pending.ctx);
  };
  const dialog=await pending.open();
  assert.equal(dialog.querySelector('h3').textContent,'Review card payment');
  assert.match(dialog.querySelector('[data-collect-availability]').textContent,/Check the payment in progress/);
  assert.ok(Array.from(dialog.querySelectorAll('[data-collect-method]')).every(button=>button.disabled));
  assert.equal(dialog.querySelector('form'),null);
  const check=dialog.querySelector('[data-encounter-tender-reconcile=card]');
  assert.equal(check.textContent,'Check original payment');
  assert.deepEqual([...dialog.querySelectorAll('button.primary')],[check]);
  assert.equal(dialog.querySelector('[data-refresh-hosted-copay]'),null,'no competing check on the same attempt');
  check.click();await pending.ctx.pending;
  assert.match(dialog.querySelector('[data-collect-availability]').textContent,/original payment could not be checked/);
  assert.ok(Array.from(dialog.querySelectorAll('[data-collect-method]')).every(button=>button.disabled));
  check.click();await pending.ctx.pending;
  assert.ok(Array.from(dialog.querySelectorAll('[data-collect-method]')).every(button=>button.disabled),'a paid status without a receipt in the encounter must not reopen collection');
  check.click();await pending.ctx.pending;
  assert.deepEqual(details,Array.from({length:3},()=>[`${base}/${operation.id}`]),'only exact status reads were made');
  assert.equal(pending.calls.some(([,method])=>method==='POST'),false,'checking never starts a new operation');
  assert.match(dialog.querySelector('[data-collect-availability]').textContent,/No patient amount due/);
  assert.equal(dialog.querySelector('[data-encounter-tender-reconcile=card]'),null);
  assert.equal(dialog.querySelector('form'),null);
 }finally{pending.close();}

 for(const [due,cancelRequested] of [[0,false],[6500,false],[6500,true]]){
  const openLink=fixture({due,operations:[{...operation,status:'open',channel:'hosted',checkout_url:'https://checkout.stripe.com/c/pay/open',cancel_requested:cancelRequested}]});
  try{
   const dialog=await openLink.open();
   assert.equal(dialog.querySelector('h3').textContent,'Review card payment');
   assert.equal(dialog.querySelector('[data-encounter-tender-reconcile=card]').textContent,'Check original payment');
   assert.equal(dialog.querySelector('a.button')?.href,due>0&&!cancelRequested?'https://checkout.stripe.com/c/pay/open':undefined);
   if(cancelRequested)assert.match(dialog.textContent,/Cancelling/);
   assert.equal(dialog.querySelector('form'),null);
  }finally{openLink.close();}
 }

 const reopenCheck=fixture({operations:[operation]});
 try{
  let resolve;
  const read=reopenCheck.ctx.api,detail=new Promise(done=>{resolve=done;});
  reopenCheck.ctx.api=(...args)=>args[0].endsWith('/copay-checkouts/open')?detail:read(...args);
  const first=await reopenCheck.open();
  first.querySelector('[data-encounter-tender-reconcile=card]').click();await wait();
  first.close();first.remove();
  const next=await reopenCheck.open(),check=next.querySelector('[data-encounter-tender-reconcile=card]');
  assert.ok(check.disabled);
  resolve({operation});await reopenCheck.ctx.pending;
  assert.equal(check.disabled,false,'completing the old check re-enables the action in the reopened dialog');
 }finally{reopenCheck.close();}

 for(const [initialDue,needsReview] of [[6500,true],[0,false]]){
  const changed=fixture({due:initialDue,operations:[operation]});
  try{
   const read=changed.ctx.api;
   changed.ctx.api=(...args)=>args[0].endsWith('/copay-checkouts/open')?{operation:{...operation,status:'paid',receipt_id:'checked'}}:read(...args);
   changed.ctx.loadEncounterRevenueStatus=async()=>{
    vm.runInContext(`encounterRevenueState.data.summary.receipts=[{id:"checked",needs_review:${needsReview}}];encounterRevenueState.data.summary.patient.owes_now_cents=2500;`,changed.ctx);
   };
   const dialog=await changed.open();
   dialog.querySelector('[data-encounter-tender-reconcile=card]').click();await changed.ctx.pending;
   assert.match(dialog.querySelector('[data-collect-availability]').textContent,needsReview?/Review the payment history before collecting/:/Close and reopen the payment window to review the updated balance/);
   assert.ok(Array.from(dialog.querySelectorAll('[data-collect-method]')).every(button=>button.disabled));
   assert.equal(dialog.querySelector('form'),null);
  }finally{changed.close();}
 }

 const split=fixture();
 try{
  const dialog=await split.open();
  dialog.querySelector('[data-collect-encounter=past]').click();
  const read=split.ctx.api;
  split.ctx.api=(...args)=>{
   if(args[0].endsWith('/copay-checkouts/open'))return {operation:{...operation,status:'paid',receipt_id:'split'}};
   if(args[0].endsWith('/billing/encounters'))return {items:[{appointment_id:'past',owes_now_cents:0}]};
   return read(...args);
  };
  split.ctx.loadEncounterRevenueStatus=async()=>{
   vm.runInContext('encounterRevenueState.data.summary.receipts=[{id:"split"}];encounterRevenueState.data.summary.patient.owes_now_cents=0;',split.ctx);
  };
  split.ctx.acceptHostedCopayOperation(split.ctx.hostedCopayStateFor('appt'),operation);
  dialog.querySelector('[data-encounter-tender-reconcile=card]').click();await split.ctx.pending;
  assert.match(dialog.querySelector('[data-collect-availability]').textContent,/No patient amount due/);
  assert.equal(dialog.querySelector('form'),null,'the selected past balance was also paid');
 }finally{split.close();}

 const insurance=fixture({draft:true,due:2500});
 try{
  await insurance.ctx.openReaderCopayEditor('appt','insurance-hosted-copay');
  assert.match(insurance.find('#insurance-hosted-copay-reader').textContent,/Copay amount \(USD\)/);
 }finally{insurance.close();}
 console.log('PASS one payment amount, default tender, optional past balance, explicit card actions, settled and offline guards, and unchanged Insurance entry');
})().catch(error=>{console.error(error);process.exitCode=1;});

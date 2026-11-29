// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
// Staff display helpers load before every feature script, exactly as index.html loads them.
{const createContext=vm.createContext;vm.createContext=(...args)=>{const context=createContext(...args);vm.runInContext(require('fs').readFileSync('web/display-format.js','utf8'),context);return context;};}
const {visitSummary}=require('./visit_billing_fixture.cjs');
const handlers={},nodes={},calls=[];
const node=id=>nodes[id]??={id,innerHTML:'',dataset:{},open:false,scrollIntoView(){},replaceChildren(){this.innerHTML='';}};
const receipt={id:'receipt',appointment_id:'appt',amount_cents:2500,allocated_cents:0,reversed_cents:0,voided:false,occurred_on:'2026-11-11',method:'external',account_ids:[],hosted_checkout:{id:'checkout',status:'paid',livemode:false,refunded_cents:0}};
const appointment={id:'appt',starts_at:'2026-11-11T14:00:00Z',status:'in_progress'};
const account={id:'account',status:'draft',version:1,total_cents:20000,content:{visit_id:'visit',service_date:'2026-11-11',lines:[],notes:''}};
const ctx={console,Date,Intl,URL,Map,Set,Array,me:{role:'owner'},selected:'patient',chartSection:'visits',billingSelected:null,activeVisit:{id:'visit',appointment_id:'appt',status:'signed'},workspace:{appointments:[appointment],visits:[{id:'visit',appointment_id:'appt'}],billing:{accounts:[account],entries:[],coverages:[],copays:[receipt]}},$:id=>id==='visit-page-host'?nodes[id]??null:node(id),document:{addEventListener:(name,fn)=>(handlers[name]??=[]).push(fn)},esc:v=>String(v??''),money:n=>'$'+(n/100).toFixed(2),human:String,date:String,payerName:()=>'',billingCan:()=>true,billingPayers:[],showBillingAccount:(id)=>{ctx.billingSelected=id;node('encounter-billing-detail').innerHTML='REVIEW FORM';calls.push(['review',id]);},api:async(...args)=>{calls.push(args);return String(args[0]).includes('/visit-summary')?summary:undefined;},encodeURIComponent,setTimeout:()=>0,clearTimeout(){},showChartSection:()=>{},setEncounterSection:()=>{},notice:()=>{},run:fn=>fn()};
// The server's summary for a signed visit whose charges are still a draft, with a card copay taken.
let summary=visitSummary({state:'post_charges',visit:{appointment_id:'appt'},account:{status:'draft',version:1,total_cents:20000},charges_cents:20000,balance_cents:null,claim:null,insurance:{insured:false,insurer:'',status:'none',pending_cents:0},patient:{copay_cents:null,received_cents:2500,other_patient_payments_cents:2500,receipts_applied_cents:0,unapplied_cents:2500,responsibility_source:'not_final',owes_now_cents:0},receipts:[{id:'receipt',appointment_id:'appt',amount_cents:2500,method:'card',occurred_on:'2026-11-11',voided:false}]});
vm.createContext(ctx);vm.runInContext(fs.readFileSync('web/visit-billing.js','utf8'),ctx);vm.runInContext(fs.readFileSync('web/patient-revenue.js','utf8'),ctx);
ctx.loadHostedCopays=()=>{};
const operation={id:'checkout',appointment_id:'appt',patient_id:'patient',amount_cents:2500,livemode:false,status:'paid',receipt_id:'receipt',created_at:'2026-11-11T14:00:00Z'};
const state=ctx.hostedCopayStateFor('appt');state.items=[operation];state.availability={available:true,livemode:false};
(async()=>{
ctx.renderEncounterRevenue();await new Promise(resolve=>setImmediate(resolve));await new Promise(resolve=>setImmediate(resolve));
let html=node('encounter-revenue').innerHTML,status=node('encounter-revenue-status').innerHTML;
// One breakdown from the server's summary replaces the four tiles.
assert.match(status,/<th scope="row">Charges<\/th><td>Charges can still be changed<\/td><td class="money-cell">\$200\.00/);assert.match(status,/<th scope="row">Patient payments<\/th><td><\/td><td class="money-cell">\$25\.00/);assert.match(status,/<th scope="row">Patient paid<\/th><td>1 payment · /);
assert.match(status,/<th scope="row">Paid but not applied yet<\/th>/);assert.match(status,/<th scope="row">Patient owes now<\/th><td>Set when the charges are posted<\/td><td class="money-cell">\$0\.00/);assert.doesNotMatch(status,/revenue-metrics|Applied to this encounter|Balance<\/span>/);
assert.doesNotMatch(html,/Edit charges/,"the codes are edited in place: no Edit button");
assert.equal((status.match(/class="primary"/g)||[]).length,1);assert.match(status,/class="primary" data-visit-post-charges="account">Post charges/);assert.doesNotMatch(html.replace(node('encounter-revenue-status').innerHTML,''),/class="primary"/,'nothing outside the status line competes with the next step');
assert.equal((status.match(/data-invoice-tab-key="payments"/g)||[]).length,1,'the Patient row opens the payment list');
assert.match(status,/<table class="visit-billing-breakdown">[\s\S]*<th scope="row">Charges<\/th>[\s\S]*<th scope="rowgroup" colspan="3">Patient \(self-pay\)<\/th>[\s\S]*<th scope="row">Patient owes now<\/th>/);
assert.doesNotMatch(status,/data-(?:hosted-)?copay-receipt="receipt"/,'receipt controls stay with payment details');
node('visit-page-host').dataset.encounterSteps='';
const onePageStatus=ctx.encounterRevenueStatusMarkup(account,{summary});
assert.match(onePageStatus,/data-visit-post-charges="account">Post charges/);
assert.doesNotMatch(onePageStatus,/visit-billing-breakdown|data-copay-receipt/,'the one-page self-pay workflow leaves the breakdown on Payments');
delete nodes['visit-page-host'];
assert.doesNotMatch(html,/<details[^>]*id="encounter-charge-details"[^>]* open/);assert.match(html,/<section id="visit-billing-collect" class="billing-section" hidden>/,'collecting is one action, closed until asked for');
// The captured card payment and its receipt stay reachable inside Collect payment, never as a primary action.
const hosted=ctx.encounterHostedCopayMarkup(state);assert.match(hosted,/<details class="encounter-account-record" data-hosted-disclosure="history"><summary>Payments taken for this encounter<\/summary>[\s\S]*Card payment captured · not yet applied to charges/);assert.doesNotMatch(hosted,/class="primary"/);assert.match(hosted,/data-collect-card-copay="appt" >Online payment link/);
assert.equal(calls.some(c=>c[1]==='POST'),false,'render must never post charges or create card/claim actions');
function clickBillingButton(attribute,dataset){
 const button={dataset,hasAttribute:name=>name===attribute,closest:selector=>selector==='button'||selector===`[${attribute}]`?button:null};
 let stopped=false;
 for(const handler of handlers.click){handler({target:button,preventDefault(){},stopImmediatePropagation(){stopped=true;}});if(stopped)break;}
}
node('encounter-billing-detail').innerHTML='REASON DRAFT';clickBillingButton('data-revenue-account',{revenueAccount:'account'});
assert.equal(node('encounter-charge-details').open,true);assert.equal(node('encounter-billing-detail').innerHTML,'REASON DRAFT','review disclosure preserves an already-open reason');assert.equal(calls.filter(c=>c[1]==='POST').length,0);
let receiptAccount=null;ctx.openEncounterBillingAccount=id=>{receiptAccount=id;};clickBillingButton('data-copay-account',{copayAccount:'account'});assert.equal(receiptAccount,'account','receipt ledger link uses the encounter-preserving account navigation');
// Received totals are the server's: the card shows what it was sent and never adds receipts itself.
ctx.workspace.billing.copays=[];assert.match(ctx.encounterRevenueStatusMarkup(account,{summary}),/Patient payments<\/th>[\s\S]*\$25\.00/,'workspace receipts do not change the amount shown');
const pending={...state,items:[{...operation,status:'open',receipt_id:null,checkout_url:'https://checkout.stripe.com/c/pay/example'}]};assert.match(ctx.encounterHostedCopayMarkup(pending),/Awaiting card payment/);assert.doesNotMatch(ctx.encounterHostedCopayMarkup(pending),/Card payment captured/);
// A refunded or held payment is called out from the server's flag.
assert.match(ctx.encounterRevenueStatusMarkup(account,{summary:visitSummary({patient:{copay_cents:null,received_cents:1500,other_patient_payments_cents:1500,receipt_needs_review:true}})}),/Patient payments<\/th>[\s\S]*\$15\.00[\s\S]*A payment for this encounter needs review/);
const posted={...account,status:'posted'};
ctx.workspace.billing.entries=[];ctx.workspace.billing.copays=[receipt];
html=ctx.encounterRevenueStatusMarkup(posted,{summary:visitSummary({state:'waiting_insurer',waiting_on:'insurer',insurance:{status:'waiting',sent_on:'2026-11-11'},claim:{status:'submitted'}})});assert.equal((html.match(/class="primary"/g)||[]).length,1);assert.match(html,/class="primary" data-revenue-claim="claim"/);assert.doesNotMatch(html,/data-revenue-invoice|data-revenue-disclosure="claims"|Saved invoices/,'no separate invoice or claim-history destinations');assert.match(html,/<details[^>]*class="visit-billing-more"[^>]*data-revenue-disclosure="more">/);
ctx.billingCan=()=>false;html=ctx.encounterRevenueStatusMarkup(posted,{summary:visitSummary({state:'claim_restricted',claim:null,insurance:{status:'restricted'}})});assert.doesNotMatch(html,/data-new-claim|data-revenue-invoice=|data-visit-claim|data-visit-statement/);assert.match(html,/Billing staff handle the claim to Synthetic Medicare PPO/);
// Exercise the actual account renderer: encounter details contain no duplicate claim/invoice totals/actions.
const billing=fs.readFileSync('web/billing.js','utf8'),helpers=billing.slice(billing.indexOf('function encounterRevenueVisitUnsigned('),billing.indexOf('function showEncounterBillingAccount('));
vm.runInContext(helpers,ctx);
vm.runInContext(billing.slice(billing.indexOf('function showEncounterBillingAccount('),billing.indexOf('function coveragePayerOptions(')),ctx);
Object.assign(ctx,{billingDetailHost:()=>node('encounter-billing-detail'),chargeTable:()=>'<table>services</table>',billingChargeDraftRecovery:()=>'',accountDiagnosisSummary:()=>'',accountDiagnosisDraftRecovery:()=>'',billingField:(name,label)=>`<label>${label}<input name="${name}" required></label>`,entrySum:()=>0,billBalance:()=>20000,ledgerKind:String});
ctx.billingCan=()=>true;ctx.showBillingAccount('account',false);html=node('encounter-billing-detail').innerHTML;assert.doesNotMatch(html,/billing-totals/);assert.match(html,/name="reason" required/);assert.match(html,/id="billing-account-action"/);assert.match(html,/Posting makes the charges final/);
// The action picker and its single Confirm button are gone: each action is its own button.
assert.doesNotMatch(html,/<select|>Confirm</,'no action picker and no generic Confirm left');
assert.match(html,/<button type="submit" class="primary" name="action" value="post">Post charges<\/button><button type="submit" name="action" value="void">Remove these charges<\/button>/,'one primary post button and one plain button for the other action');
// An unsigned visit note keeps the sentence visible and stops posting, but not removing the charges.
ctx.activeVisit={...ctx.activeVisit,status:'in_progress'};ctx.showBillingAccount('account',false);html=node('encounter-billing-detail').innerHTML;assert.match(html,/The encounter note must be signed first/);assert.match(html,/<button type="submit" class="primary" name="action" value="post" disabled>Post charges<\/button>/,'posting is blocked until the note is signed');assert.match(html,/<button type="submit" name="action" value="void">Remove these charges<\/button>/,'removing the wrong charges is still one click');ctx.activeVisit={...ctx.activeVisit,status:'signed'};
assert.match(html,/<h3>Line items<\/h3><p class="muted">Nov 11, 2026 · Charges can still be changed<\/p>/);assert.doesNotMatch(html,/Account account|· v1 ·|Account history|ledger/i,'no identifiers, versions or ledger wording in the charges view');assert.match(node('visit-billing-ledger').innerHTML,/class="payment-row"><td>Recorded receipt<small>[^<]*<\/small><\/td><td><span class="payment-tag"[^>]*>Card<\/span>[\s\S]*data-copay-receipt="receipt"/,'payments and adjustments live under Payments, including what the patient paid at the desk');assert.doesNotMatch(node('visit-billing-ledger').innerHTML,/payment-row[\s\S]*No payments or adjustments yet/,'a list with a desk payment never says there are none');
node('encounter-charge-details').open=false;ctx.showBillingAccount('account',false);assert.equal(node('encounter-charge-details').open,false,'background rendering leaves details collapsed');ctx.showBillingAccount('account',false,true);assert.equal(node('encounter-charge-details').open,true,'explicit account navigation reveals the account');
ctx.workspace.billing.accounts=[posted];ctx.showBillingAccount('account',false);html=node('encounter-billing-detail').innerHTML+node('visit-billing-ledger').innerHTML;assert.doesNotMatch(html,/data-build-patient-invoice|data-patient-invoices|data-new-claim/);assert.match(html,/data-new-ledger/);assert.match(html,/Posted · can still be corrected/);
ctx.chartSection='billing';ctx.showBillingAccount('account',false);assert.match(node('encounter-billing-detail').innerHTML,/billing-totals/);assert.match(node('encounter-billing-detail').innerHTML,/data-build-patient-invoice/,'standalone account controls are unchanged');
const claimsSource=fs.readFileSync('web/claims.js','utf8');assert.match(claimsSource,/showBillingAccount\(claim.account_id,false,true\)/,'claim account navigation explicitly reveals the linked charges');assert.match(billing,/setEncounterSection\('charges'\);billingSelected=id;showBillingAccount\(id,false,true\)/,'patient account navigation explicitly reveals charges');
console.log('PASS encounter summary, captured vs applied copay, one primary review action, retained reason, no duplicate receipt, collapsed details and role/financial guards');
})().catch(error=>{console.error(error);process.exitCode=1;});

// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
const native=fs.readFileSync('web/claimmd-native.js','utf8');
const billing=fs.readFileSync('web/billing.js','utf8');
const claims=fs.readFileSync('web/claims.js','utf8');
const index=fs.readFileSync('web/index.html','utf8');
assert.match(index,/claimmd-native\.js/);
assert.match(native,/\/api\/v1\/billing\/claimmd\/status/);
assert.doesNotMatch(native,/Native integration/);
assert.match(native,/Eligibility checks, claims, payer responses and insurance payments go through this account/);
assert.match(native,/INSURANCE CLAIMS/);
for(const stage of ['Check insurance','Prepare claims','Send and track','Insurance payments'])assert.match(native,new RegExp(stage.replace('&','&')));
assert.match(native,/data-claimmd-journey/);
assert.doesNotMatch(native,/account_key|encrypted_key|credential_fingerprint/,'staff connection card must not expose secret fields');
assert.match(billing,/loadClaimMdConnection\(\)/);
assert.match(billing,/claimMdConnectionCard\(\)/);
assert.match(billing,/Patient coverage, charges and connected revenue-cycle workflows/);
assert.match(claims,/loadClaimMdConnection\(\(\)=>claimContextCurrent\(context\)\)/);
assert.match(claims,/claimMdConnectionCard\(\)/);
assert.match(claims,/data-claim-worklist/);
assert.match(claims,/data-era-worklist/);
console.log('PASS Claim.MD is presented as a native revenue-cycle connection');

const vm=require('node:vm');
// Staff display helpers load before every feature script, exactly as index.html loads them.
{const createContext=vm.createContext;vm.createContext=(...args)=>{const context=createContext(...args);vm.runInContext(require('fs').readFileSync('web/display-format.js','utf8'),context);return context;};}

const clickHandlers=[];
const context=vm.createContext({document:{addEventListener(type,handler){if(type==='click')clickHandlers.push(handler);}},esc:value=>String(value??'').replaceAll('<','&lt;'),human:String,date:String});
vm.runInContext(native,context);
vm.runInContext(fs.readFileSync('web/visit-billing.js','utf8'),context);
const claim={status:'adjudicated',snapshot:{account:{coverage_snapshot:{coverage:{id:'synthetic'}}}}};
let html=context.claimMdClaimLifecycle(claim,{}, {items:[{reason:'submission acceptance received'}]});
assert.match(html,/Eligibility is checked separately/);
assert.match(html,/Eligibility has not been checked/);
assert.match(html,/No insurance payment posted yet/);
assert.doesNotMatch(html,/From coverage to settled balance/);
assert.match(html,/<li class="is-missed" tabindex="0" aria-label="Not done: Sent to clearinghouse\./,'free text and adjudication do not prove delivery');
assert.match(html,/<li class="is-missed" tabindex="0" aria-label="Not done: Eligibility checked\./,'coverage alone does not complete eligibility; a skipped step shows as not done');
html=context.claimMdClaimLifecycle(claim,{tracking:{eligibility:{status:'completed',service_date:'2026-11-10'},submissions:[{status:'delivered'}],reports:[{received_at:'2026-11-10',evidence:{senderid:'CLMMD',status:'A',message:{message:'Acknowledged <unsafe>',status:'A'}}}],connections:[{paused:false,last_poll_at:'2026-11-10',last_success_at:'2026-11-09',last_result:'poll_failed_cursor_retained'}]}});
assert.match(html,/The clearinghouse received this claim/);assert.match(html,/Acknowledged &lt;unsafe>/);assert.match(html,/Last checked/);assert.match(html,/poll_failed_cursor_retained/);assert.doesNotMatch(html,/Status code/);
assert.doesNotMatch(html,/The payer still has to accept it/,'an adjudicated claim is not still waiting for payer acceptance');assert.match(html,/No insurance payment posted yet/);
assert.doesNotMatch(html,/Current payer state: Adjudicated/);
html=context.claimMdClaimLifecycle({status:'ready',snapshot:claim.snapshot},{tracking:{submissions:[{status:'delivered'}],reports:[]}});
assert.match(html,/<li class="is-current" tabindex="0" aria-label="(?:Done|Now|Not done|Later): Payer response\./,'delivery advances the displayed stage without assuming eligibility completed');
assert.doesNotMatch(html,/class="claim-progress-now"><b>[^<]*<\/b> · Send this claim to the clearinghouse.<\/p>/,'do not prompt duplicate submission after a recorded delivery');
html=context.claimMdTrackingSummary({reports:[{evidence:{senderid:'SYN-PAYER',sender_name:'Synthetic Payer',message:{message:'Finalized/Payment'}},received_at:'2026-11-10'}]});
assert.match(html,/Update from Synthetic Payer/);assert.match(html,/do not post insurance payments/);
assert.doesNotMatch(native,/\(check the sender below\)/,'staff must not be told to check the sender');
assert.doesNotMatch(native,/Sender not identified/,'an unidentified sender is not shown as an error');
assert.doesNotMatch(native,/Status code/,'status codes are not staff wording');
console.log('PASS coverage, transport, response sender and remittance milestones require distinct recorded evidence');

html=context.claimMdTrackingSummary({reports:[{evidence:{senderid:'CLMMD',sender_name:'Claim.MD',status:'A',message:{status:'W',message:'NCCI - Procedure Code 11111 requires an appropriate modifier.'}},received_at:'2026-11-11'}]});
assert.match(html,/Warning from Claim\.MD/);
assert.match(html,/NCCI - Procedure Code 11111 requires an appropriate modifier\./);
assert.doesNotMatch(html,/send it again|Nothing has gone to the insurer/,'a warning alone establishes neither permission to resend nor upstream delivery');
assert.doesNotMatch(html,/received this claim/);
html=context.claimMdTrackingSummary({reports:[{evidence:{senderid:'CLMMD',sender_name:'Claim.MD',status:'A',message:{status:'A',message:'Acknowledged'}},received_at:'2026-11-11'}]});
assert.match(html,/The clearinghouse received this claim/);
html=context.claimMdTrackingSummary({reports:[{evidence:{senderid:'CLMMD',sender_name:'Claim.MD',status:'A',message:{status:'A',message:'Claim received <unsafe>'}},received_at:'2026-11-11'}]});
assert.match(html,/The clearinghouse received this claim/);assert.match(html,/Claim received &lt;unsafe>/);
html=context.claimMdTrackingSummary({reports:[{evidence:{senderid:'SYN-PAYER',sender_name:'Synthetic Payer',status:'A',sender_icn:'ICN<SYN0001>',message:{status:'A',message:'Accepted by payer'}},received_at:'2026-11-12'}]});
assert.match(html,/Synthetic Payer accepted this claim/);assert.match(html,/Payer claim number ICN&lt;SYN0001>/);
html=context.claimMdTrackingSummary({reports:[{evidence:{senderid:'CLMMD',sender_name:'Claim.MD',status:'R',message:{status:'R',message:'Format check failed'}},received_at:'2026-11-13'}]});
assert.match(html,/The clearinghouse returned this claim/);assert.match(html,/Format check failed/);
html=context.claimMdTrackingSummary({reports:[{evidence:{senderid:'SYN-PAYER',status:'R',message:{status:'R',message:'Coverage not in effect'}},received_at:'2026-11-14'}]});
assert.match(html,/The claim submission was returned/);assert.match(html,/Coverage not in effect/);
html=context.claimMdTrackingSummary({reports:[{evidence:{senderid:'SYN-PAYER',sender_name:'Synthetic Payer',status:'R',sender_icn:'ICNSYN9',message:{status:'A',message:'Claim status changed to rejected'}},received_at:'2026-11-15'}]});
assert.match(html,/Synthetic Payer returned this claim/,'a rejected claim is never shown as accepted');
assert.doesNotMatch(html,/accepted this claim|Payer claim number/,'a rejected claim shows no acceptance or payer claim number');
html=context.claimMdTrackingSummary({reports:[{evidence:{senderid:'CLMMD',sender_name:'Claim.MD',status:'A',message:{status:'A',message:'Claim received'}},received_at:'2026-11-10'},{evidence:{senderid:'SYN-PAYER',sender_name:'Synthetic Payer',status:'R',message:{status:'R',message:'Coverage not in effect'}},received_at:'2026-11-12'}]});
assert.match(html,/Synthetic Payer returned this claim/);
assert.match(html,/Earlier updates \(1\)/);
const earlierBlock=html.match(/<summary>Earlier updates \(1\)<\/summary>[^]*?<\/details>/)[0];
assert.match(earlierBlock,/The clearinghouse received this claim/);assert.match(earlierBlock,/Claim received/);
assert.doesNotMatch(earlierBlock,/Coverage not in effect/,'the newest update is not repeated under earlier updates');
console.log('PASS each payer response is named by who sent it and whether they accepted or rejected');

const payerStage=lifecycle=>lifecycle.match(/<b>(?:✓ Done · Payer response|(?:Now|Not done|Later) · Waiting for the payer)<\/b><small>([^<]*)</)[1];
const payerStageClass=lifecycle=>lifecycle.match(/<li class="([^"]*)" tabindex="0" aria-label="(?:Done|Now|Not done|Later): Payer response\./)[1];
const returnReport={received_at:'2026-11-12',evidence:{senderid:'SYN-PAYER',status:'R',message:{status:'R',message:'Coverage not in effect'}}};
const returned=context.claimMdClaimLifecycle({status:'rejected',snapshot:claim.snapshot},{tracking:{reports:[returnReport]}});
assert.match(returned,/aria-label="Done: Claim returned\. The return reason is shown below\."/);
assert.match(returned,/class="claim-progress-now"><b>Now: Returned before payer acceptance<\/b> · Review the return reason and correct the claim before resubmitting\.<\/p>/);
let acceptedHtml=context.claimMdClaimLifecycle({status:'accepted',snapshot:claim.snapshot},{tracking:{reports:[{received_at:'2026-11-12',evidence:{senderid:'SYN-PAYER',sender_name:'Synthetic Payer',status:'A',sender_icn:'ICNSYN1',message:{status:'A',message:'Accepted'}}}]}});
assert.equal(payerStage(acceptedHtml),'The payer accepted the claim.');
assert.equal(payerStageClass(acceptedHtml),'is-complete','a payer acceptance completes the response stage');
assert.match(acceptedHtml,/class="claim-progress-now"><b>[^<]*<\/b> · Waiting for the insurer’s remittance\.<\/p>/);
acceptedHtml=context.claimMdClaimLifecycle({status:'accepted',snapshot:claim.snapshot},{tracking:{reports:[{received_at:'2026-11-12',evidence:{senderid:'SYN-PAYER',sender_name:'Synthetic Payer',status:'A',message:{status:'A',message:'Accepted'}}}],remittance_posted:true,paid_cents:2000}});
assert.match(acceptedHtml,/aria-label="Done: Payment posted\./);
assert.doesNotMatch(acceptedHtml,/Waiting for the insurer’s remittance\./,'a posted payment is not still waited for');
const adjudicated={...claim,status:'adjudicated'};
const denied=context.claimMdClaimLifecycle(adjudicated,{tracking:{remittance_posted:true,payer_denied:true,paid_cents:0}});
assert.match(denied,/aria-label="Done: Payer denial recorded\./);
assert.doesNotMatch(denied,/aria-label="Done: Payment posted\./);
const noPayment=context.claimMdClaimLifecycle(adjudicated,{tracking:{remittance_posted:true,paid_cents:0}});
assert.match(noPayment,/aria-label="Done: Payer response posted\./);
assert.doesNotMatch(noPayment,/aria-label="Done: Payment posted\./);
let pendingHtml=context.claimMdClaimLifecycle({status:'submitted',snapshot:claim.snapshot},{tracking:{submissions:[{status:'delivered'}],reports:[{received_at:'2026-11-12',evidence:{senderid:'CLMMD',status:'A',message:{status:'A',message:'Claim received'}}}]}});
assert.equal(payerStage(pendingHtml),'Waiting for payer acceptance.');
assert.notEqual(payerStageClass(pendingHtml),'is-complete','a clearinghouse acknowledgement is not a payer response');
pendingHtml=context.claimMdClaimLifecycle({status:'submitted',snapshot:claim.snapshot},{tracking:{submissions:[{status:'delivered'}],reports:[]}});
assert.equal(payerStage(pendingHtml),'Waiting for payer acceptance.');
let rejectedLifecycle=context.claimMdClaimLifecycle({status:'rejected',snapshot:claim.snapshot},{tracking:{submissions:[{status:'delivered'}],reports:[{received_at:'2026-11-12',evidence:{senderid:'SYN-PAYER',status:'R',message:{status:'R',message:'Coverage not in effect'}}}]}});
assert.doesNotMatch(rejectedLifecycle,/class="is-current"/,'a rejected claim has no current step expecting a payment');
assert.doesNotMatch(rejectedLifecycle,/The payer still has to accept it/,'an answered claim is not still waiting for payer acceptance');
let submittedAnsweredHtml=context.claimMdClaimLifecycle({status:'submitted',snapshot:claim.snapshot},{tracking:{submissions:[{status:'delivered'}],reports:[{received_at:'2026-11-12',evidence:{senderid:'CLMMD',status:'A',message:{status:'A',message:'Claim received'}}}]}});
assert.match(submittedAnsweredHtml,/<li class="is-current" tabindex="0" aria-label="(?:Done|Now|Not done|Later): Payer response\./,'a clearinghouse acknowledgement leaves the payer response step current');
console.log('PASS a rejected claim expects no payment and an acknowledged claim waits on the payer');
console.log('PASS the payer response stage follows the claim status, not only the presence of a report');

{
 const withConn={connections:[{route_key:'r',paused:false}],submissions:[{status:'delivered'}],reports:[]};
 let out=context.claimMdTrackingSummary(withConn,'claim-1');
 assert.match(out,/<button type="button" data-claimmd-check="claim-1">Check with the clearinghouse now<\/button>/);
 assert.doesNotMatch(context.claimMdTrackingSummary(withConn),/data-claimmd-check/,'no claim id, no button');
 assert.doesNotMatch(context.claimMdTrackingSummary({connections:[],submissions:[],reports:[]},'claim-1'),/data-claimmd-check/,'nothing sent, nothing to check');
 console.log('PASS manual status check renders for sent claims');
}

(async function checkStatusClick(){
 const calls=[],result={textContent:''},freshResult={textContent:''},lifecycle={outerHTML:''};
 const openedClaim={...claim,id:'claim-1',status:'submitted'};
 const claimView={claim:'claim-1'};
 const tracking={submissions:[{status:'delivered'}],reports:[{received_at:'2026-11-10',evidence:{senderid:'CLMMD',status:'A',message:{message:'Synthetic received response'}}}]};
 const pane={isConnected:true,querySelector:selector=>selector==='.claim-lifecycle'?lifecycle:freshResult};
 let surfaced;
 Object.assign(context,{
  claimCurrent:openedClaim,claimsBase:'/api/v1/billing/claims',
  claimContextSnapshot:()=>claimView,claimContextCurrent:view=>view===claimView,
  updateClaimStatusSurfaces:(item,view,detail)=>{surfaced={item,view,detail};},
  api:async(path,method)=>{calls.push({path,method});return method==='POST'?{new_messages:1}:{claim:openedClaim,tracking};}
 });
 const button={dataset:{claimmdCheck:'claim-1'},disabled:false,parentElement:{querySelector:()=>result},closest:selector=>selector==='.billing-account-detail'?pane:null};
 let prevented=false;
 const event={target:{closest:selector=>selector==='[data-claimmd-check]'?button:null},preventDefault(){prevented=true;}};
 for(const handle of clickHandlers)await handle(event);
 assert.equal(prevented,true);
 assert.equal(button.disabled,false);
 assert.deepEqual(calls,[
  {path:'/api/v1/billing/claims/claim-1/claimmd-status/check',method:'POST'},
  {path:'/api/v1/billing/claims/claim-1',method:undefined}
 ]);
 assert.match(lifecycle.outerHTML,/Synthetic received response/);
 assert.equal(freshResult.textContent,'1 new message from the clearinghouse.');
 assert.equal(surfaced.item,openedClaim);
 assert.equal(surfaced.view,claimView);
 context.api=async()=>{throw new Error('Claim.MD is temporarily rate limited. Try again later.');};
 for(const handle of clickHandlers)await handle(event);
 assert.equal(button.disabled,false);
 assert.match(result.textContent,/temporarily rate limited/);
 console.log('PASS manual status check updates the selected claim and reports a rate-limit error');
})().catch(error=>{console.error(error);process.exitCode=1;});

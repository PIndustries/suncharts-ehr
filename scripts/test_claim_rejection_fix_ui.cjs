// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// The claim screen itself: a claim that came back shows the plain-words box at the very top, its
// single "Fix and resend" button opens the claim for editing with the problem field focused, and a
// fix that belongs on the insurance opens the insurance instead. Stub DOM only, no jsdom.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
// Staff display helpers load before every feature script, exactly as index.html loads them.
{const createContext=vm.createContext;vm.createContext=(...args)=>{const context=createContext(...args);vm.runInContext(fs.readFileSync('web/display-format.js','utf8'),context);return context;};}

const account={id:'account',patient_id:'patient',version:5,status:'posted',total_cents:28000,
 content:{visit_id:'visit',service_date:'2026-11-02',coverage_id:'coverage',lines:[{code:'99213',diagnosis_codes:['M62.81']}]},
 coverage_snapshot:{coverage:{content:{relationship:'self',member_id:'SYN-MEMBER-1',priority:'primary'}},payer:{content:{name:'Synthetic Payer'}}}};
const claimContent={billing_provider_name:'Synthetic Clinic',billing_npi:'1234567893',rendering_npi:'1234567893',tax_id:'123456789',billing_address:'1 Synthetic Way',patient_address:'1 Synthetic Way',subscriber_address:'1 Synthetic Way',subscriber_birth_date:'1990-01-01',place_of_service:'11',diagnosis_codes:['M62.81'],line_diagnosis_pointers:[[1]],external_control_number:'',notes:''};
function rejectedClaim(over){
 return Object.assign({id:'claim',patient_id:'patient',account_id:'account',payer_id:'payer',version:3,status:'rejected',
  frequency:'original',control_number:'SYNCLAIM000000001',payer_control_number:'',content:Object.assign({},claimContent),
  snapshot:{patient:{given_name:'Avery',family_name:'Synthetic',mrn:'SYN-MRN'},account}},over||{});
}

// One fresh stub workspace per scenario: the claim screen, the claim editor, and the responses the
// server sent with the claim.
function workspace(replacement,extraDetail){
 const notices=[],chartSections=[],chartVisits=[],focuses=[],handlers={},nodes={};
 const heading={tabIndex:null,focus(options){focuses.push(Object.assign({field:'heading'},options));}};
 const form={values:{},elements:[],dataset:{request:'stable-request'},inserted:'',
  insertAdjacentHTML(position,html){this.inserted+=html;},
  querySelector(selector){
   if(selector==='#claim-editor-heading')return heading;
   const name=/\[name="(.+)"\]/.exec(selector);
   if(!name)return null;
   return {name:name[1],focus(options){focuses.push(Object.assign({field:name[1]},options));},scrollIntoView(){}};
  }};
 const node=id=>nodes[id]||(nodes[id]={id,innerHTML:'',hidden:false,scrollIntoView(){},insertAdjacentHTML(){},replaceChildren(){this.innerHTML='';},
  querySelector(selector){
   if(selector==='#claim-editor-form')return form;
   if(selector==='#claim-editor-heading')return heading;
   return null;
  }});
 const detail=Object.assign({preflight_issues:[],transport:{},history:{items:[]},
  tracking:{reports:[{received_at:'2026-11-08',evidence:{senderid:'SYN-PAYER',sender_name:'Synthetic Payer',status:'R',message:{status:'R',message:'2377 Invalid Subscriber ID'}}}]}},extraDetail||{});
 const context={console,window:{},Map,Set,JSON,Date,Error,RegExp,Array,String,Object,Number,Boolean,Promise,Symbol,Intl,TypeError,Math,
  crypto:{randomUUID:()=>'stable-request'},
  document:{addEventListener:(type,handler)=>{handlers[type]=(handlers[type]||[]).concat(handler);},
   createElement:()=>({dataset:{},isConnected:true,addEventListener(_,callback){this.click=callback;}}),
   querySelector:selector=>selector==='#claim-editor-form'?form:/name="member_id"/.test(selector)?{focus(options){focuses.push(Object.assign({field:'coverage-member_id'},options));}}:null,
   querySelectorAll:()=>[]},
  $:node,esc:v=>String(v==null?'':v),human:v=>String(v==null?'':v).split('_').join(' '),date:v=>String(v),displayDate:v=>String(v),displayStatus:v=>String(v),money:v=>String(v),
  sourceNotice:()=>'',chargeTable:()=>'',billingWrite:()=>true,
  billingField:(name,label,value)=>`<input name="${name}" value="${value==null?'':value}">`,selectField:name=>`<select name="${name}"></select>`,
  claimMdConnectionState:{connected:false},loadClaimMdConnection:async()=>({connected:false}),claimMdConnectionCard:()=>'',startClaimMdTracking(){},showClaimMdClaimActivity:async()=>{},loadEncounterRevenueStatus:async()=>{},
  claimMdClaimLifecycle:()=>'',supportHelpButton:()=>'',billingPayers:[],workspaceResourceAllowed:()=>true,
  showTool(){},showEraAutomation:async()=>{},showRecoupments:async()=>{},showEraBatches:async()=>{},loadClaimmdProviderDefaults:async()=>{},claimmdClaimProviderDefaults:()=>({}),
  me:{role:'billing_staff'},selected:'patient',chartSection:'visits',encounterSection:'charges',activeVisit:{id:'visit'},
  workspace:{patient:{id:'patient'},billing:{accounts:[account]},demographics:{patient_id:'patient',content:{}}},
  setEncounterSection(){},notice:text=>notices.push(String(text)),showChartSection:key=>{context.chartSection=key;chartSections.push(key);},
  selectPatient:async(patient,visit)=>chartVisits.push([patient,visit]),run:fn=>{context.pending=fn();return context.pending;},
  api:async url=>{
   if(url.endsWith('/history'))return {items:[]};
   if(/\/patients\/[^/]+\/billing$/.test(url))return {accounts:[account]};
   if(url.includes('/remittance-sources'))return {items:[]};
   if(url.includes('/remittances'))return {items:[],next_cursor:null};
   if(url.includes('/payers'))return {items:[]};
   if(url.includes('status-counts'))return {counts:{}};
   if(url.includes('/claims')&&url.endsWith('/claims'))return {items:[replacement],next_cursor:null};
   return Object.assign({claim:replacement},detail);
  },
  FormData:class{constructor(target){return Object.entries(target.values||{})[Symbol.iterator]();}}};
 vm.createContext(context);
 vm.runInContext(fs.readFileSync('web/claim-problems.js','utf8'),context);
 vm.runInContext(fs.readFileSync('web/claims.js','utf8'),context);
 return {context,nodes,notices,chartSections,chartVisits,focuses,form,heading,
  async open(){await context.showClaimsWorkspace();await context.showClaim('claim');return this;}};
}
const open=(over,detail)=>workspace(rejectedClaim(over),detail).open();

(async()=>{
 // 1. The box sits at the very top of the claim screen, above the one next step, so the first thing
 // read is what the insurer said and the first button is the one that fixes it.
 const f=await open();
 const html=f.nodes['claims-detail'].innerHTML;
 assert.match(html,/Why it came back/);
 assert.ok(html.indexOf('Why it came back')<html.indexOf('data-claim-primary'),'the plain-words box comes before the next step');
 assert.ok(html.indexOf('Why it came back')<html.indexOf('data-claim-lines'),'and before the charge lines');
 assert.match(html,/does not recognise the member ID/i);
 assert.match(html,/new claim \(code 1\)/,'a pure clearinghouse rejection is explained as a new claim');
 assert.match(html,/>Fix and resend</);
 assert.match(html,/data-claim-fix-field="member_id"/);
 assert.match(html,/The message as it came in/,'the insurer’s own wording is kept alongside the plain words');
 assert.match(html,/2377 Invalid Subscriber ID/);
 // "Fix and resend" is the only thing offered as a next step - nothing else competes with it.
 const openPart=html.slice(0,html.search(/<details class="claim-more"/));
 assert.equal((openPart.match(/class="primary"/g)||[]).length,1,'exactly one primary button on the open screen');
 assert.equal((openPart.match(/>Fix and resend</g)||[]).length,1,'and it is the one that opens the claim to fix it');
 assert.match(html,/data-claim-fix-resend[^>]*>Fix and resend|>Fix and resend</);
 assert.doesNotMatch(html,/data-claimmd-submit|data-claim-release/,'a rejected claim is not offered for sending again');

 // 2. A denial the payer already took says it goes back as a replacement (7) with their number.
 const denied=await open({payer_control_number:'123456700001'});
 assert.match(denied.nodes['claims-detail'].innerHTML,/replacement \(code 7\)/);
 assert.match(denied.nodes['claims-detail'].innerHTML,/123456700001/);

 // 3. A claim with no answer on file yet gets no box at all.
 const quiet=await open({status:'submitted'});
 assert.doesNotMatch(quiet.nodes['claims-detail'].innerHTML,/Why it came back/);

 // 4. "Fix and resend" on a member ID problem opens the insurance, not a box that is not there.
 const fixMember=await open();
 await fixMember.context.beginClaimFix('claim','member_id');
 assert.deepEqual(fixMember.chartSections,['insurance'],'the insurance is opened, because that is where the member ID lives');
 assert.match(fixMember.notices.join(' '),/not typed into the claim/i);
 assert.deepEqual(fixMember.chartVisits,[['patient','visit']],'the linked encounter stays selected');
 let returnedClaimId;
 fixMember.context.openWorklistClaim=async id=>{returnedClaimId=id;};
 const back=fixMember.context.claimChartReturnButton();
 assert.equal(back.dataset.returnToClaim,'claim');
 fixMember.context.selected='other-patient';
 assert.equal(fixMember.context.claimChartReturnButton(),null,'no return button on a different chart');
 fixMember.context.selected='patient';
 await back.click();
 assert.equal(returnedClaimId,'claim','the same claim is reopened and checked again');
 assert.equal(fixMember.context.claimChartReturnButton(),null,'the completed handoff is cleared');
 assert.match(fixMember.notices.join(' '),/new claim \(code 1\)/);
 assert.deepEqual(fixMember.focuses.at(-1),{field:'coverage-member_id',preventScroll:true},'focus lands on the member ID box');

 // 5. A claim-form field is focused on the editor, and the editor explains the resend.
 const fixTax=await open({status:'draft'});
 await fixTax.context.beginClaimFix('claim','tax_id');
 assert.deepEqual(fixTax.focuses.at(-1),{field:'tax_id',preventScroll:true},'the problem field takes focus');
 assert.match(fixTax.form.inserted,/data-claim-fix-notice/);
 assert.match(fixTax.form.inserted,/new claim \(code 1\)/);

 // 6. A claim already on file goes back linked to the original. If the practice's own data cannot
 //    answer, that is a warning and the claim is still opened — never a dead end.
 const refused=workspace(rejectedClaim({payer_control_number:'123456700001'}));
 const refusedDetail={preflight_issues:[],transport:{},tracking:{reports:[]},history:{items:[]}};
 refused.context.api=async url=>{
  if(url.endsWith('/history'))return {items:[]};
  if(/\/patients\/[^/]+\/billing$/.test(url))throw new Error('create a linked replacement rather than another original claim');
  if(url.includes('/remittance-sources'))return {items:[]};
  if(url.includes('/remittances'))return {items:[],next_cursor:null};
  if(url.includes('/payers'))return {items:[]};
  if(url.includes('status-counts'))return {counts:{}};
  if(url.endsWith('/claims'))return {items:[rejectedClaim({payer_control_number:'123456700001'})],next_cursor:null};
  return Object.assign({claim:rejectedClaim({payer_control_number:'123456700001'})},refusedDetail);
 };
 await refused.context.showClaimsWorkspace();
 await refused.context.showClaim('claim');
 await refused.context.beginClaimFix('claim','tax_id');
 assert.match(refused.nodes['claim-editor'].innerHTML,/<form id="claim-editor-form"/,'the claim is still opened rather than refused');
 assert.match(refused.form.inserted,/could not start the linked corrected claim/i,'the refusal is explained as a warning, not thrown at staff');
 assert.match(refused.form.inserted,/replacement \(code 7\)/,'and the way it goes back out is still said');

 // 7. Nobody is hard-stopped: an answer we cannot match still opens the form with focus on it.
 const unknownFix=await open({status:'draft'});
 await unknownFix.context.beginClaimFix('claim','');
 assert.equal(unknownFix.focuses.at(-1).field,'heading','with no field to fix, focus still lands on the form');

 // 8. A crossover claim has no corrected claim to prepare, so no box is offered at all.
 const crossed=await open({status:'rejected',crossover_tracking_only:true,
  snapshot:{patient:{given_name:'Avery',family_name:'Synthetic',mrn:'SYN-MRN'},account,coordination_of_benefits:{
   primary_coverage:{payer:{content:{name:'Synthetic Primary'}}},
   adjudication:{paid_cents:8000,patient_responsibility_cents:2000,payer_control_number:'SYN-PRIMARY-1'},
   payment_date:'2026-11-01',trace:'SYN-TRACE-1',crossover_reference:'SYN-CROSS-1',
   crossover:{remittance_id:'era',payment_date:'2026-11-05',trace:'SYN-TRACE-2',payee_npi:'1234567893',claim:{paid_cents:1200}}}}});
 assert.doesNotMatch(crossed.nodes['claims-detail'].innerHTML,/Why it came back/,'a crossover response is not offered a fix and resend');
 await crossed.context.beginClaimFix('claim','member_id');
 assert.deepEqual(crossed.chartSections,[],'the insurance is not opened for a claim we never sent');
 assert.match(crossed.notices.join(' '),/forwarded by the primary payer/i,'and the screen says why there is nothing to fix');

 // 9. Nothing in the fix flow may refuse staff outright.
 const claims=fs.readFileSync('web/claims.js','utf8');
 const flow=claims.slice(claims.indexOf('async function beginClaimFix'),claims.indexOf('function claimFixMissingPlan'));
 assert.ok(flow.length>500,'the fix flow was found');
 assert.doesNotMatch(flow,/throw new Error/,'the fix flow warns instead of stopping staff');

 // 10. A returned BlueCard claim has one action to review the configured destination.
 const payer={payer_id:'local-payer',payer_code:'22099',payer_name:'Synthetic Local Blue'};
 const eligible={local_blue_route:{eligible:true,options:[payer]}};
 const routed=await open({content:{...claimContent,synthetic_test:true,tax_id_type:'E',external_control_number:'OLD-TEST'}},eligible);
 const returned=routed.nodes['claims-detail'].innerHTML;
 assert.match(returned,/data-claim-local-blue[^>]*>Review local Blue routing</);
 assert.doesNotMatch(returned,/>Fix and resend</);
 await routed.context.beginLocalBlueClaimFix('claim');
 const editor=routed.nodes['claim-editor'].innerHTML;
 assert.match(editor,/<h3>Review local Blue routing<\/h3>/);
 assert.match(editor,/name="local_blue_payer_id" value="local-payer"/);
 assert.match(editor,/Claim destination<\/b> Synthetic Local Blue · 22099/);
 assert.match(editor,/Insurance coverage<\/b> Synthetic Payer/);
 assert.match(editor,/name="local_blue_route_reviewed" required/);
 assert.match(editor,/may return it if billing enrollment is pending/);
 assert.match(editor,/reviewed the billing NPI and tax ID for this claim/);
 assert.match(editor,/previous claim was marked Test/);
 assert.match(editor,/data-parent="claim"/);
 assert.doesNotMatch(routed.form.inserted,/name="synthetic_test"/);
 assert.doesNotMatch(editor,/OLD-TEST|Claim number from a previous system/);
 let saved;
 routed.context.api=async(...args)=>{saved=args;return {id:'live-claim'};};
 routed.context.refreshClaimInContext=async()=>{};
 routed.form.dataset.parent='claim';
 const entered={...claimContent,diagnosis_codes:'M62.81',frequency:'original',synthetic_test:'on',external_control_number:'OLD-TEST',reason:'Checked the local Blue route',local_blue_payer_id:payer.payer_id};
 await assert.rejects(routed.context.saveClaimEditorForm(routed.form,entered),/Confirm the local Blue routing/);
 await assert.rejects(routed.context.saveClaimEditorForm(routed.form,{...entered,local_blue_route_reviewed:'on',local_blue_payer_id:'unknown'}),/Confirm the local Blue routing/);
 assert.equal(saved,undefined);
 await routed.context.saveClaimEditorForm(routed.form,{...entered,local_blue_route_reviewed:'on'});
 assert.equal(saved[0],'/api/v1/patients/patient/billing/accounts/account/claims');
 assert.equal(saved[1],'POST');
 assert.equal(saved[2].parent_id,'claim');
 assert.equal(saved[2].frequency,'original');
 assert.equal(saved[2].local_blue_payer_id,payer.payer_id);
 assert.equal(saved[2].local_blue_route_reviewed,true);
 assert.equal(saved[2].content.synthetic_test,false);
 assert.equal(saved[2].content.external_control_number,'');
 assert.equal(saved[2].content.tax_id_type,'E');
 assert.equal(saved[3],account.version);
 const live=await open({id:'claim',status:'draft',snapshot:{...rejectedClaim().snapshot,claim_routing:{...payer,kind:'bluecard_local'}}});
 const preview=live.nodes['claims-detail'].innerHTML;
 assert.match(preview,/Insurance coverage<\/dt><dd>Synthetic Payer/);
 assert.match(preview,/Claim destination<\/dt><dd>Synthetic Local Blue · 22099/);
 assert.match(preview,/Claim history<\/h3><dl[^>]*data-claim-coverage-and-route/);
 const acceptedEvidence=await open({payer_control_number:'already-accepted'},eligible);
 assert.doesNotMatch(acceptedEvidence.nodes['claims-detail'].innerHTML,/data-claim-local-blue/);
 await assert.rejects(acceptedEvidence.context.beginLocalBlueClaimFix('claim'),/unavailable/);
 console.log('PASS verified local Blue routing prepares a linked live draft and keeps the original coverage visible');
 console.log('PASS a claim that came back explains itself at the top of the claim screen and one button opens the right fix without stopping staff');
})().catch(error=>{console.error(error);process.exitCode=1;});

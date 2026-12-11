import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildReservePublicationPlan} from '../scripts/build-reserve-publication-plan.mjs';
import {readCycleSummary,buildCycleDashboard,buildBootstrapDashboard} from '../scripts/cycle-dashboard.mjs';
import {createPublicationBridge} from '../scripts/publication-bridge-server.mjs';
import {decodeAddress} from '../scripts/prepare-devnet-claim.mjs';
const manifest=JSON.parse(await readFile(new URL('../examples/claim-publication/manifest.json',import.meta.url))),plan=buildReservePublicationPlan(manifest,{distributionNow:0}),codeHash=Buffer.alloc(32,7).toString('base64');
const state={now:String(manifest.opens),paused:false,budget:manifest.budgetAtomic,allocated:manifest.budgetAtomic,claimed:'30000000',expired:'0',sealed:true,closed:false,canceled:false,opens:String(manifest.opens),deadline:String(manifest.deadline),manifest:plan.manifestSha256};
const publicationHistory={completed:plan.steps.length-1,active:null},settlementHistory={completed:false,active:null};
const model=(s=state,extra={})=>buildCycleDashboard(manifest,{report:{state:s,checkedAt:'2026-12-11T15:00:00Z'},publicationHistory,settlementHistory,...extra});
test('dashboard preserves atomic claim totals and separates verified steps from allocation batches',()=>{
 const d=model();assert.equal(d.status,'claims-open');assert.equal(d.totals.claimedAtomic,'30000000');assert.equal(d.totals.unclaimedAtomic,'20000000');assert.equal(d.totals.teamAtomic,'0');assert.equal(d.publication.verifiedSteps,plan.steps.length);assert.equal(d.publication.verifiedBatches,plan.steps.length-2);assert.equal(d.nextAction.kind,'claims');
 const closed=model({...state,now:String(manifest.deadline),closed:true,expired:'20000000'},{settlementHistory:{completed:true,active:null}});assert.equal(closed.status,'settled');assert.equal(closed.totals.unclaimedAtomic,'0');assert.equal(closed.totals.teamAtomic,'20000000');assert.equal(closed.settlementVerified,true);
});
test('next action follows contract clock boundaries and pending journals take priority',()=>{
 assert.equal(model({...state,now:String(manifest.opens-1)}).status,'opening-soon');assert.equal(model({...state,now:String(manifest.deadline)}).nextAction.kind,'settle');assert.equal(model({...state,paused:true}).status,'paused');
 assert.equal(model(state,{publicationHistory:{...publicationHistory,active:{txHash:'a'}}}).nextAction.kind,'reconcile-publication');assert.equal(model(state,{settlementHistory:{completed:false,active:{txHash:'a'}}}).nextAction.kind,'reconcile-settlement');
 assert.equal(model({...state,canceled:true}).status,'canceled');assert.equal(model({...state,closed:true,expired:'20000000'}).status,'closed-unverified');
});
test('unpublished cycles show creation, batches, sealing and allocation acknowledgement without authorizing calls',()=>{
 const h={completed:-1,active:null},empty={now:String(manifest.opens-100),paused:false,budget:'0',allocated:'0',claimed:'0',expired:'0',sealed:false,closed:false,canceled:false};
 assert.match(model(empty,{publicationHistory:h}).nextAction.label,/creation/);assert.equal(model(empty,{publicationHistory:h,allocationAccepted:false}).nextAction.kind,'review-allocations');
 const partial={...state,now:String(manifest.opens-100),claimed:'0',sealed:false,allocated:'10000000'};assert.match(model(partial,{publicationHistory:h}).nextAction.label,/batch/);assert.equal(model(partial,{publicationHistory:h}).totals.unallocatedAtomic,'40000000');assert.equal(model(partial,{publicationHistory:h}).totals.unclaimedAtomic,'10000000');
 assert.match(model({...partial,allocated:manifest.budgetAtomic},{publicationHistory:h}).nextAction.label,/sealing/);assert.equal(model({...partial,now:String(manifest.opens)},{publicationHistory:h}).status,'publication-window-missed');
 assert.equal('call'in model(empty,{publicationHistory:h}),false);
});
test('unavailable or contradictory data cannot become zero totals or a completed dashboard',()=>{
 const unavailable=buildCycleDashboard(manifest,{error:'VM unavailable',publicationHistory,settlementHistory});assert.equal(unavailable.totals,null);assert.equal(unavailable.checkedAt,null);assert.equal(unavailable.nextAction.kind,'refresh');
 const pending=buildCycleDashboard(manifest,{error:'VM unavailable',publicationHistory:{...publicationHistory,active:{}},settlementHistory});assert.equal(pending.nextAction.kind,'reconcile-publication');
 for(const changes of [{claimed:'50000001'},{expired:'1'},{allocated:'1'},{budget:'1'},{manifest:'00'.repeat(32)},{opens:'1'},{paused:undefined}])assert.throws(()=>model({...state,...changes}));
 assert.throws(()=>model(state,{settlementHistory:{completed:true,active:null}}));
});
function reader(options={}){
 let clock=0,allocationQueries=0;
 const read=async(url,body)=>{
  if(url.endsWith('/network/config'))return {data:{config:{erd_chain_id:options.mainnet?'1':'D'}}};
  if(url.includes('/accounts/'))return {address:manifest.contract,ownerAddress:manifest.owner,codeHash:options.wrongCode?'wrong':codeHash,isUpgradeable:!!options.wrongMetadata,isReadable:true,isPayable:false,isPayableBySmartContract:false};
  if(url.includes('/tokens/'))return {identifier:manifest.token,decimals:6};
  const map={getDistributionTime:'now',isPaused:'paused',getBudget:'budget',getAllocated:'allocated',getClaimedTotal:'claimed',getExpired:'expired',isSealed:'sealed',isClosed:'closed',isCanceled:'canceled',getOpens:'opens',getDeadline:'deadline',getManifest:'manifest'};let bytes;
  if(body.funcName==='getAllocation'){allocationQueries++;throw Error('Dashboard must not scan wallets');}
  if(body.funcName==='getRewardToken')bytes=Buffer.from(manifest.token);
  else if(body.funcName==='getTeamWallet')bytes=decodeAddress(options.wrongTeam?manifest.owner:manifest.team);
  else if(body.funcName==='getManifest')bytes=Buffer.from(state.manifest,'hex');
  else{let n=state[map[body.funcName]];if(body.funcName==='getDistributionTime')clock++;if(options.changing&&body.funcName==='getClaimedTotal'&&clock>1)n='30000001';if(options.failure)throw Error('VM unavailable');n=typeof n==='boolean'?(n?1n:0n):BigInt(n);const hex=n.toString(16);bytes=n===0n?Buffer.alloc(0):Buffer.from(hex.padStart(hex.length+hex.length%2,'0'),'hex');}
  return {code:'successful',data:{data:{returnCode:'ok',returnData:[bytes.toString('base64')]}}};
 };return {read,queries:()=>allocationQueries};
}
test('aggregate reader checks deployment identity and stable totals without wallet queries',async()=>{
 const r=reader(),report=await readCycleSummary(manifest,{expectedCodeHash:codeHash,read:r.read});assert.equal(report.state.claimed,'30000000');assert.equal(r.queries(),0);
 for(const options of [{mainnet:true},{wrongCode:true},{wrongMetadata:true},{wrongTeam:true},{changing:true},{failure:true}])await assert.rejects(()=>readCycleSummary(manifest,{expectedCodeHash:codeHash,read:reader(options).read}));
});
test('bootstrap dashboard covers deployment and setup without invented claim totals',()=>{
 const p={deployment:{token:'PITTZTEST-db8f43'},source:{publicationTransactions:19,positiveWalletCount:833}},deployment={history:{completed:false,active:null,deployedAddress:null}},setup={history:null};
 assert.equal(buildBootstrapDashboard(p,deployment,setup).status,'deployment-needed');assert.equal(buildBootstrapDashboard(p,{history:{...deployment.history,active:{}}},setup).nextAction.kind,'reconcile-deployment');
 const d={history:{completed:true,active:null,deployedAddress:manifest.contract}};assert.equal(buildBootstrapDashboard(p,d,{history:{completed:0,active:null}}).nextAction.kind,'setup');assert.match(buildBootstrapDashboard(p,d,{history:{completed:1,active:null}}).nextAction.label,/funding/);assert.equal(buildBootstrapDashboard(p,d,{history:{completed:1,active:{}}}).nextAction.kind,'reconcile-setup');const ready=buildBootstrapDashboard(p,d,{history:{completed:2,active:null}});assert.equal(ready.nextAction.kind,'configure-cycle');assert.equal(ready.totals,null);assert.equal(ready.publication.totalSteps,19);assert.equal(ready.publication.plannedWallets,833);
});
test('authenticated dashboard endpoint remains read-only and failures retain journal progress',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'pittz-dashboard-'));t.after(()=>rm(dir,{recursive:true,force:true}));let failed=false;
 const bridge=createPublicationBridge({manifest,journalPath:join(dir,'journal.jsonl'),expectedCodeHash:codeHash,assets:'.',dashboardCheck:async()=>{if(failed)throw Error('Gateway unavailable');return {state,checkedAt:'2026-12-11T15:00:00Z'};}}),origin=await bridge.listen();t.after(()=>new Promise(r=>bridge.server.close(r)));
 const read=async token=>fetch(origin+'/api/dashboard',{method:'POST',headers:{'Content-Type':'application/json',Origin:origin,Authorization:'Bearer '+token},body:'{}'});
 assert.equal((await read('wrong')).status,403);const ok=await read(bridge.token);assert.equal(ok.status,200);assert.equal((await ok.json()).totals.claimedAtomic,'30000000');failed=true;const d=await(await read(bridge.token)).json();assert.equal(d.totals,null);assert.equal(d.error,'Gateway unavailable');assert.equal(d.publication.verifiedSteps,0);await assert.rejects(()=>readFile(join(dir,'journal.jsonl')),/ENOENT/);
});
test('dashboard reads neither block nor release the transaction operation lock',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'pittz-dashboard-lock-'));t.after(()=>rm(dir,{recursive:true,force:true}));let enter;const entered=new Promise(r=>{enter=r;});let release;const blocked=new Promise(r=>{release=r;});
 const initial={now:String(manifest.opens-100),paused:false,reserveFunded:true,nextWeek:manifest.scheduleWeek,scheduledBudget:manifest.budgetAtomic,reserve:manifest.budgetAtomic,nextOpens:'0',budget:'0',allocated:'0',sealed:false,closed:false,canceled:false,allocations:manifest.allocations.map(()=> '0')};
 const bridge=createPublicationBridge({manifest,journalPath:join(dir,'journal.jsonl'),expectedCodeHash:codeHash,assets:'.',check:async()=>{enter();await blocked;return {state:initial};},dashboardCheck:async()=>({state,checkedAt:'2026-12-11T15:00:00Z'})}),origin=await bridge.listen();t.after(()=>{release();return new Promise(r=>bridge.server.close(r));});
 const post=path=>fetch(origin+path,{method:'POST',headers:{'Content-Type':'application/json',Origin:origin,Authorization:'Bearer '+bridge.token},body:'{}'});
 const first=post('/api/review');await entered;assert.equal((await post('/api/dashboard')).status,200);assert.equal((await post('/api/review')).status,409);release();assert.equal((await first).status,200);
});

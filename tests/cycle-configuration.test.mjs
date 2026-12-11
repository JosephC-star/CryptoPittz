import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm,stat,readdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildWeeklyOperatorReview} from '../scripts/build-weekly-operator-review.mjs';
import {operatorInputs} from './helpers/operator-review-fixture.mjs';
import {buildLargeRehearsal,REHEARSAL} from '../scripts/build-large-rehearsal.mjs';
import {setupChoice} from '../scripts/check-large-rehearsal.mjs';
import {createCycleConfiguration} from '../scripts/cycle-configuration.mjs';
import {centralDateTimeToUnix} from '../src/features/pittz-publisher/cycle-time.js';
import {createDeploymentBridge} from '../scripts/deployment-bridge-server.mjs';
import {buildDeploymentCall} from '../scripts/deployment-controller.mjs';
import {appendDeployment} from '../scripts/deployment-journal.mjs';
import {digest} from '../scripts/build-large-rehearsal.mjs';
import {appendSetup} from '../scripts/setup-receipt-journal.mjs';
import {setupCalls} from '../src/features/pittz-publisher/setup-policy.js';
const wasm=Buffer.from((await readFile(new URL('./helpers/rehearsal-wasm.base64',import.meta.url),'utf8')).trim(),'base64');
const pkg=buildWeeklyOperatorReview(operatorInputs(false)),plan=buildLargeRehearsal(pkg,wasm),contract='erd1qqqqqqqqqqqqqpgq42424242424242424242424242424242424qwqxz76';
const funded={total:plan.reserveAtomic,reserve:plan.reserveAtomic,budgets:plan.scheduleAtomic,nextWeek:'1',nextOpens:'0',cycleBudget:'0',now:'1797000000',funded:true,paused:false};
async function fixture(t){
 const dir=await mkdtemp(join(tmpdir(),'pittz-config-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const env={contract,state:structuredClone(funded),clock:1000,starts:0};
 const check=async c=>({contract:c,setupSha256:plan.setupSha256,state:structuredClone(env.state),...setupChoice(plan,c,env.state)});
 const options={plan,pkg,wasm,path:join(dir,'cycle.json'),getReady:async()=>env.contract,check,clock:()=>env.clock,startPublisher:async configured=>{env.starts++;assert.equal(configured.manifest.contract,contract);return {url:'http://127.0.0.1:4318/#session='+'ab'.repeat(32)};}};
 const api=createCycleConfiguration(options),dates={opens:Number(funded.now)+14400,deadline:Number(funded.now)+15600};return {env,options,api,dates,dir,check};
}
const confirm=(api,r)=>api('/confirm',{ticket:r.ticket,reviewSha256:r.reviewSha256,acknowledgeTestOnly:true});
test('Central-time conversion is explicit, DST-aware and rejects invalid or ambiguous input',()=>{
 assert.equal(centralDateTimeToUnix('2026-12-10T12:00'),Date.parse('2026-12-10T18:00:00Z')/1000);assert.equal(centralDateTimeToUnix('2026-07-10T12:00'),Date.parse('2026-07-10T17:00:00Z')/1000);
 for(const v of ['2026-11-01T01:30','2026-03-08T02:30','2026-02-31T12:00','2026-12-10T25:00','bad','2026-12-10'])assert.throws(()=>centralDateTimeToUnix(v));
});
test('retained allocation preview is available before funding but cannot prepare a cycle',async t=>{
 const {api,env,dates,options}=await fixture(t);env.contract=null;const s=await api('/status');assert.equal(s.available,false);assert.equal(s.configured,false);assert.equal(s.source.reviewSha256,pkg.reviewSha256);const rows=await api('/source',{page:0,search:''});assert.ok(rows.wallets.length>0&&rows.wallets.length<=25);assert.equal((await api('/source',{page:0,search:'notawallet'})).count,0);await assert.rejects(()=>api('/review',dates),/deployment/);await assert.rejects(()=>readFile(options.path),/ENOENT/);assert.equal(env.starts,0);
});
test('review and final confirmation bind dates, budget and exact allocations; save survives restart',async t=>{
 const {api,env,dates,options,dir}=await fixture(t);const r=await api('/review',dates);assert.equal(r.budgetAtomic,plan.scheduleAtomic[0]);assert.equal(r.wallets,pkg.review.totals.positiveAmountWalletCount);assert.equal(env.starts,0);await assert.rejects(()=>confirm(api,{...r,reviewSha256:'00'.repeat(32)}),/acknowledgement/);
 env.state.now=String(BigInt(env.state.now)+60n);const result=await confirm(api,r);assert.equal(result.summary.reviewSha256,r.reviewSha256);assert.equal(result.saved,true);assert.equal((await stat(options.path)).mode&0o777,0o600);assert.deepEqual(await readdir(dir),['cycle.json']);
 await assert.rejects(()=>api('/review',dates),/already saved/);const restarted=createCycleConfiguration(options);assert.equal((await restarted('/status')).summary.manifestSha256,r.manifestSha256);await restarted('/open');await restarted('/open');assert.equal(env.starts,1);
});
test('insufficient reserve, pause, invalid dates and publication lead-time changes block saving',async t=>{
 const {api,env,dates,options}=await fixture(t);
 for(const d of [{...dates,opens:Number(funded.now)+100},{...dates,deadline:dates.opens},{...dates,deadline:dates.opens+7*86400}])await assert.rejects(()=>api('/review',d));
 const r=await api('/review',dates);env.state.reserve='1';await assert.rejects(()=>confirm(api,r),/funded/);env.state=structuredClone(funded);env.state.paused=true;await assert.rejects(()=>confirm(api,r),/funded/);env.state=structuredClone(funded);env.state.now=String(dates.opens-100);await assert.rejects(()=>confirm(api,r),/three hours/);await assert.rejects(()=>readFile(options.path),/ENOENT/);
});
test('expired review, changed deployment and truncated configuration remain blocked',async t=>{
 const {api,env,dates,options}=await fixture(t);const r=await api('/review',dates);env.clock+=180001;await assert.rejects(()=>confirm(api,r),/Fresh cycle/);env.clock=1000;env.contract=REHEARSAL.originalContract;await assert.rejects(()=>confirm(api,r),/Deployment changed/);env.contract=contract;await writeFile(options.path,'{"partial":');await assert.rejects(()=>api('/status'));
});
test('recovered confirmation never overwrites a saved package and no wallet action starts automatically',async t=>{
 const {api,dates,env,options}=await fixture(t);await assert.rejects(()=>api('/open'),/confirm/);const r=await api('/review',dates);await confirm(api,r);const before=await readFile(options.path,'utf8');await assert.rejects(()=>confirm(api,r),/already saved/);assert.equal(await readFile(options.path,'utf8'),before);assert.equal(env.starts,0);const status=await api('/status');assert.equal(status.configured,true);assert.equal(status.summary.opens,dates.opens);
});
test('HTTP cycle routes enforce session and strict inputs while deployment is blocked',async t=>{
 const {dir}=await fixture(t),bridge=createDeploymentBridge({plan,pkg,wasm,journalPath:join(dir,'deploy.jsonl'),assets:'.'}),origin=await bridge.listen();t.after(()=>new Promise(r=>bridge.server.close(r)));
 const post=(route,body={},token=bridge.token)=>fetch(origin+'/api/cycle'+route,{method:'POST',headers:{'Content-Type':'application/json',Origin:origin,Authorization:'Bearer '+token},body:JSON.stringify(body)});
 assert.equal((await post('/status',{},'wrong')).status,403);assert.equal((await(await post('/status')).json()).available,false);assert.equal((await post('/source',{page:0,search:''})).status,200);assert.deepEqual((await Promise.all([post('/status'),post('/source',{page:0,search:''})])).map(r=>r.status),[200,200]);assert.equal((await post('/source',{page:-1,search:''})).status,400);assert.equal((await post('/review',{privateKey:'forbidden'})).status,400);assert.equal((await post('/review',{opens:1,deadline:2})).status,400);
});
async function verifiedJournals(path){
 const call=buildDeploymentCall(plan,pkg,wasm),binding=digest({setupSha256:plan.setupSha256,call}),hash='ab'.repeat(32);await appendDeployment(path,binding,{kind:'prepare',nonce:1,predictedAddress:contract});await appendDeployment(path,binding,{kind:'attach',txHash:hash});await appendDeployment(path,binding,{kind:'receipt',txHash:hash,status:'success'});await appendDeployment(path,binding,{kind:'resolve',proof:{contract,deployTxHash:hash,codeHash:REHEARSAL.codeHash,owner:REHEARSAL.owner,token:REHEARSAL.token,team:REHEARSAL.team,metadata:'0400'}});
 const fresh={total:'0',reserve:'0',nextWeek:'0',nextOpens:'0',cycleBudget:'0',now:funded.now,funded:false,paused:false},scheduled={...fresh,total:plan.reserveAtomic,budgets:plan.scheduleAtomic,ownerTokenBalance:plan.reserveAtomic},calls=setupCalls({...plan,contract});
 for(let step=0;step<2;step++){
  const txHash=(step?'cd':'ef').repeat(32);await appendSetup(path+'.setup.jsonl',plan,contract,{kind:'prepare',step,nonce:step+2,state:step?scheduled:fresh});await appendSetup(path+'.setup.jsonl',plan,contract,{kind:'attach',txHash});await appendSetup(path+'.setup.jsonl',plan,contract,{kind:'receipt',receipt:{txHash,status:'success',...calls[step],nonce:step+2}});await appendSetup(path+'.setup.jsonl',plan,contract,{kind:'resolve',state:step?funded:scheduled,...(step?{proof:{txHash,contract,owner:REHEARSAL.owner,token:REHEARSAL.token,amountAtomic:plan.reserveAtomic,balanceAtomic:plan.reserveAtomic}}:{})});
 }
}
test('verified setup hands a confirmed package to a separate authenticated publisher without terminal commands',async t=>{
 const {dir,check,dates}=await fixture(t),journalPath=join(dir,'deploy.jsonl');await verifiedJournals(journalPath);const bridge=createDeploymentBridge({plan,pkg,wasm,journalPath,assets:'.',setupCheck:check}),origin=await bridge.listen();t.after(()=>new Promise(r=>bridge.server.close(r)));
 const post=async(route,body={})=>{const r=await fetch(origin+'/api/cycle'+route,{method:'POST',headers:{'Content-Type':'application/json',Origin:origin,Authorization:'Bearer '+bridge.token},body:JSON.stringify(body)});const d=await r.json();assert.equal(r.status,200,JSON.stringify(d));return d;};
 const r=await post('/review',dates);await post('/confirm',{ticket:r.ticket,reviewSha256:r.reviewSha256,acknowledgeTestOnly:true});const opened=await post('/open'),url=new URL(opened.url),token=url.hash.slice('#session='.length);
 const status=await fetch(url.origin+'/api/status',{method:'POST',headers:{'Content-Type':'application/json',Origin:url.origin,Authorization:'Bearer '+token},body:'{}'});assert.equal(status.status,200);const configured=await status.json();assert.equal(configured.contract,contract);assert.equal(configured.cycle,'1');assert.equal(configured.operatorReview.accepted,false);assert.equal(configured.history.active,null);assert.equal(configured.history.completed,-1);assert.equal((await post('/open')).url,opened.url);
});

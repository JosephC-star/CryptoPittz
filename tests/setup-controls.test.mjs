import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildWeeklyOperatorReview} from '../scripts/build-weekly-operator-review.mjs';
import {operatorInputs} from './helpers/operator-review-fixture.mjs';
import {buildLargeRehearsal,REHEARSAL} from '../scripts/build-large-rehearsal.mjs';
import {setupChoice} from '../scripts/check-large-rehearsal.mjs';
import {createSetupController,verifyFunding} from '../scripts/setup-controller.mjs';
import {replaySetup,readJournal} from '../scripts/setup-receipt-journal.mjs';
import {createPublisherClient} from '../src/features/pittz-publisher/bridge.js';
import {setupCalls,validateSetupCall} from '../src/features/pittz-publisher/setup-policy.js';
import {createDeploymentBridge} from '../scripts/deployment-bridge-server.mjs';
const wasm=Buffer.from((await readFile(new URL('./helpers/rehearsal-wasm.base64',import.meta.url),'utf8')).trim(),'base64'),pkg=buildWeeklyOperatorReview(operatorInputs(false)),plan=buildLargeRehearsal(pkg,wasm);
const contract='erd1qqqqqqqqqqqqqpgq42424242424242424242424242424242424qwqxz76',calls=setupCalls({...plan,contract}),b64=s=>Buffer.from(s).toString('base64');
const fresh={total:'0',reserve:'0',nextWeek:'0',nextOpens:'0',cycleBudget:'0',now:'1000',funded:false,paused:false};
const scheduled={...fresh,total:plan.reserveAtomic,budgets:plan.scheduleAtomic,ownerTokenBalance:plan.reserveAtomic};
const funded={...scheduled,reserve:plan.reserveAtomic,nextWeek:'1',funded:true};
async function fixture(t,overrides={}){
 const dir=await mkdtemp(join(tmpdir(),'pittz-setup-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const env={state:structuredClone(fresh),nonce:60,contract,receiptStatus:'success',balance:plan.reserveAtomic,mutateReceipt:null,failProof:false,beforeSend:null,signs:0,sends:0,signError:false};const receipts=new Map();
 const check=async c=>({contract:c,setupSha256:plan.setupSha256,state:structuredClone(env.state),...setupChoice(plan,c,env.state)});
 const read=async url=>{
  if(url.endsWith('/nonce'))return {code:'successful',data:{nonce:env.nonce}};
  if(url.endsWith('/accounts/'+REHEARSAL.owner))return {address:REHEARSAL.owner,nonce:env.nonce};
  if(url.includes('/tokens/'))return {identifier:REHEARSAL.token,balance:env.balance};
  const hash=url.split('/').pop().split('?')[0],r=receipts.get(hash);if(!r)throw Error('Missing mocked receipt');
  const tx={hash,txHash:hash,...r,status:env.receiptStatus,results:[],pendingResults:env.failProof};env.mutateReceipt?.(tx);
  return url.includes('/transaction/')?{code:'successful',data:{transaction:tx}}:tx;
 };
 const options={plan,journalPath:join(dir,'setup.jsonl'),getContract:async()=>env.contract,check,read,...overrides},api=createSetupController(options);
 const stop=new Map(),wallet={async review(call){validateSetupCall(call,{...plan,contract});return {nonce:env.nonce,spec:{gasLimit:60000000,gasPrice:1000000000},call};},async recheck(r){assert.equal(env.nonce,r.nonce);},async sign(r){env.signs++;if(env.signError)throw Error('Canceled');env.beforeSend?.();return r;},async validateSigned(){},async send(r){env.sends++;const hash=(env.sends===1?'ab':'cd').repeat(32);receipts.set(hash,{...r.call,data:b64(r.call.data),nonce:r.nonce});env.nonce++;env.state=structuredClone(r.call.data.startsWith('appendSchedule')?scheduled:funded);return hash;}};
 const request=async(path,body)=>{const result=await api(path.slice('/api'.length),body);if((env.losePrepare&&path==='/api/prepare')||(env.loseAttach&&path==='/api/attach')){env.losePrepare=false;env.loseAttach=false;throw Error('Lost acknowledgement');}return result;},client=createPublisherClient({request,wallet,stopStore:{getItem:k=>stop.get(k),setItem:(k,v)=>stop.set(k,v),removeItem:k=>stop.delete(k)}});
 const ack=async()=>{const s=await api('/status',{});await api('/acknowledge',{reviewSha256:s.binding,acknowledgeTestOnly:true});};
 return {api,client,env,ack,options,receipts};
}
test('setup browser policy permits only the reviewed test schedule and exact reserve transfer',()=>{
 for(const call of calls)assert.equal(validateSetupCall(call,{...plan,contract}),true);
 for(const c of [{...calls[0],chainID:'1'},{...calls[1],value:'1'},{...calls[1],receiver:REHEARSAL.team},{...calls[1],data:calls[1].data.replace('05f5e100','01')},{...calls[1],data:calls[1].data+'@00'}])assert.throws(()=>validateSetupCall(c,{...plan,contract}));
 for(const change of [{contract:REHEARSAL.originalContract},{scheduleAtomic:['1','2'],reserveAtomic:'3'},{reserveAtomic:'1'},{reserveAtomic:'33000000000001'}])assert.throws(()=>setupCalls({...plan,contract,...change}));
});
test('schedule then funding require separate signatures, receipts, state and actual token balance',async t=>{
 const {api,client,env,ack,options}=await fixture(t);await assert.rejects(()=>client.review(),/acknowledge/);await ack();
 const a=await client.review();assert.equal(a.step,0);assert.deepEqual(a.call,calls[0]);await client.submit();assert.equal(env.signs,1);assert.equal((await client.reconcile()).completed,1);
 const b=await client.review();assert.equal(b.step,1);assert.deepEqual(b.call,calls[1]);await client.submit();assert.equal(env.signs,2);
 env.balance='1';await assert.rejects(()=>client.reconcile(),/balance/);assert.equal((await api('/status',{})).history.completed,1);
 env.balance=plan.reserveAtomic;assert.equal((await client.reconcile()).completed,2);await assert.rejects(()=>client.review(),/existing/);assert.equal(env.sends,2);
 const restarted=createSetupController(options);assert.equal((await restarted('/status',{})).history.completed,2);
 const events=await readJournal(options.journalPath);events[0].nonce++;assert.throws(()=>replaySetup(plan,contract,events),/integrity/);
});
test('canceled signing retains a durable stop and explicit same-nonce recovery',async t=>{
 const {api,client,env,ack}=await fixture(t);await ack();await client.review();env.signError=true;await assert.rejects(()=>client.submit(),/Canceled/);assert.equal((await api('/status',{})).history.status,'signing-outcome-unknown');assert.equal(env.sends,0);await assert.rejects(()=>client.review(),/reconciliation/);await assert.rejects(()=>client.reconcile(),/No captured/);
 env.signError=false;const retry=await client.reviewRetry();assert.equal(retry.nonce,60);await client.submit();assert.equal((await client.reconcile()).completed,1);assert.equal(env.sends,1);
});
test('changed nonce and paused setup block signing or send',async t=>{
 const {api,client,env,ack}=await fixture(t);await ack();const r=await client.review();env.nonce++;await assert.rejects(()=>api('/prepare',{ticket:r.ticket,nonce:r.nonce}),/nonce/);env.nonce--;
 env.beforeSend=()=>{env.state={...fresh,paused:true};};await assert.rejects(()=>client.submit(),/available/);assert.equal(env.sends,0);assert.ok((await api('/status',{})).history.active);
 env.state=structuredClone(fresh);env.nonce++;await assert.rejects(()=>client.reviewRetry(),/recovery/);
});
test('pending, failed and mismatched receipts cannot complete a setup step',async t=>{
 const {api,client,env,ack}=await fixture(t);await ack();await client.review();await client.submit();env.receiptStatus='pending';assert.equal((await client.reconcile()).status,'pending');env.mutateReceipt=tx=>{tx.receiver=REHEARSAL.team;};env.receiptStatus='success';await assert.rejects(()=>client.reconcile(),/differs/);env.mutateReceipt=null;env.receiptStatus='fail';assert.equal((await client.reconcile()).status,'failed-review');await assert.rejects(()=>client.reviewRetry(),/existing/);assert.equal((await api('/status',{})).history.completed,0);
});
test('setup remains unavailable before verified deployment, including through the HTTP bridge',async t=>{
 const {api,env}=await fixture(t);env.contract=null;assert.equal((await api('/status',{})).available,false);await assert.rejects(()=>api('/review',{}),/deployment/);
 const dir=await mkdtemp(join(tmpdir(),'pittz-setup-http-'));t.after(()=>rm(dir,{recursive:true,force:true}));const bridge=createDeploymentBridge({plan,pkg,wasm,journalPath:join(dir,'deploy.jsonl'),assets:'.'}),origin=await bridge.listen();t.after(()=>new Promise(r=>bridge.server.close(r)));
 const post=(path,body={})=>fetch(origin+'/api/setup'+path,{method:'POST',headers:{'Content-Type':'application/json',Origin:origin,Authorization:'Bearer '+bridge.token},body:JSON.stringify(body)});
 const response=await post('/status');assert.equal(response.status,200);assert.equal((await response.json()).available,false);assert.equal((await post('/review')).status,400);assert.equal((await post('/status',{privateKey:'forbidden'})).status,400);
});
test('funding proof rejects wrong amount, wrong token, pending execution and failed results',()=>{
 const hash='ab'.repeat(32),tx={txHash:hash,status:'success',sender:REHEARSAL.owner,receiver:contract,value:'0',nonce:61,data:b64(calls[1].data),results:[]},balance={identifier:REHEARSAL.token,balance:plan.reserveAtomic};assert.equal(verifyFunding(tx,hash,calls[1],61,plan,balance).amountAtomic,plan.reserveAtomic);
 for(const change of [{nonce:60},{pendingResults:true},{data:b64(calls[1].data.replace('05f5e100','01'))},{results:[{status:'pending'}]},{results:[{status:'success',returnCode:'bad'}]},{logs:{events:[{identifier:'signalError'}]}}])assert.throws(()=>verifyFunding({...tx,...change},hash,calls[1],61,plan,balance));
 assert.throws(()=>verifyFunding(tx,hash,calls[1],61,plan,{...balance,identifier:'BONEZ-real'}));
});
test('insufficient owner test tokens block funding review before a wallet signature',async t=>{
 const {client,env,ack}=await fixture(t);await ack();await client.review();await client.submit();await client.reconcile();env.state.ownerTokenBalance='1';await assert.rejects(()=>client.review(),/Owner needs/);assert.equal(env.signs,1);assert.equal(env.sends,1);
});
test('lost prepare acknowledgement cannot open the wallet and restart preserves the stop',async t=>{
 const {api,client,env,ack,options}=await fixture(t);await ack();await client.review();env.losePrepare=true;await assert.rejects(()=>client.submit(),/Lost/);assert.ok((await api('/status',{})).history.active);assert.equal(env.signs,0);await assert.rejects(()=>client.review(),/reconciliation/);
 const restart=createSetupController(options);await assert.rejects(()=>restart('/review',{}),/acknowledge/);await assert.rejects(()=>restart('/reconcile',{}),/No captured/);
});
test('lost attach acknowledgement reconciles the saved hash without sending again',async t=>{
 const {api,client,env,ack}=await fixture(t);await ack();await client.review();env.loseAttach=true;await assert.rejects(()=>client.submit(),/Lost/);assert.equal(env.sends,1);assert.equal((await client.reconcile()).completed,1);assert.equal(env.sends,1);assert.equal((await api('/status',{})).history.active,null);
});

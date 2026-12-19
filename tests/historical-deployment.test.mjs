import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildWeeklyOperatorReview} from '../scripts/build-weekly-operator-review.mjs';
import {operatorInputs} from './helpers/operator-review-fixture.mjs';
import {buildLargeRehearsal,REHEARSAL} from '../scripts/build-large-rehearsal.mjs';
import {buildDeploymentCall,createDeploymentController} from '../scripts/deployment-controller.mjs';
import {verifyHistoricalDeployment,validateHistoricalProof,HISTORICAL} from '../src/features/pittz-publisher/historical-deployment.js';
import {createDeploymentBridge} from '../scripts/deployment-bridge-server.mjs';
import {createPublisherClient} from '../src/features/pittz-publisher/bridge.js';
const wasm=Buffer.from((await readFile(new URL('./helpers/rehearsal-wasm.base64',import.meta.url),'utf8')).trim(),'base64'),pkg=buildWeeklyOperatorReview(operatorInputs(false)),plan=buildLargeRehearsal(pkg,wasm),call=buildDeploymentCall(plan,pkg,wasm),txHash='ab'.repeat(32);
function reads(){
 const env={nonce:51,mainnet:false,deployed:false,cap:60000000,alter:()=>{},calls:[]};
 const read=async url=>{
  env.calls.push(url);assert.equal(url.includes('/transaction/cost'),false);
  if(url.endsWith('/network/config'))return {data:{config:{erd_chain_id:env.mainnet?'1':'D'}}};
  if(url.endsWith('/nonce'))return {code:'successful',data:{nonce:env.nonce}};
  if(url.includes('/accounts/'+HISTORICAL.contract)){const a={address:HISTORICAL.contract,ownerAddress:REHEARSAL.owner,codeHash:HISTORICAL.codeHash,code:wasm.toString('hex'),deployTxHash:HISTORICAL.txHash,isUpgradeable:false,isReadable:true,isPayable:false,isPayableBySmartContract:false};env.alter(a,'account');return a;}
  if(url.includes('/transactions/'+HISTORICAL.txHash)){const t={txHash:HISTORICAL.txHash,...call,nonce:40,data:Buffer.from(call.data).toString('base64'),status:'success',gasUsed:40541140,gasLimit:45000000,gasPrice:1000000000,results:[]};env.alter(t,'baseline');return t;}
  if(url.includes('/transaction/'+HISTORICAL.txHash)){const t={hash:HISTORICAL.txHash,...call,nonce:40,data:Buffer.from(call.data).toString('base64'),status:'success'};env.alter(t,'receipt');return {code:'successful',data:{transaction:t}};}
  if(url.includes('/accounts/'+REHEARSAL.owner))return {address:REHEARSAL.owner,nonce:env.nonce};
  if(url.includes('/transaction/'+txHash))return {code:'successful',data:{transaction:{hash:txHash,...call,nonce:51,data:Buffer.from(call.data).toString('base64'),status:'success',gasLimit:env.cap,gasPrice:1000000000}}};
  return env.deployed?{deployTxHash:txHash}:{address:url.split('/').pop(),nonce:0,balance:'0',timestamp:0,timestampMs:0};
 };return {env,read};
}
async function fixture(t){
 const dir=await mkdtemp(join(tmpdir(),'pittz-fallback-'));t.after(()=>rm(dir,{recursive:true,force:true}));const {read,env}=reads();
 const options={plan,pkg,wasm,journalPath:join(dir,'deploy.jsonl'),read,verify:async contract=>({contract,setupSha256:plan.setupSha256,status:'append-schedule-candidate'})},api=createDeploymentController(options);
 const status=await api('/api/status',{});await api('/api/acknowledge',{reviewSha256:status.binding,acknowledgeTestOnly:true});return {api,env,read,options};
}
const mode={estimateMode:'historical-devnet',acknowledgeHistorical:true};
test('historical verifier binds exact calldata, original receipt, code, metadata and measured gas',async()=>{
 const {env,read}=reads();const proof=await verifyHistoricalDeployment(call,read);assert.equal(validateHistoricalProof(proof),true);assert.equal(proof.maxGasLimit,60000000);assert.equal(env.calls.length,5);assert.throws(()=>validateHistoricalProof({...proof,maxGasLimit:600000000}));
 for(const alter of [(v,k)=>{if(k==='account')v.isUpgradeable=true;},(v,k)=>{if(k==='account')v.code='00';},(v,k)=>{if(k==='baseline')v.gasUsed++;},(v,k)=>{if(k==='baseline')v.gasLimit++;},(v,k)=>{if(k==='baseline')v.receiver=REHEARSAL.team;},(v,k)=>{if(k==='receipt')v.status='fail';}]){
  const r=reads();r.env.alter=alter;await assert.rejects(()=>verifyHistoricalDeployment(call,r.read));
 }
 const r=reads();r.env.mainnet=true;await assert.rejects(()=>verifyHistoricalDeployment(call,r.read),/Devnet/);await assert.rejects(()=>verifyHistoricalDeployment({...call,data:call.data.replace('@0400@','@0504@')},read));
});
test('fallback requires explicit request; preparation persists mode and broadcast authorization is single-use',async t=>{
 const {api,env,options}=await fixture(t);await assert.rejects(()=>api('/api/review',{estimateMode:'historical-devnet'}),/acknowledgement/);
 const normal=await api('/api/review',{});assert.equal(normal.fallback,undefined);
 const r=await api('/api/review',mode);assert.equal(r.fallback.baselineTxHash,HISTORICAL.txHash);await api('/api/prepare',{ticket:r.ticket,nonce:51});let h=(await api('/api/status',{})).history;assert.equal(h.active.gasMode,'historical-devnet');assert.equal(h.fallbackAttempted,true);assert.equal(h.active.sendAuthorized,false);
 const retry=await api('/api/retry-review',mode);await api('/api/prepare',{ticket:retry.ticket,nonce:51});await api('/api/before-send',{ticket:retry.ticket});assert.equal((await api('/api/status',{})).history.active.sendAuthorized,true);await assert.rejects(()=>api('/api/before-send',{ticket:retry.ticket}),/again/);await assert.rejects(()=>api('/api/retry-review',mode),/broadcast authorization/);
 const restarted=createDeploymentController(options);const s=await restarted('/api/status',{});await restarted('/api/acknowledge',{reviewSha256:s.binding,acknowledgeTestOnly:true});await assert.rejects(()=>restarted('/api/retry-review',mode),/broadcast authorization/);
 env.deployed=true;env.nonce=52;await restarted('/api/attach',{txHash});env.cap=61000000;await assert.rejects(()=>restarted('/api/reconcile',{}),/fee cap/);env.cap=60000000;assert.equal((await restarted('/api/reconcile',{})).completed,true);
});
test('nonce change before signing prevents fallback preparation',async t=>{
 const {api,env}=await fixture(t),r=await api('/api/review',mode);env.nonce++;await assert.rejects(()=>api('/api/prepare',{ticket:r.ticket,nonce:51}),/nonce/);assert.equal((await api('/api/status',{})).history.fallbackAttempted,false);
});
test('lost broadcast grant leaves a durable stop and never calls wallet send',async t=>{
 const {api}=await fixture(t);let sends=0,grantLost=true;const store=new Map();
 const client=createPublisherClient({request:async(path,body)=>{const result=await api(path,body);if(path==='/api/before-send'&&grantLost){grantLost=false;throw Error('Lost grant response');}return result;},wallet:{review:async(c,remote)=>{assert.ok(remote.fallback);return {nonce:51,call:c};},recheck:async()=>{},sign:async()=>({}),validateSigned:async()=>{},send:async()=>{sends++;return txHash;}},stopStore:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)}});
 await client.review(mode);await assert.rejects(()=>client.submit(),/Lost grant/);assert.equal(sends,0);assert.equal((await api('/api/status',{})).history.active.sendAuthorized,true);await assert.rejects(()=>client.reviewRetry(mode),/broadcast authorization/);
});
test('canceled signing can explicitly recover the same prepared nonce before broadcast authorization',async t=>{
 const {api,env}=await fixture(t);let canceled=true,sends=0;const store=new Map();
 const client=createPublisherClient({request:(p,b)=>api(p,b),wallet:{review:async(_,remote)=>({nonce:remote.expectedNonce}),recheck:async()=>{},sign:async()=>{if(canceled)throw Error('Canceled');return {};},validateSigned:async()=>{},send:async()=>{sends++;env.nonce++;env.deployed=true;return txHash;}},stopStore:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)}});
 await client.review(mode);await assert.rejects(()=>client.submit(),/Canceled/);assert.equal(sends,0);assert.equal((await api('/api/status',{})).history.active.sendAuthorized,false);canceled=false;await client.reviewRetry(mode);await client.submit();assert.equal(sends,1);assert.equal((await client.reconcile()).completed,true);
});

test('HTTP fallback review requires exact acknowledgement and does not prepare or send on review',async t=>{
 const {options}=await fixture(t),bridge=createDeploymentBridge({...options,assets:'.'}),origin=await bridge.listen();t.after(()=>new Promise(r=>bridge.server.close(r)));
 const post=(path,body={})=>fetch(origin+path,{method:'POST',headers:{'Content-Type':'application/json',Origin:origin,Authorization:'Bearer '+bridge.token},body:JSON.stringify(body)});
 const s=await(await post('/api/status')).json();await post('/api/acknowledge',{reviewSha256:s.binding,acknowledgeTestOnly:true});assert.equal((await post('/api/review',{estimateMode:'historical-devnet'})).status,400);const r=await post('/api/review',mode);assert.equal(r.status,200);assert.equal((await r.json()).fallback.mode,'historical-devnet');const h=(await(await post('/api/status')).json()).history;assert.equal(h.active,null);assert.equal(h.fallbackAttempted,false);
});

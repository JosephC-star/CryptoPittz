import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Address,SmartContractTransactionsFactory,TransactionsFactoryConfig,TokenIdentifierValue,AddressValue} from '@multiversx/sdk-core';
import {buildWeeklyOperatorReview} from '../scripts/build-weekly-operator-review.mjs';
import {operatorInputs} from './helpers/operator-review-fixture.mjs';
import {buildLargeRehearsal,REHEARSAL} from '../scripts/build-large-rehearsal.mjs';
import {buildDeploymentCall,createDeploymentController} from '../scripts/deployment-controller.mjs';
import {createDeploymentBridge} from '../scripts/deployment-bridge-server.mjs';
import {validateDeploymentCall} from '../src/features/pittz-publisher/deployment-policy.js';
import {replayDeployment,readJournal} from '../scripts/deployment-journal.mjs';
const wasm=Buffer.from((await readFile(new URL('./helpers/rehearsal-wasm.base64',import.meta.url),'utf8')).trim(),'base64');
const pkg=buildWeeklyOperatorReview(operatorInputs(false)),plan=buildLargeRehearsal(pkg,wasm),call=buildDeploymentCall(plan,pkg,wasm),txHash='ab'.repeat(32);
test('pinned deployment serialization agrees with the SDK factory and rejects all pin changes',async()=>{
 const f=new SmartContractTransactionsFactory({config:new TransactionsFactoryConfig({chainID:'D'})});
 const tx=await f.createTransactionForDeploy(Address.newFromBech32(REHEARSAL.owner),{bytecode:wasm,gasLimit:60000000n,arguments:[new TokenIdentifierValue(REHEARSAL.token),new AddressValue(Address.newFromBech32(REHEARSAL.team))],isUpgradeable:false,isReadable:true,isPayable:false,isPayableBySmartContract:false});
 assert.equal(Buffer.from(tx.data).toString(),call.data);assert.equal(tx.receiver.toBech32(),call.receiver);await validateDeploymentCall(call);
 for(const changed of [{...call,chainID:'1'},{...call,value:'1'},{...call,sender:REHEARSAL.team},{...call,data:call.data.replace('@0400@','@0504@')},{...call,data:'ff'+call.data.slice(2)},{...call,data:call.data+'@00'}])await assert.rejects(()=>validateDeploymentCall(changed));
 const wrong=structuredClone(plan);wrong.deployment.metadata.upgradeable=true;assert.throws(()=>buildDeploymentCall(wrong,pkg,wasm));
});
async function fixture(t){
 const dir=await mkdtemp(join(tmpdir(),'pittz-deploy-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 let nonce=51,deployed=false,receiptStatus='pending',badReceipt=false,badProof=false;
 const read=async url=>{
  if(url.endsWith('/network/config'))return {data:{config:{erd_chain_id:'D'}}};
  if(url.endsWith('/nonce'))return {code:'successful',data:{nonce}};
  if(url.endsWith('/accounts/'+REHEARSAL.owner))return {address:REHEARSAL.owner,nonce};
  if(url.includes('/transaction/'))return {code:'successful',data:{transaction:{hash:txHash,...call,data:Buffer.from(badReceipt?'bad':call.data).toString('base64'),nonce:51,status:receiptStatus}}};
  if(!deployed)return {address:url.split('/').pop(),nonce:0,balance:'0',timestamp:0,timestampMs:0};return {deployTxHash:txHash};
 };
 const verify=async contract=>{if(badProof)throw Error('metadata mismatch');return {contract,setupSha256:plan.setupSha256,status:'append-schedule-candidate'};};
 const options={plan,pkg,wasm,journalPath:join(dir,'journal.jsonl'),read,verify};
 const api=createDeploymentController(options);
 return {api,options,set(v){if('nonce'in v)nonce=v.nonce;if('deployed'in v)deployed=v.deployed;if('status'in v)receiptStatus=v.status;if('badReceipt'in v)badReceipt=v.badReceipt;if('badProof'in v)badProof=v.badProof;}};
}
async function acknowledge(api){const s=await api('/api/status',{});await api('/api/acknowledge',{reviewSha256:s.binding,acknowledgeTestOnly:true});return s;}
test('durable preparation, same nonce recovery and receipt verification prevent duplicate deployment',async t=>{
 const {api,options,set}=await fixture(t);await assert.rejects(()=>api('/api/review',{}),/acknowledge/);const s=await acknowledge(api);
 const r=await api('/api/review',{});assert.equal(r.nonce,51);await assert.rejects(()=>api('/api/prepare',{ticket:r.ticket,nonce:52}),/nonce/);
 await api('/api/prepare',{ticket:r.ticket,nonce:51});await assert.rejects(()=>api('/api/review',{}),/existing/);await assert.rejects(()=>api('/api/reconcile',{}),/No captured/);
 const retry=await api('/api/retry-review',{});assert.equal(retry.predictedAddress,r.predictedAddress);await api('/api/prepare',{ticket:retry.ticket,nonce:51});await api('/api/before-send',{ticket:retry.ticket});await assert.rejects(()=>api('/api/before-send',{ticket:retry.ticket}),/again/);
 await api('/api/attach',{txHash});await assert.rejects(()=>api('/api/retry-review',{}),/existing/);assert.equal((await api('/api/reconcile',{})).status,'pending');
 set({status:'success',deployed:true,nonce:52,badReceipt:true});await assert.rejects(()=>api('/api/reconcile',{}),/differs/);
 set({badReceipt:false,badProof:true});await assert.rejects(()=>api('/api/reconcile',{}),/metadata/);assert.equal((await api('/api/status',{})).history.completed,false);
 set({badProof:false});const done=await api('/api/reconcile',{});assert.equal(done.completed,true);assert.equal(done.deployedAddress,r.predictedAddress);
 const restarted=createDeploymentController(options);assert.equal((await restarted('/api/status',{})).history.completed,true);await acknowledge(restarted);await assert.rejects(()=>restarted('/api/review',{}),/existing/);
 const events=await readJournal(options.journalPath);events[0].nonce++;assert.throws(()=>replayDeployment(s.binding,events),/integrity/);
});
test('nonce changes block canceled attempt recovery and failed receipts remain blocked',async t=>{
 const {api,set}=await fixture(t);await acknowledge(api);const r=await api('/api/review',{});await api('/api/prepare',{ticket:r.ticket,nonce:51});set({nonce:52});await assert.rejects(()=>api('/api/retry-review',{}),/same-nonce/);await api('/api/attach',{txHash});set({status:'fail'});assert.equal((await api('/api/reconcile',{})).status,'failed-review');assert.equal((await api('/api/status',{})).history.completed,false);
});
test('local HTTP deployment bridge requires exact origin, session and strict body',async t=>{
 const {options}=await fixture(t),bridge=createDeploymentBridge({...options,assets:'.'}),origin=await bridge.listen();t.after(()=>new Promise(r=>bridge.server.close(r)));
 const post=(headers={},body={})=>fetch(origin+'/api/status',{method:'POST',headers:{'Content-Type':'application/json',Origin:origin,Authorization:'Bearer '+bridge.token,...headers},body:JSON.stringify(body)});
 assert.equal((await post()).status,200);assert.equal((await post({Origin:'https://evil.example'})).status,403);assert.equal((await post({Authorization:'Bearer wrong'})).status,403);assert.equal((await post({}, {privateKey:'rejected'})).status,400);assert.equal((await fetch(origin+'/scripts/deployment-controller.mjs')).status,404);
});

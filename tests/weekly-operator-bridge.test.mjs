import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {packageFixture} from './helpers/operator-review-fixture.mjs';
import {createPublicationBridge} from '../scripts/publication-bridge-server.mjs';
import {buildReservePublicationPlan} from '../scripts/build-reserve-publication-plan.mjs';
import {createPublisherClient} from '../src/features/pittz-publisher/bridge.js';
import {readJournal,replayJournal} from '../scripts/publication-receipt-journal.mjs';
import {submitPublicationStep} from '../scripts/submit-reserve-publication.mjs';
const pkg=packageFixture(),m=pkg.manifest,code=pkg.inputs.config.expectedCodeHash,plan=buildReservePublicationPlan(m,{distributionNow:0}),txHash='ab'.repeat(32);
const fresh={now:String(m.opens-3600),budget:'0',allocated:'0',paused:false,sealed:false,closed:false,canceled:false,reserveFunded:true,nextWeek:m.scheduleWeek,scheduledBudget:m.budgetAtomic,reserve:m.budgetAtomic,nextOpens:'0',allocations:m.allocations.map(()=> '0')};
const created={...fresh,budget:m.budgetAtomic,manifest:plan.manifestSha256,opens:String(m.opens),deadline:String(m.deadline),reserve:'0'};
async function fixture(run){
 const dir=await mkdtemp(join(tmpdir(),'pittz-operator-gate-')),journalPath=join(dir,'journal.jsonl');let state=fresh,sends=0,signs=0,checks=0;
 const options={manifest:m,journalPath,expectedCodeHash:code,operatorPackage:pkg,check:async()=>{checks++;return {state};},readReceipt:async()=>({code:'successful',data:{transaction:{...plan.steps[0].call,hash:txHash,nonce:51,status:'success',data:Buffer.from(plan.steps[0].call.data).toString('base64')}}})};
 const bridges=[];const open=async()=>{const bridge=createPublicationBridge(options);bridges.push(bridge);const origin=await bridge.listen();const request=async(path,body={})=>{const r=await fetch(origin+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Authorization:'Bearer '+bridge.token},body:JSON.stringify(body)});const data=await r.json();if(!r.ok)throw Error(data.error);return data;};return {bridge,request};};
 const wallet={review:async call=>({nonce:51,call,spec:{gasLimit:60000000,gasPrice:1000000000}}),recheck:async()=>{},renew:async review=>review,sign:async()=>{signs++;assert.ok(replayJournal(m,await readJournal(journalPath)).active);return {};},validateSigned:async()=>{},send:async()=>{sends++;state=created;return txHash;}};
 const values=new Map(),stopStore={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
 try{await run({...await open(),open,wallet,stopStore,journalPath,options,counts:()=>({sends,signs,checks})});}
 finally{for(const bridge of bridges){bridge.server.closeAllConnections();await new Promise(ok=>bridge.server.close(ok));}await rm(dir,{recursive:true,force:true});}
}
test('configured review is mandatory before any nonce or wallet review work',()=>fixture(async f=>{
 const client=createPublisherClient(f);await assert.rejects(()=>client.review(),/acknowledge/);assert.deepEqual(f.counts(),{sends:0,signs:0,checks:0});assert.deepEqual(await readJournal(f.journalPath),[]);
 const review=await f.request('/api/operator-review');assert.equal(review.wallets.length,2);assert.equal(review.accepted,false);assert.equal(review.reviewSha256,pkg.reviewSha256);assert.equal((await f.request('/api/reconcile')).status,'idle');
 for(const data of [{reviewSha256:'0'.repeat(64),acknowledgeTestOnly:true},{reviewSha256:pkg.reviewSha256,acknowledgeTestOnly:false}])await assert.rejects(()=>f.request('/api/acknowledge-allocations',data));
}));
test('explicit package acknowledgement permits one reviewed send and receipt reconciliation',()=>fixture(async f=>{
 await f.request('/api/acknowledge-allocations',{reviewSha256:pkg.reviewSha256,acknowledgeTestOnly:true});assert.equal((await f.request('/api/status')).operatorReview.accepted,true);
 const client=createPublisherClient(f);await client.review();assert.equal(await client.submit(),txHash);await assert.rejects(()=>client.submit());assert.equal((await client.reconcile()).status,'idle');assert.equal(f.counts().sends,1);assert.equal(f.counts().signs,1);
}));
test('restart requires acknowledgement again but receipt recovery remains available',()=>fixture(async f=>{
 await f.request('/api/acknowledge-allocations',{reviewSha256:pkg.reviewSha256,acknowledgeTestOnly:true});const client=createPublisherClient(f);await client.review();await client.submit();
 const second=await f.open();assert.equal((await second.request('/api/status')).operatorReview.accepted,false);await assert.rejects(()=>second.request('/api/review'),/acknowledge/);assert.equal((await second.request('/api/reconcile')).status,'idle');assert.equal(f.counts().sends,1);
}));
test('a newly generated manifest cannot start the bridge without its exact package',async()=>{
 assert.throws(()=>createPublicationBridge({manifest:m,journalPath:'never-written',expectedCodeHash:code}));
 const bad=structuredClone(pkg);bad.manifest.cycle='9';assert.throws(()=>createPublicationBridge({manifest:m,journalPath:'never-written',expectedCodeHash:code,operatorPackage:bad}));
});
test('single-step coordinator also supports the explicit accepted package without bypassing journal writes',()=>fixture(async f=>{
 const result=await submitPublicationStep({...f.options,wallet:f.wallet,operatorAcceptance:{reviewSha256:pkg.reviewSha256,acknowledgeTestOnly:true}});assert.equal(result.status,'submitted');assert.equal(f.counts().sends,1);assert.equal(f.counts().signs,1);
}));

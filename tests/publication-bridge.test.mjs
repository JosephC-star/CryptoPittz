import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {request as httpRequest} from 'node:http';
import {createPublicationBridge} from '../scripts/publication-bridge-server.mjs';
import {createPublisherClient} from '../src/features/pittz-publisher/bridge.js';
import {readJournal,replayJournal} from '../scripts/publication-receipt-journal.mjs';
import {buildReservePublicationPlan} from '../scripts/build-reserve-publication-plan.mjs';
const m=JSON.parse(await readFile(new URL('../examples/claim-publication/manifest.json',import.meta.url))),p=buildReservePublicationPlan(m,{distributionNow:0}),hash='ab'.repeat(32);
const fresh={now:'1796920161',budget:'0',allocated:'0',paused:false,sealed:false,closed:false,canceled:false,reserveFunded:true,nextWeek:'2',scheduledBudget:'50000000',reserve:'50000000',nextOpens:'0',allocations:['0','0']};
const created={...fresh,budget:m.budgetAtomic,manifest:p.manifestSha256,opens:String(m.opens),deadline:String(m.deadline),reserve:'0'};
async function fixture(run){
  const dir=await mkdtemp(join(tmpdir(),'pittz-http-')),journalPath=join(dir,'journal.jsonl');
  let state=fresh,sends=0,signs=0,checks=0,now=Date.now(),onCheck=()=>{};
  const bridge=createPublicationBridge({manifest:m,journalPath,token:'11'.repeat(32),clock:()=>now,readNonce:async url=>url.includes('/accounts/')?{address:m.owner,nonce:51}:{code:'successful',data:{nonce:51}},check:async()=>{checks++;await onCheck(checks);return {state};},readReceipt:async()=>({code:'successful',data:{transaction:{...p.steps[0].call,hash,nonce:51,status:'success',data:Buffer.from(p.steps[0].call.data).toString('base64')}}})});
  const origin=await bridge.listen();
  const headers={'Content-Type':'application/json',Origin:origin,Authorization:'Bearer '+bridge.token};
  const request=async(path,body)=>{const r=await fetch(origin+path,{method:'POST',headers,body:JSON.stringify(body)}),data=await r.json();if(!r.ok)throw Error(data.error);return data;};
  const values=new Map(),store={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  const wallet={review:async call=>({nonce:51,call,spec:{gasLimit:60000000,gasPrice:1000000000}}),recheck:async()=>{},renew:async review=>review,sign:async()=>{signs++;assert.ok(replayJournal(m,await readJournal(journalPath)).active);return {};},validateSigned:async()=>{},send:async()=>{sends++;state=created;return hash;}};
  try{await run({bridge,origin,headers,request,store,stopStore:store,wallet,journalPath,setState:s=>{state=s;},reads:()=>checks,advance:ms=>{now+=ms;},onCheck:fn=>{onCheck=fn;},counts:()=>({sends,signs})});}
  finally{bridge.server.closeAllConnections();await new Promise(ok=>bridge.server.close(ok));await rm(dir,{recursive:true,force:true});}
}
test('real HTTP bridge joins browser controller, wallet simulation, disk journal and receipt reconciliation',()=>fixture(async f=>{
  const client=createPublisherClient(f);await client.review();assert.equal(await client.submit(),hash);
  assert.equal((await f.request('/api/status',{})).history.active.txHash,hash);
  await assert.rejects(()=>client.submit());assert.deepEqual(f.counts(),{sends:1,signs:1});
  assert.equal((await client.reconcile()).status,'idle');assert.equal(f.store.getItem('attempt'),undefined);
  const repeated=await f.request('/api/reconcile',{});assert.equal(repeated.status,'idle');assert.match(repeated.notice,/Nothing pending/);
}));
test('wrong origin, token, host, method and unexpected body fields are rejected',()=>fixture(async f=>{
  for(const change of [{Origin:'https://evil.example'},{Authorization:'Bearer wrong'}]){
    const r=await fetch(f.origin+'/api/status',{method:'POST',headers:{...f.headers,...change},body:'{}'});assert.equal(r.status,403);
  }
  const hostStatus=await new Promise((ok,no)=>{const r=httpRequest(f.origin+'/api/status',{method:'POST',headers:{...f.headers,Host:'evil.example'}},res=>{res.resume();ok(res.statusCode);});r.on('error',no);r.end('{}');});
  assert.equal(hostStatus,403);
  assert.equal((await fetch(f.origin+'/api/status')).status,403);
  await assert.rejects(()=>f.request('/api/status',{signature:'never accepted'}),/Unexpected/);
}));
test('lost prepare acknowledgement blocks signing and any subsequent attempt',()=>fixture(async f=>{
  const client=createPublisherClient({...f,request:async(path,body)=>{const r=await f.request(path,body);if(path==='/api/prepare')throw Error('connection lost');return r;}});
  await client.review();await assert.rejects(()=>client.submit(),/connection lost/);
  assert.deepEqual(f.counts(),{sends:0,signs:0});assert.ok(replayJournal(m,await readJournal(f.journalPath)).active);
  await assert.rejects(()=>client.review());await assert.rejects(()=>f.request('/api/review',{}),/unresolved/);
}));
test('lost attach acknowledgement recovers the saved hash without sending again',()=>fixture(async f=>{
  let lost=false;
  const client=createPublisherClient({...f,request:async(path,body)=>{const r=await f.request(path,body);if(path==='/api/attach'&&!lost){lost=true;throw Error('lost response');}return r;}});
  await client.review();await assert.rejects(()=>client.submit(),/lost response/);
  assert.equal((await client.reconcile()).status,'idle');assert.deepEqual(f.counts(),{sends:1,signs:1});
}));
test('changed state while the wallet is open prevents send and leaves journal blocked',()=>fixture(async f=>{
  f.wallet.sign=async()=>{f.setState(created);return {};};
  const client=createPublisherClient(f);await client.review();await assert.rejects(()=>client.submit(),/changed while signing/);
  assert.equal(f.counts().sends,0);assert.ok(replayJournal(m,await readJournal(f.journalPath)).active);
}));
test('backend send grant is single use and cannot be renewed after a lost response',()=>fixture(async f=>{
  const r=await f.request('/api/review',{});
  await f.request('/api/prepare',{ticket:r.ticket,nonce:51});
  assert.equal((await f.request('/api/before-send',{ticket:r.ticket})).sendOnce,true);
  await assert.rejects(()=>f.request('/api/before-send',{ticket:r.ticket}),/cannot be sent again/);
}));

test('canceled signing can explicitly retry the exact nonce through HTTP without clearing its original entry',()=>fixture(async f=>{
  const original=f.wallet.sign;f.wallet.sign=async()=>{throw Error('user canceled');};
  const client=createPublisherClient(f);await client.review();await assert.rejects(()=>client.submit(),/canceled/);
  await assert.rejects(()=>client.review(),/earlier attempt/);
  f.wallet.sign=original;
  const retry=await client.reviewRetry();assert.equal(retry.nonce,51);assert.equal(retry.call.data,p.steps[0].call.data);
  assert.equal(await client.submit(),hash);assert.equal((await client.reconcile()).status,'idle');
  const events=await readJournal(f.journalPath);
  assert.equal(events.filter(e=>e.kind==='prepare').length,1);
  assert.equal(events.filter(e=>e.kind==='retry-same-nonce').length,1);
  assert.deepEqual(f.counts(),{sends:1,signs:1});
}));

test('preparation may finish after the initial review lease but renews before wallet signing',()=>fixture(async f=>{
  f.onCheck(n=>{if(n===2)f.advance(200000);});
  let renewed=false;
  f.wallet.renew=async review=>{assert.ok(replayJournal(m,await readJournal(f.journalPath)).active);renewed=true;return review;};
  const sign=f.wallet.sign;f.wallet.sign=async()=>{assert.equal(renewed,true);return sign();};
  const client=createPublisherClient(f);const r=await client.review();assert.ok(Number.isFinite(r.expiresAt));
  assert.equal(await client.submit(),hash);assert.equal((await client.reconcile()).status,'idle');
}));
test('expired unsigned reviews stop before any journal preparation',()=>fixture(async f=>{
  const r=await f.request('/api/review',{});f.advance(180001);
  await assert.rejects(()=>f.request('/api/prepare',{ticket:r.ticket,nonce:51}),/expired/);
  assert.equal((await f.request('/api/status',{})).history.active,null);
}));
test('renewal cannot change the journaled nonce or payload and never signs on failure',()=>fixture(async f=>{
  f.wallet.renew=async r=>({...r,nonce:52});
  const client=createPublisherClient(f);await client.review();await assert.rejects(()=>client.submit(),/Prepared wallet nonce/);
  assert.deepEqual(f.counts(),{signs:0,sends:0});assert.ok(replayJournal(m,await readJournal(f.journalPath)).active);
}));
test('same-nonce send validation uses one fresh scan, retaining nonce checks and call comparison',()=>fixture(async f=>{
  const sign=f.wallet.sign;f.wallet.sign=async()=>{throw Error('canceled');};
  const client=createPublisherClient(f);await client.review();await assert.rejects(()=>client.submit(),/canceled/);
  f.wallet.sign=sign;await client.reviewRetry();await client.submit();
  assert.equal(f.reads(),5); // review, prepare, retry-review, retry-prepare, before-send
  assert.deepEqual(f.counts(),{signs:1,sends:1});
}));
test('read-only progress exposes completed timings without granting signing',()=>fixture(async f=>{
  await f.request('/api/review',{});
  const progress=await f.request('/api/progress',{});
  assert.equal(progress.running,false);assert.equal(progress.operation,'/api/review');assert.ok(progress.elapsedMs>=0);
  assert.equal((await f.request('/api/status',{})).history.active,null);assert.deepEqual(f.counts(),{signs:0,sends:0});
}));

test('progress and status remain readable while a pending review holds the mutation lock',()=>fixture(async f=>{
  let release,enter;const entered=new Promise(r=>enter=r),blocked=new Promise(r=>release=r);
  f.onCheck(async n=>{if(n===1){enter();await blocked;}});
  const pending=f.request('/api/review',{});
  try{
    await entered;
    const progress=await f.request('/api/progress',{});assert.equal(progress.running,true);
    assert.equal(progress.operation,'/api/review');assert.equal((await f.request('/api/status',{})).history.active,null);
    await assert.rejects(()=>f.request('/api/review',{}),/operation is in progress/);
  }finally{release();await pending;}
}));

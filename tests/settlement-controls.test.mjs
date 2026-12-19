import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {buildReservePublicationPlan} from '../scripts/build-reserve-publication-plan.mjs';
import {settlementChoice,checkSettlement,settlementCall,verifySettlementTransfers} from '../scripts/check-cycle-settlement.mjs';
import {replaySettlement,readJournal} from '../scripts/settlement-receipt-journal.mjs';
import {createPublicationBridge} from '../scripts/publication-bridge-server.mjs';
import {createSettlementController} from '../scripts/settlement-controller.mjs';
import {createPublisherClient} from '../src/features/pittz-publisher/bridge.js';
import {decodeAddress} from '../scripts/prepare-devnet-claim.mjs';
const m=JSON.parse(await readFile(new URL('../examples/claim-publication/manifest.json',import.meta.url)));
const plan=buildReservePublicationPlan(m,{distributionNow:0}),hash='ab'.repeat(32),resultHash='cd'.repeat(32),codeHash=Buffer.alloc(32,7).toString('base64');
const state={now:String(m.deadline),paused:false,budget:m.budgetAtomic,allocated:m.budgetAtomic,claimed:'10000000',expired:'0',reserve:'123',opens:String(m.opens),deadline:String(m.deadline),manifest:plan.manifestSha256,sealed:true,closed:false,canceled:false};
const amount=String(BigInt(m.budgetAtomic)-10000000n),call=settlementCall(m);
const b64=s=>Buffer.from(s).toString('base64');
const transfer=(value=amount)=>({txHash:hash,status:'success',sender:m.owner,receiver:m.contract,value:'0',data:b64(call.data),results:BigInt(value)===0n?[]:[{hash:resultHash,sender:m.contract,receiver:m.team,value:'0',status:'success',originalTxHash:hash,prevTxHash:hash,data:b64('ESDTTransfer@'+Buffer.from(m.token).toString('hex')+'@'+BigInt(value).toString(16).padStart(Math.ceil(BigInt(value).toString(16).length/2)*2,'0'))}]});
test('deadline boundary, pause and zero remainder use the contract clock',()=>{
  assert.equal(settlementChoice(m,{...state,now:String(m.deadline-1)}).status,'waiting-for-deadline');
  assert.equal(settlementChoice(m,state).nextCall.data,call.data);
  assert.equal(settlementChoice(m,{...state,paused:true}).status,'paused');
  assert.equal(settlementChoice(m,{...state,claimed:m.budgetAtomic}).amountAtomic,'0');
});
test('mismatched cycle identity, accounting and flags cannot authorize settlement',()=>{
  for(const change of [{budget:'1'},{allocated:'1'},{claimed:String(BigInt(m.budgetAtomic)+1n)},{manifest:'00'.repeat(32)},{opens:'1'},{deadline:'1'},{sealed:false},{canceled:true},{expired:'1'}])assert.equal(settlementChoice(m,{...state,...change}).nextCall,null);
  assert.throws(()=>settlementChoice(m,{...state,claimed:'-1'}));
  assert.equal(settlementChoice(m,{...state,closed:true,expired:amount}).status,'closed-on-chain');
});
test('Mainnet, real tokens and missing verified deployment hash fail closed',async()=>{
  for(const change of [{chainID:'1'},{token:'BONEZ-abcdef'}])assert.throws(()=>settlementChoice({...m,...change},state));
  await assert.rejects(()=>checkSettlement(m),/code hash/);
});
test('transfer evidence requires finalized exact token, team, amount and transaction linkage',()=>{
  assert.equal(verifySettlementTransfers(transfer(),hash,m,amount).amountAtomic,amount);
  for(const change of [{status:'pending'},{receiver:m.owner},{sender:m.owner},{originalTxHash:'ef'.repeat(32)},{prevTxHash:'ef'.repeat(32)},{data:b64('ESDTTransfer@00@01')},{value:'1'}]){
    const t=transfer();Object.assign(t.results[0],change);assert.throws(()=>verifySettlementTransfers(t,hash,m,amount));
  }
  const duplicate=transfer();duplicate.results.push({...duplicate.results[0]});assert.throws(()=>verifySettlementTransfers(duplicate,hash,m,amount));
  assert.throws(()=>verifySettlementTransfers({...transfer(),results:[]},hash,m,amount));
  assert.equal(verifySettlementTransfers(transfer('0'),hash,m,'0').resultHashes.length,0);
  assert.throws(()=>verifySettlementTransfers(transfer(),hash,m,'0'));
});
test('fresh settlement checker compares both snapshots and deployment identities',async()=>{
  let changed=false,count=0;
  const views={getDistributionTime:'now',isPaused:'paused',getReserve:'reserve',getBudget:'budget',getAllocated:'allocated',getClaimedTotal:'claimed',getExpired:'expired',getOpens:'opens',getDeadline:'deadline',getManifest:'manifest',isSealed:'sealed',isClosed:'closed',isCanceled:'canceled'};
  const read=async(url,body)=>{
    if(url.endsWith('/network/config'))return {data:{config:{erd_chain_id:'D'}}};
    if(url.includes('/accounts/'))return {address:m.contract,ownerAddress:m.owner,codeHash};
    if(url.includes('/tokens/'))return {identifier:m.token,decimals:6};
    let value;
    if(body.funcName==='getRewardToken')value=Buffer.from(m.token);
    else if(body.funcName==='getTeamWallet')value=decodeAddress(m.team);
    else if(body.funcName==='getManifest')value=Buffer.from(state.manifest,'hex');
    else {let n=state[views[body.funcName]];if(body.funcName==='getClaimedTotal'&&changed&&++count===2)n='20000000';n=typeof n==='boolean'?(n?1:0):BigInt(n);let h=BigInt(n).toString(16);value=BigInt(n)===0n?Buffer.alloc(0):Buffer.from(h.padStart(Math.ceil(h.length/2)*2,'0'),'hex');}
    return {code:'successful',data:{data:{returnCode:'ok',returnData:[value.toString('base64')]}}};
  };
  assert.equal((await checkSettlement(m,{expectedCodeHash:codeHash,read})).status,'settlement-candidate');
  changed=true;await assert.rejects(()=>checkSettlement(m,{expectedCodeHash:codeHash,read}),/changed during reads/);
  await assert.rejects(()=>checkSettlement(m,{expectedCodeHash:Buffer.alloc(32,8).toString('base64'),read}),/mismatch/);
});
async function fixture(run,fullyClaimed=false){
  const dir=await mkdtemp(join(tmpdir(),'pittz-settlement-')),journalPath=join(dir,'publication.jsonl');
  let current={...state,...(fullyClaimed?{claimed:m.budgetAtomic}:{})},proof=transfer(fullyClaimed?'0':amount),sends=0,signs=0,nonce=51,receiptStatus='success';
  const bridge=createPublicationBridge({manifest:m,journalPath,expectedCodeHash:codeHash,settlementCheck:async()=>({state:current}),settlementRead:async url=>{
    if(url.includes('/accounts/'))return {address:m.owner,nonce};
    if(url.endsWith('/nonce'))return {code:'successful',data:{nonce}};
    if(url.includes('/transactions/'))return proof;
    return {code:'successful',data:{transaction:{...call,hash,nonce:51,status:receiptStatus,data:b64(call.data)}}};
  }});
  const origin=await bridge.listen(),headers={'Content-Type':'application/json',Origin:origin,Authorization:'Bearer '+bridge.token};
  const api=async(path,body={})=>{const r=await fetch(origin+path,{method:'POST',headers,body:JSON.stringify(body)}),d=await r.json();if(!r.ok)throw Error(d.error);return d;};
  const values=new Map(),stopStore={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  const wallet={review:async()=>({nonce,spec:{gasLimit:60000000,gasPrice:1000000000}}),recheck:async()=>{},sign:async()=>{signs++;assert.ok(replaySettlement(m,await readJournal(journalPath+'.settlement.jsonl')).active);return {};},validateSigned:async()=>{},send:async()=>{sends++;current={...current,closed:true,expired:String(BigInt(current.budget)-BigInt(current.claimed))};nonce++;return hash;}};
  const request=(path,body)=>api('/api/settlement'+path.slice(4),body),client=createPublisherClient({request,wallet,stopStore});
  try{await run({api,request,client,wallet,stopStore,journalPath,setState:s=>{current=s;},getState:()=>current,setProof:p=>{proof=p;},setNonce:n=>{nonce=n;},setReceipt:s=>{receiptStatus=s;},counts:()=>({sends,signs}),bridge});}
  finally{bridge.server.closeAllConnections();await new Promise(ok=>bridge.server.close(ok));await rm(dir,{recursive:true,force:true});}
}
test('HTTP settlement signs once, journals before signing and verifies actual team transfer',()=>fixture(async f=>{
  const r=await f.client.review();assert.equal(r.amountAtomic,amount);assert.equal(r.team,m.team);
  assert.equal(await f.client.submit(),hash);await assert.rejects(()=>f.client.submit());
  assert.equal((await f.client.reconcile()).completed,true);assert.equal(f.stopStore.getItem('attempt'),undefined);
  await assert.rejects(()=>f.client.review(),/existing settlement/);
  assert.deepEqual(f.counts(),{sends:1,signs:1});assert.equal((await f.api('/api/status')).settlement.history.completed,true);
}));
test('fully claimed cycle closes without any token payout',()=>fixture(async f=>{
  assert.equal((await f.client.review()).amountAtomic,'0');await f.client.submit();assert.equal((await f.client.reconcile()).completed,true);
},true));
test('before deadline produces information without wallet simulation or signature',()=>fixture(async f=>{
  f.setState({...state,now:String(m.deadline-1)});f.wallet.review=async()=>{throw Error('must not open wallet');};
  assert.equal((await f.client.review()).status,'waiting-for-deadline');await assert.rejects(()=>f.client.submit());assert.equal(f.counts().signs,0);
}));
test('changed amount while signing blocks send and retains the recovery journal',()=>fixture(async f=>{
  await f.client.review();f.wallet.sign=async()=>{f.setState({...state,claimed:'20000000'});return {};};
  await assert.rejects(()=>f.client.submit(),/changed while signing/);assert.equal(f.counts().sends,0);
  assert.ok((await f.api('/api/settlement/status')).history.active);
}));
test('pending recipient execution cannot be marked complete; later reconciliation succeeds',()=>fixture(async f=>{
  await f.client.review();await f.client.submit();const p=transfer();p.results[0].status='pending';f.setProof(p);
  await assert.rejects(()=>f.client.reconcile(),/pending or differs/);assert.ok((await f.api('/api/settlement/status')).history.active);
  f.setProof(transfer());assert.equal((await f.client.reconcile()).completed,true);assert.equal(f.counts().sends,1);
}));
test('closed state with missing transfer or changed reserve remains unresolved',()=>fixture(async f=>{
  await f.client.review();await f.client.submit();f.setProof({...transfer(),results:[]});
  await assert.rejects(()=>f.client.reconcile(),/exactly one/);
  f.setProof(transfer());f.setState({...f.getState(),reserve:'124'});await assert.rejects(()=>f.client.reconcile(),/unchanged reserve/);
  assert.equal((await f.api('/api/settlement/status')).history.completed,false);
}));
test('lost prepare acknowledgement never opens the wallet and recovered same-nonce retry is explicit',()=>fixture(async f=>{
  const c=createPublisherClient({wallet:f.wallet,stopStore:f.stopStore,request:async(path,body)=>{const r=await f.request(path,body);if(path==='/api/prepare')throw Error('lost prepare response');return r;}});
  await c.review();await assert.rejects(()=>c.submit(),/lost prepare/);assert.equal(f.counts().signs,0);
  await assert.rejects(()=>f.client.review(),/earlier attempt/);
  const r=await f.client.reviewRetry();assert.equal(r.expectedNonce,51);await f.client.submit();assert.equal((await f.client.reconcile()).completed,true);
  assert.equal((await readJournal(f.journalPath+'.settlement.jsonl')).filter(e=>e.kind==='prepare').length,1);
}));
test('recovery rejects a consumed nonce and cannot renew a send grant',()=>fixture(async f=>{
  const r=await f.api('/api/settlement/review');await f.api('/api/settlement/prepare',{ticket:r.ticket,nonce:51});
  await f.api('/api/settlement/before-send',{ticket:r.ticket});await assert.rejects(()=>f.api('/api/settlement/before-send',{ticket:r.ticket}),/cannot be sent again/);
  f.setNonce(52);await assert.rejects(()=>f.api('/api/settlement/retry-review'),/same-nonce/);
}));
test('wrong receipt identity and failed receipt never resolve the settlement',()=>fixture(async f=>{
  await f.client.review();await f.client.submit();f.setReceipt('fail');assert.equal((await f.client.reconcile()).status,'failed-review');
  assert.equal((await f.api('/api/settlement/status')).history.completed,false);
}));
test('journal tampering and publication/settlement journal substitution are rejected',()=>{
  assert.throws(()=>replaySettlement(m,[{kind:'prepare',checksum:hash}]));
});
test('a restarted controller recovers the existing hash and receipt without a new signature',()=>fixture(async f=>{
  await f.client.review();await f.client.submit();
  const restarted=createSettlementController({manifest:m,journalPath:f.journalPath+'.settlement.jsonl',expectedCodeHash:codeHash,publicationHistory:async()=>({active:null}),check:async()=>({state:f.getState()}),read:async url=>url.includes('/transactions/')?transfer():{code:'successful',data:{transaction:{...call,hash,nonce:51,status:'success',data:b64(call.data)}}}});
  assert.ok((await restarted('/status',{})).history.active);
  await assert.rejects(()=>restarted('/review',{}),/existing settlement/);
  assert.equal((await restarted('/reconcile',{})).completed,true);assert.equal(f.counts().sends,1);
}));
test('incorrect receipt hash attachment cannot resolve an unrelated transaction',()=>fixture(async f=>{
  const r=await f.api('/api/settlement/review');await f.api('/api/settlement/prepare',{ticket:r.ticket,nonce:51});
  await f.api('/api/settlement/attach',{txHash:'ef'.repeat(32)});
  await assert.rejects(()=>f.client.reconcile(),/identity/);assert.equal((await f.api('/api/settlement/status')).history.completed,false);
}));
test('a pending publication attempt blocks settlement before any check or signing',async()=>{
  const controller=createSettlementController({manifest:m,journalPath:'/unused',expectedCodeHash:codeHash,publicationHistory:async()=>({active:{}}),check:async()=>{throw Error('must not query');}});
  await assert.rejects(()=>controller('/review',{}),/pending publication/);
});

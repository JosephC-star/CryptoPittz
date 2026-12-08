import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createPublicationBridge} from '../scripts/publication-bridge-server.mjs';
import {createClaimFlow,CLAIM_RECORD_KEY,claimReceiptStatus,verifyClaimPayment,readClaimConfirmation,validateClaimRecord} from '../src/features/pittz-claims/claim-flow.js';
import {CONTRACT,TOKEN,PUBLISHER,EXPECTED_CODE_HASH,checkClaimDeployment} from '../src/features/pittz-claims/model.js';
const hash='ab'.repeat(32),wallet=PUBLISHER,other='erd1pdw067lnt8vgp2fugc05p4yx9f2k2q9ef65p4qup8y3m6k7ndcmst8l0m6';
const record={schemaVersion:1,chainID:'D',contract:CONTRACT,token:TOKEN,wallet,cycle:'3',amountAtomic:'30000000',nonce:51,txHash:hash,result:null};
const root=(change={})=>({code:'successful',data:{transaction:{hash,sender:wallet,receiver:CONTRACT,chainID:'D',value:'0',nonce:51,status:'success',data:btoa('claim@03'),...change}}});
const payment=()=>({txHash:hash,sender:wallet,receiver:CONTRACT,value:'0',status:'success',data:btoa('claim@03'),results:[{hash:'cd'.repeat(32),sender:CONTRACT,receiver:wallet,value:'0',originalTxHash:hash,prevTxHash:hash,status:'success',data:btoa('ESDTTransfer@'+Buffer.from(TOKEN).toString('hex')+'@01c9c380')}]});
function fixture(){
  const values=new Map(),storage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v)};
  let address=wallet,state={status:'claimable',allocation:30000000n},clock=1000,sends=0,signs=0,receipt='pending';
  const adapter={review:async()=>({nonce:51,spec:{gasLimit:6000000,gasPrice:1000000000}}),recheck:async()=>{},sign:async()=>{signs++;return {};},validateSigned:async()=>{},send:async()=>{sends++;assert.equal(JSON.parse(storage.getItem(CLAIM_RECORD_KEY)).txHash,null);return hash;}};
  const options={storage,getAddress:()=>address,readState:async()=>state,walletFor:()=>adapter,readReceipt:async(h,r)=>{assert.equal(h,hash);assert.equal(r.wallet,wallet);return receipt;},now:()=>clock};
  return {flow:createClaimFlow(options),options,adapter,storage,setAddress:v=>{address=v;},setState:v=>{state=v;},setClock:v=>{clock=v;},setReceipt:v=>{receipt=v;},counts:()=>({sends,signs})};
}
test('claim requires explicit review and approval, saves context before one send, then confirms',async()=>{
  const f=fixture(),r=await f.flow.prepare('3');assert.equal(r.amount,'30000000');assert.deepEqual(f.counts(),{sends:0,signs:0});
  assert.equal(await f.flow.submit(r),hash);assert.equal(f.flow.progress().wallet,wallet);await assert.rejects(()=>f.flow.submit(r));
  assert.equal((await f.flow.reconcile()).status,'pending');f.setReceipt('confirmed');assert.equal((await f.flow.reconcile()).result,'confirmed');assert.deepEqual(f.counts(),{sends:1,signs:1});
});
test('disconnected, upcoming, closed, paused, claimed and zero-allocation wallets cannot prepare',async()=>{
  const f=fixture();f.setAddress('');await assert.rejects(()=>f.flow.prepare('3'),/Connect/);f.setAddress(wallet);
  for(const status of ['upcoming','closed','paused','claimed','no-allocation','preparing']){f.setState({status,allocation:0n});await assert.rejects(()=>f.flow.prepare('3'));}
  assert.equal(f.counts().signs,0);
});
test('wallet switch and altered or expired review block signing',async()=>{
  const f=fixture(),r=await f.flow.prepare('3');f.setAddress(other);await assert.rejects(()=>f.flow.submit(r),/Connect/);f.setAddress(wallet);
  await assert.rejects(()=>f.flow.submit({...r,amount:'1'}),/expired/);f.setClock(200000);await assert.rejects(()=>f.flow.submit(r),/expired/);assert.equal(f.counts().sends,0);
});
test('allocation changes and deadline crossing while signing prevent transmission',async()=>{
  for(const next of [{status:'closed',allocation:30000000n},{status:'claimable',allocation:20000000n}]){
    const f=fixture(),r=await f.flow.prepare('3');f.adapter.sign=async()=>{f.setState(next);return {};};await assert.rejects(()=>f.flow.submit(r),/changed/);assert.equal(f.counts().sends,0);assert.equal(f.flow.progress(),null);
  }
});
test('canceling a signing-only request leaves no transmitted claim and permits a fresh review',async()=>{
  const f=fixture(),r=await f.flow.prepare('3');f.adapter.sign=async()=>{throw Error('Canceled in xPortal');};await assert.rejects(()=>f.flow.submit(r),/Canceled/);
  assert.equal(f.flow.progress(),null);assert.ok(await f.flow.prepare('3'));assert.equal(f.counts().sends,0);
});
test('lost send response survives reload and requires the matching recovered hash',async()=>{
  const f=fixture(),r=await f.flow.prepare('3');f.adapter.send=async()=>{throw Error('response lost');};await assert.rejects(()=>f.flow.submit(r),/lost/);
  const restored=createClaimFlow(f.options);await assert.rejects(()=>restored.prepare('3'),/Reconcile/);await assert.rejects(()=>restored.reconcile(),/Recover/);
  f.setReceipt('confirmed');assert.equal((await restored.reconcile(hash)).result,'confirmed');assert.equal(restored.progress().txHash,hash);
});
test('persistence failure prevents sending and concurrent submissions cannot send twice',async()=>{
  const f=fixture(),r=await f.flow.prepare('3');f.storage.setItem=()=>{throw Error('storage unavailable');};await assert.rejects(()=>f.flow.submit(r),/storage/);assert.equal(f.counts().sends,0);
  const g=fixture(),review=await g.flow.prepare('3');const outcomes=await Promise.allSettled([g.flow.submit(review),g.flow.submit(review)]);assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);assert.equal(g.counts().sends,1);
});
test('receipt must match exact hash, sender, contract, chain, nonce and cycle',()=>{
  assert.equal(claimReceiptStatus(root(),record),'executed');
  for(const change of [{hash:'ef'.repeat(32)},{sender:other},{receiver:other},{chainID:'1'},{value:'1'},{nonce:52},{data:btoa('claim@02')},{data:'!!'},{status:'unknown'}])assert.throws(()=>claimReceiptStatus(root(change),record));
  assert.equal(claimReceiptStatus(root({status:'pending'}),record),'pending');assert.equal(claimReceiptStatus(root({status:'fail'}),record),'failed');
  assert.equal(claimReceiptStatus(root({logs:{events:[{identifier:'signalError'}]}}),record),'failed');
});
test('confirmation requires finalized exact test-token payout and reconciled wallet claim state',async()=>{
  const request=async url=>url.includes('/transactions/')?payment():root();
  assert.equal(await readClaimConfirmation(hash,record,{request,readState:async()=>({claimed:true,allocation:30000000n})}),'confirmed');
  await assert.rejects(()=>readClaimConfirmation(hash,record,{request,readState:async()=>({claimed:false,allocation:30000000n})}),/reconcile/);
  await assert.rejects(()=>readClaimConfirmation(hash,record,{request,readState:async()=>({claimed:true,allocation:1n})}),/reconcile/);
  for(const change of [{receiver:other},{status:'pending'},{originalTxHash:'ef'.repeat(32)},{prevTxHash:'ef'.repeat(32)},{data:btoa('ESDTTransfer@00@01')},{value:'1'}]){const p=payment();Object.assign(p.results[0],change);assert.throws(()=>verifyClaimPayment(p,record));}
  const p=payment();p.results.push({...p.results[0]});assert.throws(()=>verifyClaimPayment(p,record));assert.throws(()=>verifyClaimPayment({...payment(),results:[]},record));
});
test('unknown receipt and read failures leave the stop record intact; wrong recovery cannot replace hash',async()=>{
  const f=fixture();await f.flow.submit(await f.flow.prepare('3'));await assert.rejects(()=>f.flow.reconcile('ef'.repeat(32)),/different/);
  const restored=createClaimFlow({...f.options,readReceipt:async()=>{throw Error('offline');}});await assert.rejects(()=>restored.reconcile(),/offline/);assert.equal(restored.progress().result,null);
});
test('failed receipt is explicit and cannot silently overwrite an earlier final confirmation',async()=>{
  const f=fixture();await f.flow.submit(await f.flow.prepare('3'));f.setReceipt('failed');assert.equal((await f.flow.reconcile()).result,'failed');
  f.setReceipt('confirmed');await assert.rejects(()=>f.flow.reconcile(),/Conflicting/);
});
test('stored record rejects Mainnet, real tokens and malformed receipt context',()=>{
  for(const change of [{chainID:'1'},{token:'BONEZ-real'},{contract:other},{nonce:-1},{amountAtomic:'0'},{cycle:'0'},{txHash:'bad'},{secret:'not accepted'}])assert.throws(()=>validateClaimRecord({...record,...change}));
});
test('holder deployment checks bind the Devnet network, immutable code, owner and token metadata',async()=>{
  const read=async url=>url.includes('/network/')?{data:{config:{erd_chain_id:'D'}}}:url.includes('/accounts/')?{address:CONTRACT,ownerAddress:PUBLISHER,codeHash:EXPECTED_CODE_HASH}:{identifier:TOKEN,decimals:6};
  await checkClaimDeployment(read);
  for(const mismatch of ['network','accounts','tokens'])await assert.rejects(()=>checkClaimDeployment(async url=>url.includes('/'+mismatch+'/')?{}:read(url)),/verified/);
});
test('legacy claim recovery requires verified context before replacing the older stop marker',async()=>{
  const f=fixture();let cleared=0;
  const restored=createClaimFlow({...f.options,legacyPending:()=>hash,recoverLegacy:async()=>({...record,txHash:hash}),clearLegacy:()=>{cleared++;}});
  await assert.rejects(()=>restored.prepare('3'),/Reconcile/);f.setReceipt('confirmed');assert.equal((await restored.reconcile()).result,'confirmed');assert.equal(cleared,1);
});
test('local server serves the holder page without exposing journals or arbitrary files',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'pittz-holder-assets-')),assets=join(dir,'assets');await mkdir(assets);
  await writeFile(join(assets,'claims-devnet.html'),'<h1>Holder claim preview</h1>');await writeFile(join(assets,'private.json'),'not served');
  const manifest=JSON.parse(await readFile(new URL('../examples/claim-publication/manifest.json',import.meta.url)));
  const bridge=createPublicationBridge({manifest,journalPath:join(dir,'journal.jsonl'),assets,expectedCodeHash:EXPECTED_CODE_HASH});
  try{const origin=await bridge.listen();const page=await fetch(origin+'/claims-devnet.html');assert.equal(page.status,200);assert.match(await page.text(),/Holder claim/);assert.equal((await fetch(origin+'/private.json')).status,404);assert.equal((await fetch(origin+'/journal.jsonl')).status,404);assert.equal((await fetch(origin+'/api/settlement/status')).status,403);}
  finally{bridge.server.closeAllConnections();await new Promise(ok=>bridge.server.close(ok));await rm(dir,{recursive:true,force:true});}
});

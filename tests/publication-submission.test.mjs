import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {submitPublicationStep,reconcileSubmittedStep,normalizePublicationReceipt} from '../scripts/submit-reserve-publication.mjs';
import {readJournal,replayJournal} from '../scripts/publication-receipt-journal.mjs';
import {buildReservePublicationPlan} from '../scripts/build-reserve-publication-plan.mjs';
const m=JSON.parse(await readFile(new URL('../examples/claim-publication/manifest.json',import.meta.url)));
const p=buildReservePublicationPlan(m,{distributionNow:0}),hash='ab'.repeat(32);
const fresh={now:'1796920161',budget:'0',allocated:'0',paused:false,sealed:false,closed:false,canceled:false,reserveFunded:true,nextWeek:'2',scheduledBudget:'50000000',reserve:'50000000',nextOpens:'0',allocations:['0','0']};
const created={...fresh,budget:m.budgetAtomic,manifest:p.manifestSha256,opens:String(m.opens),deadline:String(m.deadline),reserve:'0'};
const receipt=()=>({code:'successful',data:{transaction:{...p.steps[0].call,data:Buffer.from(p.steps[0].call.data).toString('base64'),hash,nonce:51,status:'success'}}});
async function fixture(run) {
  const dir=await mkdtemp(join(tmpdir(),'pittz-submit-')),journalPath=join(dir,'attempts.jsonl');
  let sends=0,signs=0;
  const args={manifest:m,journalPath,check:async()=>({state:fresh}),wallet:{
    review:async()=>({nonce:51}), recheck:async()=>{},
    sign:async()=>{signs++;assert.equal(replayJournal(m,await readJournal(journalPath)).status,'signing-outcome-unknown');return {signed:true};},
    validateSigned:async()=>{}, send:async()=>{sends++;return hash;},
  }};
  try{await run(args,()=>({sends,signs}));}finally{await rm(dir,{recursive:true,force:true});}
}
test('persists before signing, captures hash once and resolves only with matching receipt plus state',()=>fixture(async(args,counts)=>{
  assert.equal((await submitPublicationStep(args)).txHash,hash);
  await assert.rejects(()=>submitPublicationStep(args),/previous attempt/);
  assert.deepEqual(counts(),{sends:1,signs:1});
  const resolved=await reconcileSubmittedStep({...args,readReceipt:async()=>receipt(),check:async()=>({state:created})});
  assert.equal(resolved.status,'idle');assert.equal(resolved.completed,0);
}));
test('wallet rejection, signed payload failure and lost send response leave a durable stop',async()=>{
  for(const method of ['sign','validateSigned','send']) await fixture(async(args,counts)=>{
    args.wallet[method]=async()=>{throw Error('simulated interruption');};
    await assert.rejects(()=>submitPublicationStep(args),/interruption/);
    assert.equal(replayJournal(m,await readJournal(args.journalPath)).status,'signing-outcome-unknown');
    await assert.rejects(()=>submitPublicationStep(args),/previous attempt/);
    assert.equal(counts().sends,0);
  });
});
test('state changes while signing prevent transmission',()=>fixture(async(args,counts)=>{
  let reads=0;args.check=async()=>({state:++reads===3?created:fresh});
  await assert.rejects(()=>submitPublicationStep(args),/while signing/);assert.equal(counts().sends,0);
}));
test('failed journal write prevents wallet signing and transmission',()=>fixture(async(args,counts)=>{
  args.journalPath=join(args.journalPath,'missing','journal');
  await assert.rejects(()=>submitPublicationStep(args));assert.deepEqual(counts(),{sends:0,signs:0});
}));
test('receipt identity, nonce, pending, SC errors and absent state progress cannot clear an attempt',async()=>{
  const r=receipt();r.data.transaction.hash='cd'.repeat(32);assert.throws(()=>normalizePublicationReceipt(r,hash));
  const error=receipt();error.data.transaction.logs={events:[{identifier:'signalError'}]};assert.equal(normalizePublicationReceipt(error,hash).status,'fail');
  for(const status of ['pending','success']) await fixture(async args=>{
    await submitPublicationStep(args);const r=receipt();r.data.transaction.status=status;
    const options={...args,readReceipt:async()=>r};
    if(status==='pending')assert.equal((await reconcileSubmittedStep(options)).status,'pending');
    else await assert.rejects(()=>reconcileSubmittedStep(options),/advanced contract state/);
    assert.ok(replayJournal(m,await readJournal(args.journalPath)).active);
  });
  await fixture(async args=>{
    await submitPublicationStep(args);const r=receipt();r.data.transaction.nonce=52;
    await assert.rejects(()=>reconcileSubmittedStep({...args,readReceipt:async()=>r}),/nonce/);
  });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,writeFile,rm,open} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildReservePublicationPlan} from '../scripts/build-reserve-publication-plan.mjs';
import {journalEvent,replayJournal,appendJournal,readJournal} from '../scripts/publication-receipt-journal.mjs';
const m=JSON.parse(await readFile(new URL('../examples/claim-publication/manifest.json',import.meta.url)));
const p=buildReservePublicationPlan(m,{distributionNow:0});
const fresh={now:'1796920161',budget:'0',allocated:'0',paused:false,sealed:false,closed:false,canceled:false,reserveFunded:true,nextWeek:'2',scheduledBudget:'50000000',reserve:'50000000',nextOpens:'0',allocations:['0','0']};
const created={...fresh,budget:m.budgetAtomic,manifest:p.manifestSha256,opens:String(m.opens),deadline:String(m.deadline),reserve:'0'};
const receipt={...p.steps[0].call,txHash:'ab'.repeat(32),nonce:51,status:'success'};
const add=(events,action)=>[...events,journalEvent(m,events,action)];
const prepared=()=>add([],{kind:'prepare',state:fresh});
const attached=()=>add(prepared(),{kind:'attach',txHash:receipt.txHash});
test('a crash before hash capture blocks another attempt even when state looks unchanged',()=>{
  const e=prepared();assert.equal(replayJournal(m,e).status,'signing-outcome-unknown');
  assert.throws(()=>add(e,{kind:'prepare',state:fresh}),/Unresolved/);
  assert.throws(()=>add(e,{kind:'resolve',state:created}),/Successful receipt/);
});
test('success alone cannot advance: exact receipt and matching advanced state are required',()=>{
  let e=add(attached(),{kind:'receipt',receipt});
  assert.throws(()=>add(e,{kind:'resolve',state:fresh}),/advanced contract state/);
  e=add(e,{kind:'resolve',state:created});
  assert.equal(replayJournal(m,e).active,null);
  e=add(e,{kind:'prepare',state:created});assert.equal(replayJournal(m,e).active.step,1);
});
test('pending, failed, wrong-call and conflicting receipts never enable retry',()=>{
  for(const status of ['pending','fail']) {
    const e=add(attached(),{kind:'receipt',receipt:{...receipt,status}});
    assert.throws(()=>add(e,{kind:'resolve',state:created}));
    assert.throws(()=>add(e,{kind:'prepare',state:fresh}));
  }
  for(const change of [{txHash:'cd'.repeat(32)},{data:'sealCycle@03'},{chainID:'1'},{receiver:m.owner},{value:'1'},{nonce:-1}]) assert.throws(()=>add(attached(),{kind:'receipt',receipt:{...receipt,...change}}));
  const e=add(attached(),{kind:'receipt',receipt});
  assert.throws(()=>add(e,{kind:'receipt',receipt:{...receipt,status:'fail'}}),/Conflicting/);
});
test('hash chain rejects modified, reordered and cross-manifest records',()=>{
  const e=attached(),copy=structuredClone(e);copy[0].step=1;
  assert.throws(()=>replayJournal(m,copy));assert.throws(()=>replayJournal(m,[...e].reverse()));
  assert.throws(()=>replayJournal({...m,cycle:'4'},e));
});
test('disk journal survives reload; concurrent writers and truncated records stop',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'pittz-journal-')),path=join(dir,'receipts.jsonl');
  try {
    await appendJournal(path,m,{kind:'prepare',state:fresh});
    assert.equal(replayJournal(m,await readJournal(path)).status,'signing-outcome-unknown');
    const lock=await open(path+'.lock','wx');
    await assert.rejects(()=>appendJournal(path,m,{kind:'attach',txHash:receipt.txHash}),{code:'EEXIST'});await lock.close();await rm(path+'.lock');
    await appendJournal(path,m,{kind:'attach',txHash:receipt.txHash});
    await writeFile(path,'{"partial":');await assert.rejects(()=>readJournal(path),/Truncated/);
  }finally{await rm(dir,{recursive:true,force:true});}
});

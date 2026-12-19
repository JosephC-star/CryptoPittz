import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {appendJournal,readJournal,replayJournal} from '../scripts/publication-receipt-journal.mjs';
import {checkSameNonceRetry} from '../scripts/check-publication-retry.mjs';
import {buildReservePublicationPlan} from '../scripts/build-reserve-publication-plan.mjs';
const manifest=JSON.parse(await readFile(new URL('../examples/claim-publication/manifest.json',import.meta.url)));
const plan=buildReservePublicationPlan(manifest,{distributionNow:0});
const state={now:'1796920161',budget:manifest.budgetAtomic,allocated:'0',paused:false,sealed:false,closed:false,canceled:false,reserveFunded:true,nextWeek:'2',scheduledBudget:'50000000',reserve:'0',nextOpens:'0',allocations:['0','0'],manifest:plan.manifestSha256,opens:String(manifest.opens),deadline:String(manifest.deadline)};
async function fixture(run){
 const dir=await mkdtemp(join(tmpdir(),'pittz-retry-')),journalPath=join(dir,'attempt.jsonl');
 await appendJournal(journalPath,manifest,{kind:'prepare',nonce:52,state});
 const read=n=>async url=>url.includes('/accounts/')?{address:manifest.owner,nonce:n}:{code:'successful',data:{nonce:n}};
 const args={manifest,journalPath,check:async()=>({state}),read:read(52)};
 try{await run(args,read);}finally{await rm(dir,{recursive:true,force:true});}
}
test('same-nonce retry binds the original call and retains the active attempt',()=>fixture(async args=>{
 const r=await checkSameNonceRetry(args);assert.equal(r.nonce,52);assert.deepEqual(r.call,plan.steps[1].call);
 await appendJournal(args.journalPath,manifest,{kind:'retry-same-nonce',preparedNonce:52,observedOwnerNonce:52,state});
 const events=await readJournal(args.journalPath);assert.equal(events.length,2);
 assert.equal(replayJournal(manifest,events).active.nonce,52);
 await assert.rejects(()=>appendJournal(args.journalPath,manifest,{kind:'retry-same-nonce',preparedNonce:53,observedOwnerNonce:53,state}),/same nonce/);
}));
test('advanced or regressed account nonce cannot be used to replace an uncertain attempt',()=>fixture(async(args,read)=>{
 for(const n of [51,53])await assert.rejects(()=>checkSameNonceRetry({...args,read:read(n)}),/nonce changed/);
}));
test('advanced contract state requires the original receipt instead of retrying',()=>fixture(async args=>{
 const rows=JSON.parse(plan.manifestCanonicalJson).allocations;
 await assert.rejects(()=>checkSameNonceRetry({...args,check:async()=>({state:{...state,allocated:manifest.budgetAtomic,allocations:rows.map(r=>r.amountAtomic)}})}),/advanced or diverged/);
}));
test('source disagreement, unavailable queries and known hashes all stop retry review',()=>fixture(async args=>{
 await assert.rejects(()=>checkSameNonceRetry({...args,read:async url=>url.includes('/accounts/')?{address:manifest.owner,nonce:52}:{code:'successful',data:{nonce:53}}}),/disagree/);
 await assert.rejects(()=>checkSameNonceRetry({...args,read:async()=>{throw Error('offline');}}),/offline/);
 await appendJournal(args.journalPath,manifest,{kind:'attach',txHash:'ab'.repeat(32)});
 await assert.rejects(()=>checkSameNonceRetry(args),/captured hash/);
}));

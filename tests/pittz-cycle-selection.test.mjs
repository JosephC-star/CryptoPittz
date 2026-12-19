import test from 'node:test';
import assert from 'node:assert/strict';
import {discoverCycles,readSelectedCycle,calendarSeconds,rankCycles,CONTRACT,PUBLISHER,TOKEN} from '../src/features/pittz-claims/model.js';
const encode=n=>{let s=BigInt(n).toString(16);return Buffer.from(s.padStart(s.length+s.length%2,'0'),'hex').toString('base64');};
const hex=n=>{let s=BigInt(n).toString(16);return s.padStart(s.length+s.length%2,'0');};
const manifest='ab'.repeat(32);
function row(cycle,opens,deadline){return {sender:PUBLISHER,receiver:CONTRACT,status:'success',value:'0',txHash:String(cycle).padStart(64,'0'),data:Buffer.from(`createCycle@${hex(cycle)}@${hex(opens)}@${hex(deadline)}@${manifest}`).toString('base64')};}
const records=[row(1,10,20),row(2,30,40),row(3,100,200)];
function query(now,overrides={}){return async(fn,args)=>{
 const id=args[0]?Number(BigInt('0x'+args[0])):0;
 const source={1:{opens:10,deadline:20,sealed:0,closed:1},2:{opens:30,deadline:40,sealed:1,closed:1},3:{opens:100,deadline:200,sealed:1,closed:0}}[id]||{};
 const values={getDistributionTime:now,getPausedSeconds:0,isPaused:0,getOpens:source.opens,getDeadline:source.deadline,isSealed:source.sealed,isClosed:source.closed,getBudget:50000000,getClaimedTotal:0,getExpired:0,getReserve:0,getAllocation:30000000,hasClaimed:0,...(overrides[id]||{}),...(overrides.global||{})};
 if(fn==='getRewardToken')return [Buffer.from(TOKEN).toString('base64')];
 if(fn==='getManifest')return [Buffer.from(manifest,'hex').toString('base64')];
 return [encode(values[fn])];
};}
const request=async()=>records;
test('selects sealed upcoming cycle 3 over closed cycle 2 and canceled cycle 1',async()=>{
 const state=await readSelectedCycle('cd'.repeat(32),{request,query:query(50)});
 assert.equal(state.cycle,'3');assert.equal(state.status,'upcoming');assert.equal(state.allocation,30000000n);
});
test('handles opening and exact deadline with a closed historical fallback',async()=>{
 assert.equal((await readSelectedCycle(null,{request,query:query(100)})).status,'connect');
 assert.equal((await readSelectedCycle('cd'.repeat(32),{request,query:query(100)})).status,'claimable');
 const ended=await readSelectedCycle(null,{request,query:query(200)});assert.equal(ended.cycle,'3');assert.equal(ended.status,'closed');
});
test('an active cycle takes priority over another upcoming cycle; unsealed cycles are skipped',async()=>{
 assert.deepEqual(rankCycles([{cycle:'3',opens:100n,deadline:200n},{cycle:'4',opens:300n,deadline:400n}],150n).map(c=>c.cycle),['3','4']);
 assert.equal((await readSelectedCycle(null,{request,query:query(50,{3:{isSealed:0}})})).cycle,'2');
 assert.equal(await readSelectedCycle(null,{request:async()=>[],query:query(50)}),null);
});
test('never selects partial history or accepts untrusted index payloads',async()=>{
 await assert.rejects(()=>discoverCycles(async()=>[...records,records[0]]),/history changed/);
 for(const change of [{sender:CONTRACT},{receiver:PUBLISHER},{status:'pending'},{value:'1'},{data:'!!'}])await assert.rejects(()=>discoverCycles(async()=>[{...records[0],...change}]));
 await assert.rejects(()=>discoverCycles(async()=>{throw Error('offline');}),/offline/);
 await assert.rejects(()=>readSelectedCycle(null,{request:async()=>[row(3,101,200)],query:query(50)}),/disagree/);
});
test('paginates creation history and refuses truncation at its bound',async()=>{
 let calls=0;
 const hundred=Array.from({length:100},(_,i)=>row(i+1,10+i*10,20+i*10));
 assert.equal((await discoverCycles(async url=>{calls++;return new URL(url).searchParams.get('from')==='0'?hundred:[];})).length,100);assert.equal(calls,2);
 await assert.rejects(()=>discoverCycles(async url=>{const page=Number(new URL(url).searchParams.get('from'));return Array.from({length:100},(_,i)=>row(page+i+1,10+(page+i)*10,20+(page+i)*10));}),/limit/);
});
test('pause-aware calendar projection shifts elapsed pauses and withholds dates while paused',()=>{
 assert.equal(calendarSeconds({paused:false,pausedSeconds:3600n},100n),3700n);
 assert.equal(calendarSeconds({paused:true,pausedSeconds:3600n},100n),null);
});

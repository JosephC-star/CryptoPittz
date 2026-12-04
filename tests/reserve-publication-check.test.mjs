import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {buildReservePublicationPlan} from '../scripts/build-reserve-publication-plan.mjs';
import {reconcilePublication, decodeView, checkPublication} from '../scripts/check-reserve-publication.mjs';
const m = JSON.parse(await readFile(new URL('../examples/claim-publication/manifest.json',import.meta.url)));
const p = buildReservePublicationPlan(m,{distributionNow:0});
const rows = JSON.parse(p.manifestCanonicalJson).allocations;
const fresh = () => ({now:'1796920161', budget:'0', allocated:'0', paused:false, sealed:false, closed:false, canceled:false, reserveFunded:true, nextWeek:'2', scheduledBudget:'50000000',reserve:'50000000',nextOpens:'0',allocations:['0','0']});
const created = () => ({...fresh(), budget:m.budgetAtomic, manifest:p.manifestSha256,opens:String(m.opens),deadline:String(m.deadline),reserve:'0'});
const filled = () => ({...created(),allocated:m.budgetAtomic,allocations:rows.map(r=>r.amountAtomic)});
test('reconciles create, batch, seal and published states without preparing a repeat',()=>{
  assert.equal(reconcilePublication(m,fresh()).nextCall.data,p.steps[0].call.data);
  assert.equal(reconcilePublication(m,created()).nextCall.data,p.steps[1].call.data);
  assert.equal(reconcilePublication(m,filled()).nextCall.data,p.steps[2].call.data);
  const s={...filled(),sealed:true,nextWeek:'3'};
  assert.equal(reconcilePublication(m,s).status,'published');
  s.now=String(m.deadline); assert.equal(reconcilePublication(m,s).status,'settlement-review');
  assert.equal(reconcilePublication(m,s).nextCall,null);
});
test('blocks inconsistent amounts, extra aggregate, wrong commitment, closed, paused and missed publication',()=>{
  for(const change of [{allocations:['1','0'],allocated:'1'},{allocations:[rows[0].amountAtomic,'0'],allocated:rows[0].amountAtomic},{allocated:'1'},{manifest:'ff'.repeat(32)},{closed:true},{canceled:true},{paused:true},{now:String(m.opens)},{nextWeek:'3'}]) assert.equal(reconcilePublication(m,{...created(),...change}).status,'blocked');
  assert.equal(reconcilePublication(m,{...fresh(),reserve:'49999999'}).status,'blocked');
  assert.throws(()=>reconcilePublication(m,{...created(),allocations:['0']}));
});
test('decodes strict VM values, treating false/zero as empty bytes rather than missing data',()=>{
  assert.equal(decodeView([''],'bool'),false);assert.equal(decodeView(['AQ=='],'bool'),true);
  assert.equal(decodeView([''],'integer'),'0');assert.equal(decodeView(['AA=='],'integer'),'0');
  for(const [v,t] of [[[],'integer'],[['!'],'integer'],[['Ag=='],'bool'],[['AA=='],'bool'],[[''],'hex32'],[['AQ==','AQ=='],'integer']]) assert.throws(()=>decodeView(v,t));
});
test('requires pinned code identity and rejects wrong network before VM reads',async()=>{
  await assert.rejects(()=>checkPublication(m),/codeHash/);
  await assert.rejects(()=>checkPublication(m,{expectedCodeHash:'known',read:async url=>url.endsWith('/config')?{data:{config:{erd_chain_id:'1'}}}:url.includes('/tokens/')?{identifier:m.token,decimals:6}:{ownerAddress:m.owner,codeHash:'known'}}),/mismatch/);
});
test('resumes only whole completed batches in a 51-wallet plan', async()=>{
  const fixture=JSON.parse(await readFile(new URL('../public/staking-preview/claim-fixture.json',import.meta.url)));
  const many={...m,budgetAtomic:'51',allocations:fixture.wallets.slice(0,51).map(r=>({wallet:r.wallet,amountAtomic:'1'}))};
  const plan=buildReservePublicationPlan(many,{distributionNow:0});
  const s={...created(),budget:'51',allocated:'50',manifest:plan.manifestSha256,allocations:[...Array(50).fill('1'),'0']};
  assert.equal(reconcilePublication(many,s).nextCall.data,plan.steps[2].call.data);
  s.allocations[50]='1';s.allocated='51';assert.equal(reconcilePublication(many,s).status,'seal-candidate');
});
test('reads and checks identity twice, detects changing state, and fails on VM errors',async()=>{
  const {decodeAddress}=await import('../scripts/prepare-devnet-claim.mjs');
  const encode=n=>{if(n===false||n==='0')return '';if(n===true)return 'AQ==';let h=BigInt(n).toString(16);return Buffer.from(h.padStart(h.length+h.length%2,'0'),'hex').toString('base64');};
  function reader({drift=false,fail=false}={}) {
    let budgetReads=0;
    return async(url,body)=>{
      if(url.endsWith('/config'))return {data:{config:{erd_chain_id:'D'}}};
      if(url.includes('/accounts/'))return {ownerAddress:m.owner,codeHash:'pinned'};
      if(url.includes('/tokens/'))return {identifier:m.token,decimals:6};
      let result;
      if(body.funcName==='getRewardToken')result=Buffer.from(m.token).toString('base64');
      else if(body.funcName==='getTeamWallet')result=decodeAddress(m.team).toString('base64');
      else {
        const values={getDistributionTime:'1796920161',isPaused:false,isReserveFunded:true,getNextWeek:'2',getScheduledBudget:'50000000',getReserve:'50000000',getNextPittzOpens:'0',getBudget:'0',getAllocated:'0',isSealed:false,isClosed:false,isCanceled:false,getAllocation:'0'};
        if(body.funcName==='getBudget')budgetReads++;
        result=encode(drift&&budgetReads>1&&body.funcName==='getReserve'?'49999999':values[body.funcName]);
      }
      return {code:'successful',data:{data:{returnCode:fail?'error':'ok',returnData:[result]}}};
    };
  }
  const report=await checkPublication(m,{expectedCodeHash:'pinned',read:reader()});
  assert.equal(report.status,'create-candidate');assert.equal(report.publicationReady,false);
  // Change the allocation total during the second snapshot.
  let reads=0;const base=reader();
  const changing=async(url,body)=>{const r=await base(url,body);if(body?.funcName==='getAllocated'&&++reads===2)r.data.data.returnData=['AQ=='];return r;};
  await assert.rejects(()=>checkPublication(m,{expectedCodeHash:'pinned',read:changing}),/State changed/);
  await assert.rejects(()=>checkPublication(m,{expectedCodeHash:'pinned',read:reader({fail:true})}),/VM query failed/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {REHEARSAL,digest,validateLargeRehearsal,verifyRehearsalWasm,buildLargeRehearsal} from '../scripts/build-large-rehearsal.mjs';
import {setupChoice,checkLargeRehearsal,requireFreshContract} from '../scripts/check-large-rehearsal.mjs';
import {buildWeeklyOperatorReview} from '../scripts/build-weekly-operator-review.mjs';
import {operatorInputs} from './helpers/operator-review-fixture.mjs';
import {decodeAddress} from '../scripts/prepare-devnet-claim.mjs';
const contract='erd1qqqqqqqqqqqqqpgq42424242424242424242424242424242424qwqxz76';
function planFixture(){
 const body={schemaVersion:1,mode:'devnet-large-rehearsal-setup',publicationReady:false,status:'awaiting-fresh-deployment',deployment:{...REHEARSAL,artifact:{sha256:REHEARSAL.wasmSha256,bytes:11925,expectedCodeHash:REHEARSAL.codeHash},constructor:{token:REHEARSAL.token,team:REHEARSAL.team,tokenHex:Buffer.from(REHEARSAL.token).toString('hex'),teamHex:decodeAddress(REHEARSAL.team).toString('hex')},metadata:{upgradeable:false,readable:true,payable:false,payableBySmartContract:false}},source:{reviewSha256:'ab'.repeat(32),cutoff:'2026-12-04T10:24:53.400Z',positiveWalletCount:833,publicationTransactions:19},scheduleAtomic:['50000000','50000000'],reserveAtomic:'100000000',firstCycle:'1',firstScheduleWeek:'1',timing:{opens:null,deadline:null,minimumPublicationLeadSeconds:10800},approvalCounts:{deployment:1,setup:2,firstPublication:19,firstSettlement:1},notice:'Devnet only'};
 return {...body,setupSha256:digest(body)};
}
const fresh={total:'0',reserve:'0',nextWeek:'0',nextOpens:'0',cycleBudget:'0',now:'1000',funded:false,paused:false};
const scheduled={...fresh,total:'100000000',budgets:['50000000','50000000'],ownerTokenBalance:'100000000'};
const funded={...scheduled,funded:true,reserve:'100000000',nextWeek:'1'};
test('two-cycle test plan keeps dates unset and separates setup from publication approvals',()=>{
 const p=planFixture();assert.equal(validateLargeRehearsal(p),p);assert.equal(p.source.publicationTransactions,19);assert.equal(p.approvalCounts.deployment+p.approvalCounts.setup+p.approvalCounts.firstPublication,22);assert.equal(p.timing.opens,null);
});
test('unknown or changed deployment, amounts, source summary and metadata are rejected',()=>{
 for(const change of [p=>{p.deployment.chainID='1'},p=>{p.deployment.token='BONEZ-real'},p=>{p.deployment.owner=p.deployment.team},p=>{p.deployment.metadata.upgradeable=true},p=>{p.deployment.constructor.team=p.deployment.owner},p=>{p.deployment.artifact.sha256='00'.repeat(32)},p=>{p.source.publicationTransactions=1},p=>{p.scheduleAtomic[1]='1'},p=>{p.privateKey='not accepted'},p=>{p.publicationReady=true},p=>{p.timing.opens=1234}]){
  const p=planFixture();change(p);const {setupSha256,...body}=p;p.setupSha256=digest(body);assert.throws(()=>validateLargeRehearsal(p));
 }
});
test('fresh setup emits only schedule then exact test-token funding calls, with zero native value',()=>{
 const p=planFixture(),a=setupChoice(p,contract,fresh),b=setupChoice(p,contract,scheduled);
 assert.equal(a.nextCall.data,'appendSchedule@02faf080@02faf080');assert.equal(b.nextCall.data,'ESDTTransfer@504954545a544553542d646238663433@05f5e100@66756e6452657365727665');
 for(const r of[a,b]){assert.equal(r.nextCall.receiver,contract);assert.equal(r.nextCall.sender,REHEARSAL.owner);assert.equal(r.nextCall.chainID,'D');assert.equal(r.nextCall.value,'0');assert.equal('nonce'in r.nextCall,false);}
 assert.equal(setupChoice(p,contract,funded).status,'ready-for-cycle-configuration');
});
test('partial, wrong, consumed and paused setups block rather than append or fund twice',()=>{
 const p=planFixture();
 for(const s of [{...fresh,funded:true},{...fresh,reserve:'1'},{...scheduled,total:'50000000'},{...scheduled,budgets:['1','99999999']},{...scheduled,ownerTokenBalance:'99999999'},{...funded,reserve:'50000000'},{...funded,cycleBudget:'50000000'},{...funded,paused:true}])assert.equal(setupChoice(p,contract,s).status,'blocked');
});
test('existing Cycle 3 contract and ordinary wallet addresses cannot be used as a fresh deployment',()=>{
 assert.throws(()=>requireFreshContract(REHEARSAL.originalContract),/different fresh/);assert.throws(()=>requireFreshContract(REHEARSAL.owner),/fresh/);assert.doesNotThrow(()=>requireFreshContract(contract));
});
test('WASM verification rejects even valid but unpinned WebAssembly and configured old reviews',()=>{
 assert.throws(()=>verifyRehearsalWasm(Buffer.from('0061736d01000000','hex')),/Exact/);
 const pkg=buildWeeklyOperatorReview(operatorInputs());assert.throws(()=>buildLargeRehearsal(pkg,Buffer.alloc(0)),/unconfigured/);
});
function reader(initial,options={}){
 let viewCount=0;
 return async(url,body)=>{
  if(url.endsWith('/network/config'))return {data:{config:{erd_chain_id:options.mainnet?'1':'D'}}};
  if(url.includes('/accounts/')&&!url.includes('/tokens/'))return {address:contract,ownerAddress:REHEARSAL.owner,codeHash:options.wrongCode?'wrong':REHEARSAL.codeHash,isUpgradeable:false,isReadable:true,isPayable:false,isPayableBySmartContract:false};
  if(url.includes('/accounts/')&&url.includes('/tokens/'))return {identifier:REHEARSAL.token,balance:'100000000'};
  if(url.includes('/tokens/'))return {identifier:REHEARSAL.token,decimals:6};
  const map={getScheduleTotal:'total',getReserve:'reserve',getNextWeek:'nextWeek',getNextPittzOpens:'nextOpens',isReserveFunded:'funded',isPaused:'paused',getDistributionTime:'now',getBudget:'cycleBudget'};
  let bytes;
  if(body.funcName==='getRewardToken')bytes=Buffer.from(REHEARSAL.token);
  else if(body.funcName==='getTeamWallet')bytes=decodeAddress(options.wrongTeam?REHEARSAL.owner:REHEARSAL.team);
  else{
   let v=body.funcName==='getScheduledBudget'?initial.budgets[Number.parseInt(body.args[0],16)-1]:initial[map[body.funcName]];
   if(body.funcName==='getReserve'&&options.changed&&++viewCount===2)v='1';
   const n=typeof v==='boolean'?(v?1n:0n):BigInt(v),h=n.toString(16);bytes=n===0n?Buffer.alloc(0):Buffer.from(h.padStart(h.length+h.length%2,'0'),'hex');
  }
  return {code:'successful',data:{data:{returnCode:'ok',returnData:[bytes.toString('base64')]}}};
 };
}
test('read-only checker binds identity and rereads setup before offering a call',async()=>{
 const p=planFixture();assert.equal((await checkLargeRehearsal(p,contract,{read:reader(fresh)})).status,'append-schedule-candidate');assert.equal((await checkLargeRehearsal(p,contract,{read:reader(funded)})).status,'ready-for-cycle-configuration');
 for(const opts of[{mainnet:true},{wrongCode:true},{wrongTeam:true},{changed:true}])await assert.rejects(()=>checkLargeRehearsal(p,contract,{read:reader(fresh,opts)}));
});

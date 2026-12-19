// Read-only bootstrap reconciliation. Calls returned here remain unsigned.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {REHEARSAL,validateLargeRehearsal,hex} from './build-large-rehearsal.mjs';
import {decodeAddress} from './prepare-devnet-claim.mjs';
import {decodeView} from './check-reserve-publication.mjs';
import {settlementRequest} from './check-cycle-settlement.mjs';
export function requireFreshContract(contract){
 const bytes=decodeAddress(contract);
 if(contract===REHEARSAL.originalContract||!bytes.subarray(0,8).every(n=>n===0)||bytes.every(n=>n===0))throw Error('A different fresh Devnet contract address is required.');
}
export function setupChoice(plan,contract,state){
 validateLargeRehearsal(plan);requireFreshContract(contract);
 const n=key=>{const value=state[key];if(typeof value!=='string'||!/^(0|[1-9]\d*)$/.test(value))throw Error('Invalid setup state integer.');return BigInt(value);};
 for(const key of ['total','reserve','nextWeek','nextOpens','cycleBudget','now'])n(key);
 if(typeof state.funded!=='boolean'||typeof state.paused!=='boolean')throw Error('Missing setup state flags.');
 const blocked=reason=>({status:'blocked',reason,nextCall:null});
 if(state.paused||n('cycleBudget')!==0n||n('nextOpens')!==0n)return blocked('Deployment is paused or Cycle 1 was already used.');
 const call=data=>({sender:REHEARSAL.owner,receiver:contract,chainID:'D',value:'0',data});
 if(n('total')===0n){
  if(state.funded||n('reserve')!==0n||n('nextWeek')!==0n)return blocked('Unexpected empty-schedule state.');
  return {status:'append-schedule-candidate',nextCall:call('appendSchedule@'+plan.scheduleAtomic.map(hex).join('@'))};
 }
 if(state.total!==plan.reserveAtomic||JSON.stringify(state.budgets)!==JSON.stringify(plan.scheduleAtomic))return blocked('Schedule differs from the reviewed two-cycle test reserve.');
 if(!state.funded){
  if(n('reserve')!==0n||n('nextWeek')!==0n)return blocked('Unexpected unfunded reserve state.');
  if(typeof state.ownerTokenBalance!=='string'||!/^(0|[1-9]\d*)$/.test(state.ownerTokenBalance)||BigInt(state.ownerTokenBalance)<BigInt(plan.reserveAtomic))return blocked('Owner needs the full test-token reserve before funding.');
  return {status:'fund-reserve-candidate',nextCall:call(['ESDTTransfer',Buffer.from(REHEARSAL.token).toString('hex'),hex(plan.reserveAtomic),Buffer.from('fundReserve').toString('hex')].join('@'))};
 }
 if(state.reserve!==plan.reserveAtomic||state.nextWeek!=='1')return blocked('Reserve is committed, consumed or inconsistent; investigate before publishing.');
 return {status:'ready-for-cycle-configuration',nextCall:null};
}
export async function checkLargeRehearsal(plan,contract,{read=settlementRequest}={}){
 validateLargeRehearsal(plan);
 requireFreshContract(contract);
 const api='https://devnet-api.multiversx.com',gateway='https://devnet-gateway.multiversx.com';
 const vm=async(funcName,args=[],type='integer')=>{
  const r=await read(gateway+'/vm-values/query',{scAddress:contract,funcName,args});
  if(r.code!=='successful'||r.data?.data?.returnCode!=='ok')throw Error('Bootstrap view failed: '+funcName);return decodeView(r.data.data.returnData,type);
 };
 const identity=async()=>{
  const net=await read(gateway+'/network/config'),account=await read(api+'/accounts/'+contract),token=await read(api+'/tokens/'+REHEARSAL.token);
  if(net.data?.config?.erd_chain_id!=='D'||account.address!==contract||account.ownerAddress!==REHEARSAL.owner||account.codeHash!==REHEARSAL.codeHash||account.isUpgradeable!==false||account.isReadable!==true||account.isPayable!==false||account.isPayableBySmartContract!==false||token.identifier!==REHEARSAL.token||token.decimals!==6)throw Error('New deployment identity, metadata or token mismatch.');
  if(await vm('getRewardToken',[],'text')!==REHEARSAL.token||await vm('getTeamWallet',[],'hex32')!==decodeAddress(REHEARSAL.team).toString('hex'))throw Error('New deployment constructor mismatch.');
 };
 const snapshot=async()=>{
  const s={};for(const[key,fn,type]of [['total','getScheduleTotal'],['reserve','getReserve'],['nextWeek','getNextWeek'],['nextOpens','getNextPittzOpens'],['funded','isReserveFunded','bool'],['paused','isPaused','bool'],['now','getDistributionTime']])s[key]=await vm(fn,[],type);
  s.cycleBudget=await vm('getBudget',['01']);
  if(s.total===plan.reserveAtomic)s.budgets=[await vm('getScheduledBudget',['01']),await vm('getScheduledBudget',['02'])];
  if(s.total===plan.reserveAtomic&&!s.funded){const balance=await read(api+'/accounts/'+REHEARSAL.owner+'/tokens/'+REHEARSAL.token);if(balance.identifier!==REHEARSAL.token)throw Error('Owner test-token balance identity mismatch.');s.ownerTokenBalance=balance.balance;}
  return s;
 };
 await identity();const first=await snapshot(),last=await snapshot();await identity();
 const stable=s=>JSON.stringify({...s,now:undefined});
 if(stable(first)!==stable(last)||BigInt(last.now)<BigInt(first.now))throw Error('Bootstrap state changed during reads; discard and review again.');
 return {mode:'read-only-devnet-bootstrap-check',checkedAt:new Date().toISOString(),contract,setupSha256:plan.setupSha256,state:last,...setupChoice(plan,contract,last),publicationReady:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [path,contract]=process.argv.slice(2);if(!path||!contract||process.argv.length!==4)throw Error('Usage: node scripts/check-large-rehearsal.mjs SETUP_PLAN NEW_CONTRACT');
 console.log(JSON.stringify(await checkLargeRehearsal(JSON.parse(await readFile(path,'utf8')),contract),null,2));
}

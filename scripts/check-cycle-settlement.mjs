// Read-only, Devnet-only settlement checks. No transaction is signed or sent here.
import {buildReservePublicationPlan} from './build-reserve-publication-plan.mjs';
import {decodeView} from './check-reserve-publication.mjs';
import {decodeAddress} from './prepare-devnet-claim.mjs';
export const settlementCall = manifest => buildReservePublicationPlan(manifest,{distributionNow:0}).settlement.call;
const uint = value => {if(typeof value!=='string'||!/^(0|[1-9]\d*)$/.test(value))throw Error('Invalid settlement integer.');return BigInt(value);};
export function settlementChoice(manifest,state) {
  const plan=buildReservePublicationPlan(manifest,{distributionNow:0});
  for(const key of ['paused','sealed','closed','canceled'])if(typeof state[key]!=='boolean')throw Error('Missing settlement flag.');
  const now=uint(state.now),budget=uint(state.budget),allocated=uint(state.allocated),claimed=uint(state.claimed),expired=uint(state.expired);
  uint(state.reserve);uint(state.opens);uint(state.deadline);
  const blocked=reason=>({status:'blocked',reason,nextCall:null});
  if(budget!==BigInt(manifest.budgetAtomic)||allocated!==budget||claimed>budget||state.manifest!==plan.manifestSha256||state.opens!==String(manifest.opens)||state.deadline!==String(manifest.deadline))return blocked('Cycle identity or accounting differs from the reviewed manifest.');
  const amountAtomic=String(budget-claimed);
  if(state.canceled||!state.sealed)return blocked('Only a sealed, uncanceled cycle can be settled.');
  if(state.closed){if(expired!==budget-claimed)return blocked('Closed cycle accounting is inconsistent.');return {status:'closed-on-chain',amountAtomic,nextCall:null};}
  if(expired!==0n)return blocked('Open cycle has an unexpected expired amount.');
  if(state.paused)return {status:'paused',amountAtomic,nextCall:null};
  if(now<BigInt(manifest.deadline))return {status:'waiting-for-deadline',amountAtomic,nextCall:null};
  return {status:'settlement-candidate',amountAtomic,nextCall:plan.settlement.call};
}
export const stableSettlement = state => JSON.stringify({...state,now:undefined});
export async function settlementRequest(url,body) {
  const r=await fetch(url,{signal:AbortSignal.timeout(15000),...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  if(!r.ok)throw Error('Devnet read failed: '+r.status);return r.json();
}
export async function checkSettlement(manifest,{expectedCodeHash,read=settlementRequest}={}) {
  buildReservePublicationPlan(manifest,{distributionNow:0});
  if(typeof expectedCodeHash!=='string'||! /^[A-Za-z0-9+/]{43}=$/.test(expectedCodeHash)||Buffer.from(expectedCodeHash,'base64').toString('base64')!==expectedCodeHash)throw Error('Verified deployed code hash required.');
  const api='https://devnet-api.multiversx.com',gateway='https://devnet-gateway.multiversx.com';
  const c=BigInt(manifest.cycle).toString(16).padStart(Math.ceil(BigInt(manifest.cycle).toString(16).length/2)*2,'0');
  const vm=async(funcName,args=[],type='integer')=>{
    const r=await read(gateway+'/vm-values/query',{scAddress:manifest.contract,funcName,args});
    if(r.code!=='successful'||r.data?.data?.returnCode!=='ok')throw Error('Settlement query failed: '+funcName);
    return decodeView(r.data.data.returnData,type);
  };
  const identity=async()=>{
    const net=await read(gateway+'/network/config'),account=await read(api+'/accounts/'+manifest.contract),token=await read(api+'/tokens/'+manifest.token);
    if(net.data?.config?.erd_chain_id!=='D'||account.address!==manifest.contract||account.ownerAddress!==manifest.owner||account.codeHash!==expectedCodeHash||token.identifier!==manifest.token||token.decimals!==6)throw Error('Settlement network, deployment, owner or token mismatch.');
    if(await vm('getRewardToken',[],'text')!==manifest.token||await vm('getTeamWallet',[],'hex32')!==decodeAddress(manifest.team).toString('hex'))throw Error('Settlement token or fixed team mismatch.');
  };
  const snapshot=async()=>{
    const s={};
    for(const [key,name,args,type] of [
      ['now','getDistributionTime',[]],['paused','isPaused',[],'bool'],['reserve','getReserve',[]],
      ['budget','getBudget',[c]],['allocated','getAllocated',[c]],['claimed','getClaimedTotal',[c]],['expired','getExpired',[c]],
      ['opens','getOpens',[c]],['deadline','getDeadline',[c]],['manifest','getManifest',[c],'hex32'],
      ['sealed','isSealed',[c],'bool'],['closed','isClosed',[c],'bool'],['canceled','isCanceled',[c],'bool']
    ])s[key]=await vm(name,args,type);
    return s;
  };
  await identity();const a=await snapshot(),b=await snapshot();await identity();
  if(stableSettlement(a)!==stableSettlement(b)||uint(b.now)<uint(a.now))throw Error('Settlement state changed during reads; review again.');
  return {mode:'read-only-devnet-settlement-check',checkedAt:new Date().toISOString(),state:b,...settlementChoice(manifest,b)};
}
function decoded(value){
  if(typeof value!=='string'||! /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value))throw Error('Malformed transfer evidence.');
  const bytes=Buffer.from(value,'base64');if(bytes.toString('base64')!==value)throw Error('Noncanonical transfer evidence.');return bytes.toString('utf8');
}
// Cross-shard recipient execution must be successful, not merely emitted by the contract.
export function verifySettlementTransfers(tx,hash,manifest,amountAtomic) {
  const call=settlementCall(manifest),amount=uint(amountAtomic);
  if(tx?.txHash!==hash||tx.status!=='success'||tx.sender!==call.sender||tx.receiver!==call.receiver||tx.value!=='0'||decoded(tx.data)!==call.data||!Array.isArray(tx.results))throw Error('Final settlement transfer evidence unavailable.');
  if(tx.logs?.events?.some(e=>e.identifier==='signalError')||tx.results.some(r=>['fail','failed','invalid'].includes(r.status)||(r.returnCode&&r.returnCode!=='ok')||r.logs?.events?.some(e=>e.identifier==='signalError')))throw Error('Settlement transfer reports an error.');
  const payments=tx.results.filter(r=>r.sender===manifest.contract&&/^(ESDTTransfer|ESDTNFTTransfer|MultiESDTNFTTransfer)@/.test(decoded(r.data)));
  if(amount===0n){if(payments.length)throw Error('Fully claimed cycle unexpectedly transferred tokens.');return {amountAtomic:'0',team:manifest.team,token:manifest.token,resultHashes:[]};}
  if(payments.length!==1)throw Error('Expected exactly one finalized team token transfer.');
  const r=payments[0],parts=decoded(r.data).split('@');
  if(r.originalTxHash!==hash||r.prevTxHash!==hash||r.status!=='success'||r.receiver!==manifest.team||r.value!=='0'||! /^[a-f0-9]{64}$/.test(r.hash)||parts.length!==3||parts[0]!=='ESDTTransfer'||parts[1]!==Buffer.from(manifest.token).toString('hex')||! /^(?:[a-f0-9]{2})+$/.test(parts[2])||BigInt('0x'+parts[2])!==amount)throw Error('Team transfer is pending or differs from the reviewed settlement.');
  return {amountAtomic,team:manifest.team,token:manifest.token,resultHashes:[r.hash]};
}

import {verifyHistoricalDeployment,HISTORICAL} from '../src/features/pittz-publisher/historical-deployment.js';
import {randomBytes} from 'node:crypto';
import {Address,AddressComputer} from '@multiversx/sdk-core';
import {buildLargeRehearsal,digest,REHEARSAL} from './build-large-rehearsal.mjs';
import {DEPLOYMENT} from '../src/features/pittz-publisher/deployment-policy.js';
import {appendDeployment,readJournal,replayDeployment} from './deployment-journal.mjs';
import {normalizePublicationReceipt} from './submit-reserve-publication.mjs';
import {checkLargeRehearsal} from './check-large-rehearsal.mjs';
export async function deploymentRequest(url,body){
 const r=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(20000),...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
 if(!r.ok){const e=Error('Devnet deployment read failed: '+r.status);e.status=r.status;throw e;}return r.json();
}
export function buildDeploymentCall(plan,pkg,wasm){
 if(JSON.stringify(buildLargeRehearsal(pkg,wasm))!==JSON.stringify(plan))throw Error('Deployment package differs from the reviewed setup and tested WASM.');
 return {sender:REHEARSAL.owner,receiver:DEPLOYMENT.receiver,chainID:'D',value:'0',data:[wasm.toString('hex'),'0500','0400',plan.deployment.constructor.tokenHex,plan.deployment.constructor.teamHex].join('@')};
}
export function createDeploymentController({plan,pkg,wasm,journalPath,read=deploymentRequest,verify=contract=>checkLargeRehearsal(plan,contract,{read})}){
 const call=buildDeploymentCall(plan,pkg,wasm),binding=digest({setupSha256:plan.setupSha256,call});
 const history=async()=>replayDeployment(binding,await readJournal(journalPath));
 let review=null,acknowledged=false;
 const context=async()=>{
  const net=await read('https://devnet-gateway.multiversx.com/network/config'),a=await read('https://devnet-api.multiversx.com/accounts/'+REHEARSAL.owner),b=await read('https://devnet-gateway.multiversx.com/address/'+REHEARSAL.owner+'/nonce');
  if(net.data?.config?.erd_chain_id!=='D'||a.address!==REHEARSAL.owner||!Number.isSafeInteger(a.nonce)||a.nonce<0||b.code!=='successful'||b.data?.nonce!==a.nonce)throw Error('Devnet identity or owner nonce sources disagree.');
  const predictedAddress=new AddressComputer().computeContractAddress(Address.newFromBech32(REHEARSAL.owner),BigInt(a.nonce)).toBech32();
  try{const target=await read('https://devnet-api.multiversx.com/accounts/'+predictedAddress);
   // The API returns a zeroed account with HTTP 200 for an unused address.
   if(target.address!==predictedAddress||target.nonce!==0||target.balance!=='0'||target.timestamp!==0||target.timestampMs!==0||target.code||target.codeHash||target.ownerAddress||target.deployTxHash)throw Error('Predicted deployment address already exists or cannot be verified unused; inspect wallet history.');
  }catch(e){if(e.status!==404)throw e;}
  return {nonce:a.nonce,predictedAddress};
 };
 return async(path,body)=>{
  if(path==='/api/status')return {owner:REHEARSAL.owner,team:REHEARSAL.team,token:REHEARSAL.token,wasmSha256:REHEARSAL.wasmSha256,metadata:'0400',binding,acknowledged,history:await history(),reserveAtomic:plan.reserveAtomic,walletCount:plan.source.positiveWalletCount};
  if(path==='/api/acknowledge'){
   if(body.reviewSha256!==binding||body.acknowledgeTestOnly!==true)throw Error('Exact deployment and explicit Devnet acknowledgement required.');acknowledged=true;review=null;return {accepted:true};
  }
  if(path==='/api/attach'){
   const h=await history();if(h.active?.txHash===body.txHash)return h;return appendDeployment(journalPath,binding,{kind:'attach',txHash:body.txHash});
  }
  if(path==='/api/reconcile'){
   const h=await history();if(!h.active)return {...h,notice:h.completed?'Deployment receipt, bytecode, constructor and metadata verified.':'No pending deployment.'};
   if(!h.active.txHash)throw Error('No captured deployment hash. Recover it from wallet history before another attempt.');
   const raw=await read('https://devnet-gateway.multiversx.com/transaction/'+h.active.txHash+'?withResults=true');
   if(h.active.gasMode==='historical-devnet'&&(raw.data?.transaction?.gasLimit!==HISTORICAL.maxGasLimit||raw.data?.transaction?.gasPrice!==HISTORICAL.gasPrice))throw Error('Fallback receipt exceeds or differs from the acknowledged fee cap.');
   const r=normalizePublicationReceipt(raw,h.active.txHash);
   if(r.sender!==call.sender||r.receiver!==call.receiver||r.chainID!=='D'||r.value!=='0'||r.data!==call.data||r.nonce!==h.active.nonce)throw Error('Receipt differs from the exact prepared deployment.');
   await appendDeployment(journalPath,binding,{kind:'receipt',txHash:r.txHash,status:r.status});
   if(r.status!=='success')return {status:r.status==='fail'?'failed-review':'pending'};
   const account=await read('https://devnet-api.multiversx.com/accounts/'+h.active.predictedAddress);
   if(account.deployTxHash!==r.txHash)throw Error('New contract is not linked to this deployment receipt.');
   const report=await verify(h.active.predictedAddress);
   if(report.contract!==h.active.predictedAddress||report.setupSha256!==plan.setupSha256||report.status!=='append-schedule-candidate')throw Error('Fresh deployment postconditions could not be verified.');
   return appendDeployment(journalPath,binding,{kind:'resolve',proof:{contract:h.active.predictedAddress,deployTxHash:r.txHash,codeHash:REHEARSAL.codeHash,owner:REHEARSAL.owner,token:REHEARSAL.token,team:REHEARSAL.team,metadata:'0400'}});
  }
  if(!acknowledged)throw Error('Review and acknowledge the exact Devnet deployment first.');
  if(path==='/api/review'||path==='/api/retry-review'){
   const h=await history(),retry=path==='/api/retry-review';
   if(h.completed||(!retry&&h.active)||(retry&&(!h.active||h.active.txHash)))throw Error('Resolve the existing deployment before another review.');
   if(body.estimateMode!==undefined&&body.estimateMode!=='historical-devnet')throw Error('Unsupported deployment estimate mode.');
   const historical=body.estimateMode==='historical-devnet';
   if(retry&&h.active?.gasMode==='historical-devnet'&&(!historical||h.active.sendAuthorized))throw Error('Inspect wallet history and reconcile the fallback. Signing recovery is available only before broadcast authorization.');
   if(historical&&(body.acknowledgeHistorical!==true||(!retry&&h.fallbackAttempted)||(retry&&h.active?.gasMode!=='historical-devnet')))throw Error('Explicit acknowledgement and an unused single Devnet fallback attempt required.');
   const fallback=historical?await verifyHistoricalDeployment(call,read):null;
   const c=await context();if(retry&&(c.nonce!==h.active.nonce||c.predictedAddress!==h.active.predictedAddress))throw Error('Exact same-nonce recovery unavailable; inspect the original receipt.');
   review={ticket:randomBytes(32).toString('hex'),created:Date.now(),...c,retry,fallback,prepared:false,sendGranted:false};
   return {ticket:review.ticket,call,...c,expectedNonce:c.nonce,...(fallback?{fallback}:{}),...(retry?{retry:true,expectedNonce:c.nonce}:{})};
  }
  if(!review||body.ticket!==review.ticket||Date.now()-review.created>180000)throw Error('Deployment review is missing or expired.');
  if(path==='/api/prepare'){
   const h=await history();if(review.prepared||h.completed||(!review.retry&&h.active))throw Error('Deployment attempt already recorded.');
   const c=await context();if(body.nonce!==review.nonce||c.nonce!==review.nonce||c.predictedAddress!==review.predictedAddress)throw Error('Deployment nonce or predicted address changed. Review again.');
   await appendDeployment(journalPath,binding,review.retry?{kind:'retry-same-nonce',...c}:{kind:'prepare',...c,...(review.fallback?{gasMode:'historical-devnet',baselineTxHash:HISTORICAL.txHash,maxGasLimit:HISTORICAL.maxGasLimit}:{})});review.prepared=true;return {recorded:true};
  }
  if(path==='/api/before-send'){
   const h=await history();if(!review.prepared||review.sendGranted||!h.active||h.active.txHash||h.active.nonce!==review.nonce)throw Error('This deployment cannot be sent again.');
   const c=await context();if(c.nonce!==review.nonce||c.predictedAddress!==review.predictedAddress)throw Error('Deployment nonce changed while signing; do not send.');
   if(review.fallback)await appendDeployment(journalPath,binding,{kind:'fallback-send-authorized',nonce:review.nonce});
   review.sendGranted=true;return {sendOnce:true};
  }
  throw Error('Unknown deployment operation.');
 };
}

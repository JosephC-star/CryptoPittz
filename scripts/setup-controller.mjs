import {randomBytes} from 'node:crypto';
import {checkLargeRehearsal} from './check-large-rehearsal.mjs';
import {validateLargeRehearsal,REHEARSAL} from './build-large-rehearsal.mjs';
import {appendSetup,readJournal,replaySetup,setupBinding,stableSetup} from './setup-receipt-journal.mjs';
import {normalizePublicationReceipt} from './submit-reserve-publication.mjs';
import {deploymentRequest} from './deployment-controller.mjs';
import {setupCalls} from '../src/features/pittz-publisher/setup-policy.js';
export function verifyFunding(tx,hash,call,nonce,plan,balance){
 const decoded=data=>typeof data==='string'?Buffer.from(data,'base64').toString('utf8'):null;
 if(tx?.txHash!==hash||tx.status!=='success'||tx.sender!==call.sender||tx.receiver!==call.receiver||tx.value!=='0'||tx.nonce!==nonce||decoded(tx.data)!==call.data||!Array.isArray(tx.results)||tx.pendingResults===true||tx.logs?.events?.some(e=>e.identifier==='signalError')||tx.results.some(r=>r.status!=='success'||r.returnCode&&r.returnCode!=='ok'||r.logs?.events?.some(e=>e.identifier==='signalError')))throw Error('Final funding transaction evidence is pending or mismatched.');
 if(balance?.identifier!==REHEARSAL.token||balance.balance!==plan.reserveAtomic)throw Error('Actual contract test-token balance differs from the reviewed reserve.');
 return {txHash:hash,contract:call.receiver,owner:REHEARSAL.owner,token:REHEARSAL.token,amountAtomic:plan.reserveAtomic,balanceAtomic:balance.balance};
}
export function createSetupController({plan,journalPath,getContract,read=deploymentRequest,check=contract=>checkLargeRehearsal(plan,contract,{read})}){
 validateLargeRehearsal(plan);const initial=JSON.stringify(plan);let review=null,accepted=null;
 const contract=async()=>{if(JSON.stringify(plan)!==initial)throw Error('Setup package changed; restart with the reviewed package.');const c=await getContract();if(!c)throw Error('Verify the new deployment before schedule setup.');setupCalls({...plan,contract:c});return c;};
 const history=c=>readJournal(journalPath).then(events=>replaySetup(plan,c,events));
 const candidate=async c=>{const report=await check(c);if(report.contract!==c||report.setupSha256!==plan.setupSha256||!report.nextCall)throw Error('No setup action available: '+(report.reason||report.status));const h=await history(c),expected=setupCalls({...plan,contract:c})[h.completed];if(JSON.stringify(report.nextCall)!==JSON.stringify(expected))throw Error('On-chain setup advanced outside this journal; inspect the existing setup receipts.');return report;};
 const nonce=async()=>{const a=await read('https://devnet-api.multiversx.com/accounts/'+REHEARSAL.owner),b=await read('https://devnet-gateway.multiversx.com/address/'+REHEARSAL.owner+'/nonce');if(a.address!==REHEARSAL.owner||!Number.isSafeInteger(a.nonce)||a.nonce<0||b.code!=='successful'||b.data?.nonce!==a.nonce)throw Error('Owner nonce sources disagree.');return a.nonce;};
 return async(path,body)=>{
  if(path==='/status'){
   const c=await getContract();if(!c)return {available:false,status:'waiting-for-deployment',history:null};
   await contract();const binding=setupBinding(plan,c);return {available:true,contract:c,binding,accepted:accepted===binding,scheduleAtomic:plan.scheduleAtomic,reserveAtomic:plan.reserveAtomic,token:REHEARSAL.token,owner:REHEARSAL.owner,team:REHEARSAL.team,history:await history(c)};
  }
  const c=await contract(),binding=setupBinding(plan,c);
  if(path==='/acknowledge'){if(body.reviewSha256!==binding||body.acknowledgeTestOnly!==true)throw Error('Acknowledge the exact test schedule and reserve.');accepted=binding;review=null;return {accepted:true};}
  if(path==='/attach'){const h=await history(c);if(h.active?.txHash===body.txHash)return h;return appendSetup(journalPath,plan,c,{kind:'attach',txHash:body.txHash});}
  if(path==='/reconcile'){
   const h=await history(c);if(!h.active)return {...h,notice:h.completed===2?'Schedule and funding verified. Ready to configure cycle dates.':'No pending setup attempt.'};
   if(!h.active.txHash)throw Error('No captured setup hash. Recover wallet history or review a same-nonce retry.');
   const receipt=normalizePublicationReceipt(await read('https://devnet-gateway.multiversx.com/transaction/'+h.active.txHash+'?withResults=true'),h.active.txHash);
   await appendSetup(journalPath,plan,c,{kind:'receipt',receipt});if(receipt.status!=='success')return {status:receipt.status==='fail'?'failed-review':'pending'};
   const r=await check(c);if(r.contract!==c||r.setupSha256!==plan.setupSha256)throw Error('Setup identity changed.');
   let proof;
   if(h.active.step===1){
    proof=verifyFunding(await read('https://devnet-api.multiversx.com/transactions/'+h.active.txHash+'?withResults=true'),h.active.txHash,setupCalls({...plan,contract:c})[1],h.active.nonce,plan,await read('https://devnet-api.multiversx.com/accounts/'+c+'/tokens/'+REHEARSAL.token));
    const after=await check(c);if(after.contract!==c||after.setupSha256!==plan.setupSha256||stableSetup(after.state)!==stableSetup(r.state))throw Error('Setup changed during funding verification; reconcile again.');
   }
   return appendSetup(journalPath,plan,c,{kind:'resolve',state:r.state,...(proof?{proof}:{})});
  }
  if(accepted!==binding)throw Error('Review and acknowledge the test schedule and funding first.');
  if(path==='/review'||path==='/retry-review'){
   const h=await history(c),retry=path==='/retry-review';
   if(h.completed===2||(!retry&&h.active)||(retry&&(!h.active||h.active.txHash)))throw Error('Resolve the existing setup attempt before another review.');
   const r=await candidate(c),n=await nonce();if(retry&&(h.active.nonce!==n||stableSetup(h.active.state)!==stableSetup(r.state)))throw Error('Same-nonce recovery unavailable; inspect the original receipt.');
   review={ticket:randomBytes(32).toString('hex'),created:Date.now(),call:r.nextCall,state:r.state,nonce:n,retry,prepared:false,sendGranted:false};
   return {ticket:review.ticket,call:review.call,expectedNonce:n,step:h.completed,retry};
  }
  if(!review||body.ticket!==review.ticket||Date.now()-review.created>180000)throw Error('Setup review missing or expired.');
  if(path==='/prepare'){
   const h=await history(c);if(review.prepared||h.completed===2||!review.retry&&h.active)throw Error('Setup attempt already recorded.');
   const r=await candidate(c),n=await nonce();if(body.nonce!==n||n!==review.nonce||stableSetup(r.state)!==stableSetup(review.state))throw Error('Setup state or nonce changed before signing.');
   await appendSetup(journalPath,plan,c,review.retry?{kind:'retry-same-nonce',state:r.state,nonce:n}:{kind:'prepare',step:h.completed,state:r.state,nonce:n});review.prepared=true;return {recorded:true};
  }
  if(path==='/before-send'){
   const h=await history(c);if(!review.prepared||review.sendGranted||!h.active||h.active.txHash||h.active.nonce!==review.nonce)throw Error('Setup attempt cannot be sent again.');
   const r=await candidate(c);if(await nonce()!==review.nonce||stableSetup(r.state)!==stableSetup(review.state))throw Error('Setup changed while signing; do not send.');review.sendGranted=true;return {sendOnce:true};
  }
  throw Error('Unknown setup operation.');
 };
}

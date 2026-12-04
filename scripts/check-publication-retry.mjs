// Explicit same-nonce retry preflight. Never releases or clears an attempt.
import {readJournal,replayJournal} from './publication-receipt-journal.mjs';
import {buildReservePublicationPlan} from './build-reserve-publication-plan.mjs';
import {checkPublication,reconcilePublication} from './check-reserve-publication.mjs';
async function get(url){const r=await fetch(url,{signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('Nonce read failed: '+r.status);return r.json();}
export async function checkSameNonceRetry({manifest,journalPath,expectedCodeHash,
  check=()=>checkPublication(manifest,{expectedCodeHash}),read=get}) {
  const history=replayJournal(manifest,await readJournal(journalPath)),active=history.active;
  if(!active || active.txHash || !Number.isSafeInteger(active.nonce))throw Error('Same-nonce retry requires an unresolved attempt without a captured hash.');
  const nonce=async()=>{
    const api=await read('https://devnet-api.multiversx.com/accounts/'+manifest.owner);
    const gateway=await read('https://devnet-gateway.multiversx.com/address/'+manifest.owner+'/nonce');
    if(api.address!==manifest.owner || gateway.code!=='successful' || !Number.isSafeInteger(api.nonce)||api.nonce!==gateway.data?.nonce)throw Error('Devnet nonce sources disagree or are unavailable.');
    if(api.nonce!==active.nonce)throw Error('Prepared nonce changed. Inspect wallet history and recover the original receipt instead.');
    return api.nonce;
  };
  const before=await nonce(),report=await check(),plan=buildReservePublicationPlan(manifest,{distributionNow:0});
  const call=plan.steps[active.step].call,choice=reconcilePublication(manifest,report.state);
  if(JSON.stringify(choice.nextCall)!==JSON.stringify(call))throw Error('Publishing state advanced or diverged. Recover the original receipt instead.');
  if(await nonce()!==before)throw Error('Owner nonce changed during retry preflight.');
  return {call,nonce:active.nonce,state:report.state};
}

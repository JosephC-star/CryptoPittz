// Single-step submission coordinator. The wallet transport is injected explicitly.
// No CLI auto-run, private keys, background signing, or automatic retry.
import {requireOperatorAcknowledgement} from './build-weekly-operator-review.mjs';
import {appendJournal, readJournal, replayJournal} from './publication-receipt-journal.mjs';
import {buildReservePublicationPlan} from './build-reserve-publication-plan.mjs';
import {reconcilePublication, checkPublication} from './check-reserve-publication.mjs';
const busy = new Set();
const hashOK = h => typeof h === 'string' && /^[a-f0-9]{64}$/.test(h);
const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);
export async function submitPublicationStep({manifest, journalPath, expectedCodeHash, wallet,
  check = () => checkPublication(manifest,{expectedCodeHash}),operatorPackage,operatorAcceptance}) {
  requireOperatorAcknowledgement(manifest,{operatorPackage,operatorAcceptance,expectedCodeHash});
  if(busy.has(journalPath)) throw Error('Another publication attempt is in progress.');
  busy.add(journalPath);
  try {
    const events=await readJournal(journalPath), history=replayJournal(manifest,events);
    if(history.active) throw Error('Resolve the previous attempt before signing again.');
    const plan=buildReservePublicationPlan(manifest,{distributionNow:0});
    const first=await check(), choice=reconcilePublication(manifest,first.state);
    if(!choice.nextCall) throw Error('No publishing call is available: '+choice.status);
    const call=choice.nextCall;
    // review() must check wallet/network/guardian/fees, construct a fresh nonce,
    // simulate gas, and return a nonsecret transaction review.
    const review=await wallet.review(call);
    if(!Number.isSafeInteger(review.nonce) || review.nonce<0) throw Error('Invalid reviewed nonce.');
    const before=await check(), again=reconcilePublication(manifest,before.state);
    if(!equal(again.nextCall,call)) throw Error('Publishing state changed during review.');
    await wallet.recheck(review,call);
    // This durable write is the mandatory gate BEFORE opening the wallet.
    const prepared=await appendJournal(journalPath,manifest,{kind:'prepare',state:before.state,nonce:review.nonce});
    if(!equal(plan.steps[prepared.active.step].call,call)) throw Error('Journal selected a different step.');
    const signed=await wallet.sign(review);
    await wallet.validateSigned(signed,review,call);
    const latest=await check(), current=reconcilePublication(manifest,latest.state);
    if(!equal(current.nextCall,call)) throw Error('Publishing state changed while signing. Do not send.');
    await wallet.recheck(review,call);
    // Exactly one send. Any exception/timeout leaves an unresolved journal entry.
    const hash=await wallet.send(signed);
    if(!hashOK(hash)) throw Error('Submission outcome is uncertain; inspect wallet history.');
    await appendJournal(journalPath,manifest,{kind:'attach',txHash:hash});
    return {status:'submitted',txHash:hash,publicationReady:false};
  } finally {busy.delete(journalPath);}
}
export function normalizePublicationReceipt(response, txHash) {
  const tx=response?.data?.transaction;
  if(!hashOK(txHash) || response.code!=='successful' || !tx || tx.hash!==txHash) throw Error('Receipt identity is unavailable.');
  if(typeof tx.data!=='string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(tx.data)) throw Error('Malformed receipt data.');
  const bytes=Buffer.from(tx.data,'base64');
  if(bytes.toString('base64')!==tx.data || !['success','pending','executed','received','fail','failed','invalid'].includes(tx.status)) throw Error('Unknown receipt state.');
  // A successful wrapper must not hide a smart-contract error.
  const errors=tx.logs?.events?.some(e=>e.identifier==='signalError') || tx.smartContractResults?.some(r=>r.returnCode && r.returnCode!=='ok');
  const status=['fail','failed','invalid'].includes(tx.status)||errors?'fail':tx.status==='success'?'success':'pending';
  return {txHash,status,sender:tx.sender,receiver:tx.receiver,chainID:tx.chainID,value:tx.value,
    data:bytes.toString('utf8'),nonce:tx.nonce};
}
export async function reconcileSubmittedStep({manifest,journalPath,expectedCodeHash,
  readReceipt=async hash=>{
    const r=await fetch('https://devnet-gateway.multiversx.com/transaction/'+hash+'?withResults=true',{signal:AbortSignal.timeout(15000)});
    if(!r.ok) throw Error('Receipt read failed: '+r.status);return r.json();
  }, check=()=>checkPublication(manifest,{expectedCodeHash})}) {
  const history=replayJournal(manifest,await readJournal(journalPath));
  if(!history.active?.txHash) throw Error('No captured hash. Inspect wallet history; do not resubmit.');
  const receipt=normalizePublicationReceipt(await readReceipt(history.active.txHash),history.active.txHash);
  await appendJournal(journalPath,manifest,{kind:'receipt',receipt});
  if(receipt.status!=='success') return {status:receipt.status==='fail'?'failed-review':'pending',publicationReady:false};
  const report=await check();
  return appendJournal(journalPath,manifest,{kind:'resolve',state:report.state});
}

// Local append-only receipt journal. No signing, broadcasting, or automatic retries.
import {open, readFile, unlink} from 'node:fs/promises';
import {dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {buildReservePublicationPlan} from './build-reserve-publication-plan.mjs';
import {reconcilePublication, checkPublication} from './check-reserve-publication.mjs';
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const fail = message => {throw Error(message);};
function progress(manifest, state, plan) {
  const r = reconcilePublication(manifest,state);
  if(r.status === 'blocked') fail(r.reason);
  if(r.status === 'published' || r.status === 'settlement-review') return plan.steps.length;
  const index = plan.steps.findIndex(s=>JSON.stringify(s.call)===JSON.stringify(r.nextCall));
  if(index<0) fail('Unknown next call.');
  return index;
}
export function replayJournal(manifest, events) {
  const plan=buildReservePublicationPlan(manifest,{distributionNow:0});
  let previous='0'.repeat(64), active=null, completed=-1;
  const usedHashes=new Set();
  for(let i=0;i<events.length;i++) {
    const e=events[i], {checksum,...payload}=e;
    if(e.sequence!==i || e.previous!==previous || e.manifestSha256!==plan.manifestSha256 || checksum!==digest(payload)) fail('Journal integrity or manifest mismatch.');
    if(e.kind==='prepare') {
      if(active || !Number.isInteger(e.step) || e.step<=completed || e.step>=plan.steps.length || e.callDigest!==digest(plan.steps[e.step].call)) fail('Unresolved attempt or invalid prepared step.');
      if(e.nonce!==undefined && (!Number.isSafeInteger(e.nonce)||e.nonce<0)) fail('Invalid prepared nonce.');
      active={step:e.step,txHash:null,receipt:null,...(e.nonce!==undefined?{nonce:e.nonce}:{})};
    } else if(e.kind==='attach') {
      if(!active || active.txHash || !hash(e.txHash) || usedHashes.has(e.txHash)) fail('Invalid or reused transaction hash.');
      active.txHash=e.txHash;usedHashes.add(e.txHash);
    } else if(e.kind==='receipt') {
      if(!active?.txHash || e.receipt.txHash!==active.txHash || !['pending','success','fail'].includes(e.receipt.status)) fail('Receipt does not belong to the active attempt.');
      const call=plan.steps[active.step].call, r=e.receipt;
      if(Object.keys(r).some(k=>!['txHash','status','sender','receiver','chainID','value','data','nonce'].includes(k))) fail('Only normalized public receipt fields may be stored.');
      if(active.nonce!==undefined && r.nonce!==active.nonce) fail('Receipt nonce differs from the prepared attempt.');
      if(r.sender!==call.sender || r.receiver!==call.receiver || r.chainID!=='D' || r.value!=='0' || r.data!==call.data || !Number.isSafeInteger(r.nonce) || r.nonce<0) fail('Receipt transaction differs from the planned call.');
      if(active.receipt && active.receipt.status!=='pending' && digest(active.receipt)!==digest(r)) fail('Conflicting terminal receipt; investigate.');
      active.receipt=r;
    } else if(e.kind==='resolve') {
      if(!active || active.receipt?.status!=='success' || !hash(e.stateDigest) || !Number.isInteger(e.observedProgress) || e.observedProgress<=active.step || e.observedProgress>plan.steps.length) fail('Successful receipt and advanced contract state required.');
      completed=e.observedProgress-1;active=null;
    } else if(e.kind==='retry-same-nonce') {
      if(!active || active.txHash || !Number.isSafeInteger(active.nonce) || e.preparedNonce!==active.nonce || e.observedOwnerNonce!==active.nonce || e.observedProgress!==active.step || !hash(e.stateDigest)) fail('Exact same nonce and unchanged publishing step required.');
    } else fail('Unknown journal event.');
    previous=checksum;
  }
  return {manifestSha256:plan.manifestSha256,previous,active,completed,publicationReady:false,
    status:active ? (active.receipt?.status==='fail'?'failed-review':active.txHash?'receipt-or-state-review':'signing-outcome-unknown'):'idle'};
}
export function journalEvent(manifest, events, action) {
  const current=replayJournal(manifest,events), plan=buildReservePublicationPlan(manifest,{distributionNow:0});
  let detail;
  if(action.kind==='prepare') {
    if(current.active) fail('Unresolved attempt blocks another preparation.');
    const step=progress(manifest,action.state,plan);
    if(step===plan.steps.length) fail('Publication is already complete.');
    detail={kind:'prepare',step,callDigest:digest(plan.steps[step].call),stateDigest:digest(action.state),...(action.nonce!==undefined?{nonce:action.nonce}:{})};
  } else if(action.kind==='attach') detail={kind:'attach',txHash:action.txHash};
  else if(action.kind==='receipt') detail={kind:'receipt',receipt:action.receipt};
  else if(action.kind==='resolve') detail={kind:'resolve',observedProgress:progress(manifest,action.state,plan),stateDigest:digest(action.state)};
  else if(action.kind==='retry-same-nonce') detail={kind:'retry-same-nonce',preparedNonce:action.preparedNonce,observedOwnerNonce:action.observedOwnerNonce,observedProgress:progress(manifest,action.state,plan),stateDigest:digest(action.state)};
  else fail('Unknown action.');
  const payload={sequence:events.length,previous:current.previous,manifestSha256:current.manifestSha256,...detail};
  const e={...payload,checksum:digest(payload)};
  replayJournal(manifest,[...events,e]);return e;
}
export async function readJournal(path) {
  let bytes;try {bytes=await readFile(path,'utf8');} catch(e) {if(e.code==='ENOENT')return [];throw e;}
  if(!bytes.endsWith('\n')) fail('Truncated journal; preserve it and investigate.');
  return bytes.slice(0,-1).split('\n').map(line=>JSON.parse(line));
}
export async function appendJournal(path,manifest,action) {
  // One cooperating writer; never automatically break a stale lock after a crash.
  const lock=await open(path+'.lock','wx',0o600);
  try {
    const events=await readJournal(path), e=journalEvent(manifest,events,action);
    const file=await open(path,'a',0o600);
    try {await file.writeFile(JSON.stringify(e)+'\n');await file.sync();} finally {await file.close();}
    const directory=await open(dirname(path),'r');try {await directory.sync();} finally {await directory.close();}
    return replayJournal(manifest,[...events,e]);
  } finally {await lock.close();await unlink(path+'.lock');}
}

// CLI state actions use fresh read-only checks. Receipt files must be independently
// fetched/normalized; this module does not establish receipt authenticity/finality.
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [manifestPath,journalPath,kind,argument]=process.argv.slice(2);
  if(!manifestPath || !journalPath || !['status','prepare','attach','receipt','resolve'].includes(kind)) fail('Usage: node scripts/publication-receipt-journal.mjs MANIFEST JOURNAL status|prepare|attach|receipt|resolve [CODE_HASH|TX_HASH|RECEIPT_FILE]');
  const manifest=JSON.parse(await readFile(manifestPath,'utf8'));
  let result;
  if(kind==='status') result=replayJournal(manifest,await readJournal(journalPath));
  else {
    let action={kind};
    if(kind==='prepare'||kind==='resolve') {
      const report=await checkPublication(manifest,{expectedCodeHash:argument});
      action.state=report.state;
    } else if(kind==='attach') action.txHash=argument;
    else action.receipt=JSON.parse(await readFile(argument,'utf8'));
    result=await appendJournal(journalPath,manifest,action);
  }
  console.log(JSON.stringify(result,null,2));
}

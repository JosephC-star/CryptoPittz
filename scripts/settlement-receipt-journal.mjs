// Separate, durable settlement journal: publication history is never rewritten.
import {open,unlink} from 'node:fs/promises';
import {dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {readJournal} from './publication-receipt-journal.mjs';
import {buildReservePublicationPlan} from './build-reserve-publication-plan.mjs';
import {settlementChoice,settlementCall} from './check-cycle-settlement.mjs';
export {readJournal};
export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const hash=h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function replaySettlement(manifest,events) {
  const manifestSha256=buildReservePublicationPlan(manifest,{distributionNow:0}).manifestSha256,call=settlementCall(manifest);
  let previous='0'.repeat(64),active=null,completed=false;
  for(let i=0;i<events.length;i++){
    const e=events[i],{checksum,...body}=e;
    if(e.sequence!==i||e.previous!==previous||e.mode!=='devnet-settlement-journal-v1'||e.manifestSha256!==manifestSha256||checksum!==digest(body))throw Error('Settlement journal integrity or manifest mismatch.');
    if(e.kind==='prepare'){
      const choice=settlementChoice(manifest,e.state);
      if(active||completed||!choice.nextCall||!Number.isSafeInteger(e.nonce)||e.nonce<0||e.amountAtomic!==choice.amountAtomic)throw Error('Invalid or duplicate settlement preparation.');
      active={nonce:e.nonce,amountAtomic:e.amountAtomic,reserve:e.state.reserve,txHash:null,receipt:null};
    }else if(e.kind==='attach'){
      if(!active||active.txHash||!hash(e.txHash))throw Error('No recoverable settlement attempt or invalid hash.');active.txHash=e.txHash;
    }else if(e.kind==='receipt'){
      const r=e.receipt;
      if(!active?.txHash||!r||Object.keys(r).some(k=>!['txHash','status','sender','receiver','chainID','value','data','nonce'].includes(k))||r.txHash!==active.txHash||r.nonce!==active.nonce||r.sender!==call.sender||r.receiver!==call.receiver||r.chainID!=='D'||r.value!=='0'||r.data!==call.data||!['success','pending','fail'].includes(r.status))throw Error('Settlement receipt differs from the prepared call.');
      if(active.receipt&&active.receipt.status!=='pending'&&!same(active.receipt,r))throw Error('Conflicting terminal settlement receipt.');active.receipt=r;
    }else if(e.kind==='resolve'){
      const choice=settlementChoice(manifest,e.state),proof=e.proof;
      if(!active||active.receipt?.status!=='success'||choice.status!=='closed-on-chain'||choice.amountAtomic!==active.amountAtomic||e.state.reserve!==active.reserve||proof?.amountAtomic!==active.amountAtomic||proof.team!==manifest.team||proof.token!==manifest.token||!Array.isArray(proof.resultHashes)||proof.resultHashes.length!==(active.amountAtomic==='0'?0:1)||!proof.resultHashes.every(hash))throw Error('Closed state, unchanged reserve and verified team transfer required.');
      active=null;completed=true;
    }else if(e.kind==='retry-same-nonce'){
      const choice=settlementChoice(manifest,e.state);
      if(!active||active.txHash||e.observedNonce!==active.nonce||!choice.nextCall||choice.amountAtomic!==active.amountAtomic||e.state.reserve!==active.reserve)throw Error('Settlement retry must retain the nonce and unchanged amount.');
    }else throw Error('Unknown settlement journal event.');
    previous=checksum;
  }
  return {manifestSha256,previous,active,completed,status:active?(active.receipt?.status==='fail'?'failed-review':active.txHash?'receipt-or-transfer-review':'signing-outcome-unknown'):'idle'};
}
export async function appendSettlement(path,manifest,action){
  const lock=await open(path+'.lock','wx',0o600);
  try{
    const events=await readJournal(path),h=replaySettlement(manifest,events);
    const body={sequence:events.length,previous:h.previous,mode:'devnet-settlement-journal-v1',manifestSha256:h.manifestSha256,...action};
    const event={...body,checksum:digest(body)},result=replaySettlement(manifest,[...events,event]);
    const file=await open(path,'a',0o600);try{await file.writeFile(JSON.stringify(event)+'\n');await file.sync();}finally{await file.close();}
    const dir=await open(dirname(path),'r');try{await dir.sync();}finally{await dir.close();}return result;
  }finally{await lock.close();await unlink(path+'.lock');}
}

import {HISTORICAL} from '../src/features/pittz-publisher/historical-deployment.js';
import {open,unlink} from 'node:fs/promises';
import {dirname} from 'node:path';
import {readJournal} from './publication-receipt-journal.mjs';
import {digest,REHEARSAL} from './build-large-rehearsal.mjs';
export {readJournal};
const hash=h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h);
export function replayDeployment(binding,events){
 let previous='0'.repeat(64),active=null,completed=false,deployedAddress=null,fallbackAttempted=false;
 for(let i=0;i<events.length;i++){
  const e=events[i],{checksum,...body}=e;
  if(e.sequence!==i||e.previous!==previous||e.mode!=='devnet-pinned-deployment-v1'||e.binding!==binding||checksum!==digest(body))throw Error('Deployment journal integrity or package mismatch.');
  if(e.kind==='prepare'){
   if(active||completed||!Number.isSafeInteger(e.nonce)||e.nonce<0||typeof e.predictedAddress!=='string')throw Error('Invalid or duplicate deployment preparation.');
   if(e.gasMode!==undefined&&e.gasMode!=='historical-devnet')throw Error('Unknown deployment gas mode.');
   if(e.gasMode==='historical-devnet'){if(fallbackAttempted||e.baselineTxHash!==HISTORICAL.txHash||e.maxGasLimit!==HISTORICAL.maxGasLimit)throw Error('Single pinned fallback attempt required.');fallbackAttempted=true;}
   active={nonce:e.nonce,predictedAddress:e.predictedAddress,txHash:null,receiptStatus:null,...(e.gasMode?{gasMode:e.gasMode,sendAuthorized:false}:{})};
  }else if(e.kind==='attach'){
   if(!active||active.txHash||!hash(e.txHash))throw Error('No recoverable deployment or invalid hash.');active.txHash=e.txHash;
  }else if(e.kind==='receipt'){
   if(!active?.txHash||e.txHash!==active.txHash||!['pending','success','fail'].includes(e.status)||active.receiptStatus&&active.receiptStatus!=='pending'&&active.receiptStatus!==e.status)throw Error('Conflicting or unrelated deployment receipt.');active.receiptStatus=e.status;
  }else if(e.kind==='fallback-send-authorized'){
   if(!active||active.gasMode!=='historical-devnet'||active.txHash||active.sendAuthorized||e.nonce!==active.nonce)throw Error('Fallback broadcast authorization is single use.');active.sendAuthorized=true;
  }else if(e.kind==='retry-same-nonce'){
   if(!active||active.gasMode==='historical-devnet'&&active.sendAuthorized||active.txHash||e.nonce!==active.nonce||e.predictedAddress!==active.predictedAddress)throw Error('Retry must preserve the exact deployment nonce and address.');
  }else if(e.kind==='resolve'){
   if(!active||active.receiptStatus!=='success'||e.proof?.contract!==active.predictedAddress||e.proof.deployTxHash!==active.txHash||e.proof.codeHash!==REHEARSAL.codeHash||e.proof.owner!==REHEARSAL.owner||e.proof.token!==REHEARSAL.token||e.proof.team!==REHEARSAL.team||e.proof.metadata!=='0400')throw Error('Verified deployment identity and exact metadata required.');
   deployedAddress=active.predictedAddress;active=null;completed=true;
  }else throw Error('Unknown deployment journal event.');previous=checksum;
 }
 return {binding,previous,active,completed,deployedAddress,fallbackAttempted,status:active?(active.receiptStatus==='fail'?'failed-review':active.txHash?'receipt-or-deployment-review':'signing-outcome-unknown'):'idle'};
}
export async function appendDeployment(path,binding,action){
 const lock=await open(path+'.lock','wx',0o600);
 try{
  const events=await readJournal(path),h=replayDeployment(binding,events),body={sequence:events.length,previous:h.previous,mode:'devnet-pinned-deployment-v1',binding,...action};
  const event={...body,checksum:digest(body)},history=replayDeployment(binding,[...events,event]);
  const f=await open(path,'a',0o600);try{await f.writeFile(JSON.stringify(event)+'\n');await f.sync();}finally{await f.close();}
  const dir=await open(dirname(path),'r');try{await dir.sync();}finally{await dir.close();}return history;
 }finally{await lock.close();await unlink(path+'.lock');}
}

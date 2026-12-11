// Setup history is separate from deployment, publication and settlement journals.
import {open,unlink} from 'node:fs/promises';
import {dirname} from 'node:path';
import {readJournal} from './publication-receipt-journal.mjs';
import {digest,REHEARSAL,validateLargeRehearsal} from './build-large-rehearsal.mjs';
import {setupChoice} from './check-large-rehearsal.mjs';
import {setupCalls} from '../src/features/pittz-publisher/setup-policy.js';
export {readJournal};
const hash=h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h);
export function setupBinding(plan,contract){validateLargeRehearsal(plan);return digest({mode:'devnet-setup-v1',setupSha256:plan.setupSha256,contract,calls:setupCalls({...plan,contract})});}
export function replaySetup(plan,contract,events){
 const binding=setupBinding(plan,contract),calls=setupCalls({...plan,contract});let previous='0'.repeat(64),active=null,completed=0;
 for(let i=0;i<events.length;i++){
  const e=events[i],{checksum,...body}=e;
  if(e.sequence!==i||e.previous!==previous||e.mode!=='devnet-setup-v1'||e.binding!==binding||checksum!==digest(body))throw Error('Setup journal integrity or package mismatch.');
  if(e.kind==='prepare'){
   const choice=setupChoice(plan,contract,e.state);
   if(active||completed>=2||e.step!==completed||!Number.isSafeInteger(e.nonce)||e.nonce<0||JSON.stringify(choice.nextCall)!==JSON.stringify(calls[completed]))throw Error('Invalid or duplicate setup preparation.');
   active={step:completed,nonce:e.nonce,state:e.state,txHash:null,receipt:null};
  }else if(e.kind==='attach'){
   if(!active||active.txHash||!hash(e.txHash))throw Error('No recoverable setup attempt or invalid hash.');active.txHash=e.txHash;
  }else if(e.kind==='receipt'){
   const r=e.receipt,c=active&&calls[active.step];
   if(!active?.txHash||!r||r.txHash!==active.txHash||r.nonce!==active.nonce||r.sender!==c.sender||r.receiver!==c.receiver||r.chainID!=='D'||r.value!=='0'||r.data!==c.data||!['success','pending','fail'].includes(r.status))throw Error('Setup receipt differs from the prepared call.');
   if(active.receipt&&active.receipt.status!=='pending'&&JSON.stringify(active.receipt)!==JSON.stringify(r))throw Error('Conflicting terminal setup receipt.');active.receipt=r;
  }else if(e.kind==='retry-same-nonce'){
   if(!active||active.txHash||e.nonce!==active.nonce||stableSetup(e.state)!==stableSetup(active.state)||JSON.stringify(setupChoice(plan,contract,e.state).nextCall)!==JSON.stringify(calls[active.step]))throw Error('Retry requires the same nonce and unchanged setup state.');
  }else if(e.kind==='resolve'){
   const choice=setupChoice(plan,contract,e.state);
   if(!active||active.receipt?.status!=='success')throw Error('Successful setup receipt required.');
   if(active.step===0){if(choice.status!=='fund-reserve-candidate')throw Error('Exact unfunded schedule must reconcile.');}
   else{
    const p=e.proof;
    if(choice.status!=='ready-for-cycle-configuration'||p?.txHash!==active.txHash||p.contract!==contract||p.owner!==REHEARSAL.owner||p.token!==REHEARSAL.token||p.amountAtomic!==plan.reserveAtomic||p.balanceAtomic!==plan.reserveAtomic)throw Error('Verified funding receipt, reserve and actual contract token balance required.');
   }
   active=null;completed++;
  }else throw Error('Unknown setup journal event.');previous=checksum;
 }
 return {binding,previous,active,completed,status:active?(active.receipt?.status==='fail'?'failed-review':active.txHash?'receipt-or-state-review':'signing-outcome-unknown'):'idle'};
}
// Spendable owner balance and the running clock can change without changing the
// contract's committed schedule/reserve. The live checker still requires funds.
export const stableSetup=state=>JSON.stringify({...state,now:undefined,ownerTokenBalance:undefined});
export async function appendSetup(path,plan,contract,action){
 const lock=await open(path+'.lock','wx',0o600);
 try{
  const events=await readJournal(path),h=replaySetup(plan,contract,events),body={sequence:events.length,previous:h.previous,mode:'devnet-setup-v1',binding:h.binding,...action};
  const event={...body,checksum:digest(body)},result=replaySetup(plan,contract,[...events,event]);
  const file=await open(path,'a',0o600);try{await file.writeFile(JSON.stringify(event)+'\n');await file.sync();}finally{await file.close();}
  const dir=await open(dirname(path),'r');try{await dir.sync();}finally{await dir.close();}return result;
 }finally{await lock.close();await unlink(path+'.lock');}
}

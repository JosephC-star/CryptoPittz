// Browser-safe claim orchestration. Wallet and network transports are explicit.
import {API,GATEWAY,CONTRACT,TOKEN,integerHex} from './model.js';
export const CLAIM_RECORD_KEY='pittz-claims-devnet:claim-record-v1';
export const validHash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
export function base64Text(value){
  if(typeof value!=='string'||! /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value))throw Error('Malformed claim receipt.');
  const text=atob(value);if(btoa(text)!==value)throw Error('Noncanonical claim receipt.');return text;
}
export const claimCall=(wallet,cycle)=>({sender:wallet,receiver:CONTRACT,value:'0',chainID:'D',data:'claim@'+integerHex(cycle)});
export function validateClaimRecord(record){
  if(!record||Object.keys(record).some(k=>!['schemaVersion','chainID','contract','token','wallet','cycle','amountAtomic','nonce','txHash','result'].includes(k))||record.schemaVersion!==1||record.chainID!=='D'||record.contract!==CONTRACT||record.token!==TOKEN||typeof record.wallet!=='string'||!/^erd1[a-z0-9]{58}$/.test(record.wallet)||typeof record.amountAtomic!=='string'||! /^[1-9]\d{0,19}$/.test(record.amountAtomic)||!Number.isSafeInteger(record.nonce)||record.nonce<0||record.txHash!==null&&!validHash(record.txHash)||![null,'confirmed','failed'].includes(record.result)||record.result&&!record.txHash)throw Error('Saved claim needs investigation. Preserve it and check wallet history.');
  integerHex(record.cycle);return record;
}
export function claimReceiptStatus(response,record,hash=record.txHash){
  validateClaimRecord(record);const tx=response?.data?.transaction,call=claimCall(record.wallet,record.cycle);
  if(!validHash(hash)||response?.code!=='successful'||!tx||tx.hash!==hash||tx.sender!==record.wallet||tx.receiver!==CONTRACT||tx.chainID!=='D'||String(tx.value)!=='0'||tx.nonce!==record.nonce||base64Text(tx.data)!==call.data)throw Error('Receipt does not match this wallet’s exact claim.');
  if(!['success','pending','executed','received','fail','failed','invalid'].includes(tx.status))throw Error('Unknown claim receipt status.');
  const errors=tx.logs?.events?.some(e=>e.identifier==='signalError')||tx.smartContractResults?.some(r=>r.returnCode&&r.returnCode!=='ok'||r.logs?.events?.some(e=>e.identifier==='signalError'));
  return ['fail','failed','invalid'].includes(tx.status)||errors?'failed':tx.status==='success'?'executed':'pending';
}
export function verifyClaimPayment(tx,record,hash=record.txHash){
  validateClaimRecord(record);
  if(tx?.txHash!==hash||tx.status!=='success'||tx.sender!==record.wallet||tx.receiver!==CONTRACT||String(tx.value)!=='0'||base64Text(tx.data)!==claimCall(record.wallet,record.cycle).data||!Array.isArray(tx.results))throw Error('Claim payout confirmation is not available yet.');
  if(tx.logs?.events?.some(e=>e.identifier==='signalError')||tx.results.some(r=>['fail','failed','invalid'].includes(r.status)||r.returnCode&&r.returnCode!=='ok'||r.logs?.events?.some(e=>e.identifier==='signalError')))throw Error('Claim payout reports an execution error.');
  const payments=tx.results.filter(r=>r.sender===CONTRACT&&/^(ESDTTransfer|ESDTNFTTransfer|MultiESDTNFTTransfer)@/.test(base64Text(r.data)));
  if(payments.length!==1)throw Error('Waiting for the exact wallet token payout.');
  const p=payments[0],parts=base64Text(p.data).split('@'),tokenHex=[...TOKEN].map(c=>c.charCodeAt(0).toString(16).padStart(2,'0')).join('');
  if(p.receiver!==record.wallet||String(p.value)!=='0'||p.status!=='success'||p.originalTxHash!==hash||p.prevTxHash!==hash||!validHash(p.hash)||parts.length!==3||parts[0]!=='ESDTTransfer'||parts[1]!==tokenHex||! /^(?:[a-f0-9]{2})+$/.test(parts[2])||BigInt('0x'+parts[2])!==BigInt(record.amountAtomic))throw Error('Claim payout is pending or differs from the reviewed wallet and amount.');
  return true;
}
export async function readClaimConfirmation(hash,record,{request,readState}){
  const status=claimReceiptStatus(await request(GATEWAY+'/transaction/'+hash+'?withResults=true'),record,hash);
  if(status!=='executed')return status;
  const [payment,state]=await Promise.all([request(API+'/transactions/'+hash+'?withResults=true'),readState(record.cycle,record.wallet)]);
  verifyClaimPayment(payment,record,hash);
  if(!state.claimed||String(state.allocation)!==record.amountAtomic)throw Error('The receipt executed; waiting for the wallet claim state to reconcile.');
  return 'confirmed';
}
export function createClaimFlow({storage,getAddress,readState,walletFor,readReceipt,legacyPending=()=>null,recoverLegacy,clearLegacy=()=>{},now=Date.now}){
  let busy=false;const reviews=new WeakSet();
  const progress=()=>{
    const raw=storage.getItem(CLAIM_RECORD_KEY);
    if(raw)return validateClaimRecord(JSON.parse(raw));
    const old=legacyPending();return old?{legacy:true,txHash:validHash(old)?old:null,result:null}:null;
  };
  const save=record=>storage.setItem(CLAIM_RECORD_KEY,JSON.stringify(validateClaimRecord(record)));
  const current=address=>{if(!address||getAddress()!==address)throw Error('Connect the reviewed Devnet wallet and review again.');};
  const available=async(cycle,address,amount)=>{
    current(address);const state=await readState(cycle,address);current(address);
    if(state.status!=='claimable'||amount!==undefined&&String(state.allocation)!==amount)throw Error('The allocation or claim window changed. Refresh and review again.');return state;
  };
  return {
    progress,
    async prepare(cycle){
      if(busy)throw Error('Wait for the current claim operation.');
      if(progress()&&!progress().result)throw Error('Reconcile your previous claim before another attempt.');
      const address=getAddress(),state=await available(cycle,address),wallet=walletFor(address),call=claimCall(address,cycle),local=await wallet.review(call);current(address);
      const review=Object.freeze({address,cycle,amount:String(state.allocation),nonce:local.nonce,spec:local.spec,created:now(),wallet,local,call});reviews.add(review);return review;
    },
    async submit(review){
      if(busy)throw Error('A claim is already in progress.');busy=true;
      try{
        if(!reviews.has(review)||now()-review.created>180000)throw Error('Claim review expired. Review again.');
        if(progress()&&!progress().result)throw Error('Reconcile your previous claim before another attempt.');
        await available(review.cycle,review.address,review.amount);await review.wallet.recheck(review.local,review.call);current(review.address);
        const signed=await review.wallet.sign(review.local);await review.wallet.validateSigned(signed,review.local,review.call);
        await available(review.cycle,review.address,review.amount);await review.wallet.recheck(review.local,review.call);current(review.address);
        if(now()-review.created>180000)throw Error('Claim review expired while signing. Review again.');
        // Persist exact public context BEFORE sending; a timeout never triggers an automatic resend.
        const record={schemaVersion:1,chainID:'D',contract:CONTRACT,token:TOKEN,wallet:review.address,cycle:review.cycle,amountAtomic:review.amount,nonce:review.nonce,txHash:null,result:null};
        if(progress()&&!progress().result)throw Error('Another claim needs reconciliation before sending.');
        save(record);reviews.delete(review);
        const hash=await review.wallet.send(signed);if(!validHash(hash))throw Error('Submission outcome is uncertain. Recover the hash from wallet history.');
        save({...record,txHash:hash});return hash;
      }finally{busy=false;}
    },
    async reconcile(recoveredHash){
      if(busy)throw Error('Wait for the current claim operation.');busy=true;
      try{
        let record=progress();if(!record)throw Error('No saved claim is awaiting confirmation.');
        const hash=recoveredHash||record.txHash;if(!validHash(hash))throw Error('Recover the claim transaction hash from wallet history.');
        if(record.txHash&&record.txHash!==hash)throw Error('This claim already has a different transaction hash.');
        if(record.legacy){if(!recoverLegacy)throw Error('The older claim needs a wallet-history review.');record=validateClaimRecord(await recoverLegacy(hash,getAddress()));}
        const result=await readReceipt(hash,record);
        if(!['pending','confirmed','failed'].includes(result))throw Error('Unverified claim confirmation.');
        if(record.result&&result!==record.result)throw Error('Conflicting final claim receipt; inspect wallet history.');
        const next={...record,txHash:hash,result:result==='pending'?null:result};save(next);clearLegacy();return {...next,status:result};
      }finally{busy=false;}
    }
  };
}

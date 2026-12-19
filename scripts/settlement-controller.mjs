import {randomBytes} from 'node:crypto';
import {checkSettlement,settlementChoice,stableSettlement,settlementRequest,verifySettlementTransfers} from './check-cycle-settlement.mjs';
import {appendSettlement,readJournal,replaySettlement} from './settlement-receipt-journal.mjs';
import {normalizePublicationReceipt} from './submit-reserve-publication.mjs';
export function createSettlementController({manifest,journalPath,expectedCodeHash,publicationHistory,
  check=()=>checkSettlement(manifest,{expectedCodeHash}),read=settlementRequest}) {
  let review=null;const initial=JSON.stringify(manifest);
  const history=async()=>replaySettlement(manifest,await readJournal(journalPath));
  const checkFresh=async()=>{
    if(JSON.stringify(manifest)!==initial)throw Error('Settlement manifest changed; restart the server.');
    if((await publicationHistory()).active)throw Error('Reconcile the pending publication attempt first.');
    const report=await check();return {...report,...settlementChoice(manifest,report.state)};
  };
  const nonce=async()=>{
    const a=await read('https://devnet-api.multiversx.com/accounts/'+manifest.owner),b=await read('https://devnet-gateway.multiversx.com/address/'+manifest.owner+'/nonce');
    if(a.address!==manifest.owner||!Number.isSafeInteger(a.nonce)||a.nonce<0||b.code!=='successful'||b.data?.nonce!==a.nonce)throw Error('Owner nonce sources disagree.');return a.nonce;
  };
  const candidate=async()=>{const r=await checkFresh();if(!r.nextCall)throw Error('No settlement available: '+(r.reason||r.status));return r;};
  const retry=async()=>{
    const h=await history(),r=await candidate(),n=await nonce();
    if(!h.active||h.active.txHash||h.active.nonce!==n||h.active.amountAtomic!==r.amountAtomic||h.active.reserve!==r.state.reserve)throw Error('Exact same-nonce settlement recovery unavailable; recover the original receipt.');return {r,n};
  };
  return async(path,body)=>{
    if(path==='/status')return {history:await history()};
    if(path==='/review'||path==='/retry-review'){
      const h=await history();let r,n;
      if(path==='/retry-review'){({r,n}=await retry());}
      else {if(h.active||h.completed)throw Error('Reconcile the existing settlement attempt before another review.');r=await checkFresh();}
      if(!r.nextCall){review=null;return {status:r.status,reason:r.reason,amountAtomic:r.amountAtomic,distributionTime:r.state.now,deadline:r.state.deadline,team:manifest.team,token:manifest.token};}
      review={ticket:randomBytes(32).toString('hex'),call:r.nextCall,state:r.state,amountAtomic:r.amountAtomic,created:Date.now(),prepared:false,sendGranted:false,retry:path==='/retry-review',nonce:n};
      return {ticket:review.ticket,call:review.call,amountAtomic:r.amountAtomic,team:manifest.team,token:manifest.token,reserveAtomic:r.state.reserve,distributionTime:r.state.now,deadline:r.state.deadline,...(review.retry?{retry:true,expectedNonce:n}:{})};
    }
    if(path==='/attach'){
      const h=await history();if(h.active?.txHash===body.txHash)return h;
      return appendSettlement(journalPath,manifest,{kind:'attach',txHash:body.txHash});
    }
    if(path==='/reconcile'){
      const h=await history();
      if(!h.active)return {...h,notice:h.completed?'Settlement receipt, closed state and team transfer verified.':'No pending settlement attempt.'};
      if(!h.active.txHash)throw Error('No captured settlement hash. Inspect wallet history; do not blindly repeat.');
      const receipt=normalizePublicationReceipt(await read('https://devnet-gateway.multiversx.com/transaction/'+h.active.txHash+'?withResults=true'),h.active.txHash);
      await appendSettlement(journalPath,manifest,{kind:'receipt',receipt});
      if(receipt.status!=='success')return {status:receipt.status==='fail'?'failed-review':'pending'};
      const r=await checkFresh();
      const proof=verifySettlementTransfers(await read('https://devnet-api.multiversx.com/transactions/'+h.active.txHash+'?withResults=true'),h.active.txHash,manifest,h.active.amountAtomic);
      return appendSettlement(journalPath,manifest,{kind:'resolve',state:r.state,proof});
    }
    if(!review||body.ticket!==review.ticket||Date.now()-review.created>180000)throw Error('Settlement review is missing or expired.');
    if(path==='/prepare'){
      const h=await history();if(review.prepared||h.completed||(!review.retry&&h.active))throw Error('Settlement attempt already recorded.');
      const r=await candidate(),n=await nonce();
      if(!Number.isSafeInteger(body.nonce)||body.nonce!==n||stableSettlement(r.state)!==stableSettlement(review.state))throw Error('Settlement amount, state or nonce changed during review.');
      if(review.retry){await retry();await appendSettlement(journalPath,manifest,{kind:'retry-same-nonce',state:r.state,observedNonce:n});}
      else await appendSettlement(journalPath,manifest,{kind:'prepare',state:r.state,nonce:n,amountAtomic:r.amountAtomic});
      review.prepared=true;review.nonce=n;return {recorded:true};
    }
    if(path==='/before-send'){
      const h=await history();if(!review.prepared||review.sendGranted||!h.active||h.active.txHash||h.active.nonce!==review.nonce)throw Error('Settlement cannot be sent again.');
      const r=await candidate();
      if(await nonce()!==review.nonce||stableSettlement(r.state)!==stableSettlement(review.state))throw Error('Settlement changed while signing; do not send.');
      review.sendGranted=true;return {sendOnce:true};
    }
    throw Error('Unknown settlement operation.');
  };
}

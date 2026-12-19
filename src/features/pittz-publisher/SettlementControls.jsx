import {useRef,useState} from 'react';
import {createPublisherClient} from './bridge.js';
import {createPublicationWallet} from './wallet.js';
const units=value=>{const n=BigInt(value);return `${n/1000000n}.${String(n%1000000n).padStart(6,'0')}`;};
const clock=value=>new Date(Number(value)*1000).toLocaleString('en-US',{timeZone:'America/Chicago',timeZoneName:'short'});
export default function SettlementControls({config,account,busy,run,request,history,setMessage}){
  const [review,setReview]=useState(null),[recovery,setRecovery]=useState('');
  const client=useRef(null);
  if(!client.current){
    const prefix=`pittz-settlement:${config.contract}:${config.cycle}:`;
    const stopStore={getItem:k=>localStorage.getItem(prefix+k),setItem:(k,v)=>localStorage.setItem(prefix+k,v),removeItem:k=>localStorage.removeItem(prefix+k)};
    client.current=createPublisherClient({request:(path,body)=>request('/api/settlement'+path.slice(4),body),wallet:createPublicationWallet({owner:config.owner,contract:config.contract,operation:'settlement'}),stopStore});
  }
  const act=action=>run(async()=>{try{await action();}catch(e){setReview(null);throw e;}});
  return <section id="settlement-controls" className="claims-review"><h2>Settle unclaimed rewards</h2>
    <p>Devnet test tokens only. Settlement is a separate transaction after the contract’s distribution clock reaches the deadline. A paused distribution clock may delay it.</p>
    <p>Settlement journal: <strong>{history?.completed?'verified complete':history?.status||'idle'}</strong></p>
    <button disabled={busy||!!history?.active||history?.completed} onClick={()=>act(async()=>{setMessage('Checking the cycle deadline, claimed total and fixed team wallet…');const r=await client.current.review();setReview(r);setMessage(r.call?'Review the actual unclaimed amount below.':r.reason||r.status);})}>Review settlement</button>
    {review&&<div><p>Unclaimed amount: {review.amountAtomic===undefined?'unavailable':units(review.amountAtomic)+' PITTZTEST'}</p><p style={{overflowWrap:'anywhere'}}>Fixed team wallet: {review.team}</p>
      <p>Distribution clock: {clock(review.distributionTime)} · claim deadline: {clock(review.deadline)}.</p>
      {!review.call&&<p>{review.reason||review.status}. No transaction is available.</p>}
      {review.call&&<><p>{review.amountAtomic==='0'?'All rewards were claimed. This transaction closes the cycle without a token payout.':'This sends only the unclaimed remainder to the fixed team wallet.'}</p><p>Owner nonce: {review.nonce} · maximum fee: {Number(BigInt(review.spec.gasLimit)*BigInt(review.spec.gasPrice))/1e18} test EGLD.</p><details><summary>Exact settlement call</summary><pre>{review.call.data}</pre></details><button disabled={busy||account!==config.owner} onClick={()=>act(async()=>{setMessage('Approve this settlement transaction in xPortal.');const hash=await client.current.submit();setReview(null);setMessage('Settlement submitted: '+hash+'. Reconcile to verify the team transfer.');})}>Approve settlement in xPortal</button></>}
    </div>}
    <button disabled={busy} onClick={()=>act(async()=>{const r=await client.current.reconcile();setReview(null);setMessage(r.completed?'Settlement receipt, closed cycle and actual team transfer verified.':r.notice||'Settlement receipt check: '+r.status);})}>Reconcile settlement</button>
    {history?.active&&!history.active.txHash&&<div><p>If signing was canceled, dismiss old wallet prompts before reviewing an exact same-nonce retry. If it was sent, recover the hash from wallet history.</p><button disabled={busy||account!==config.owner} onClick={()=>act(async()=>{setReview(await client.current.reviewRetry());setMessage('Review the exact same-nonce settlement retry; nothing has been sent.');})}>Review settlement retry</button><label>Settlement transaction hash<input value={recovery} onChange={e=>setRecovery(e.target.value)} style={{width:'100%',boxSizing:'border-box'}}/></label><button disabled={busy||!/^[a-f0-9]{64}$/.test(recovery)} onClick={()=>act(async()=>{await request('/api/settlement/attach',{txHash:recovery});setMessage('Settlement hash recorded. Reconcile it next.');})}>Record settlement hash</button></div>}
    <p className="claims-muted">A successful transaction alone does not complete this review. The closed cycle, expired amount, reserve and finalized team token transfer must reconcile. No automatic signing or retry.</p>
  </section>;
}

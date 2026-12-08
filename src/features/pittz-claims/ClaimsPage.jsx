import {useEffect,useRef,useState} from 'react';
import {useGetAccount} from '@multiversx/sdk-dapp/out/react/account/useGetAccount';
import WalletConnectModal from '../../components/WalletConnectModal.jsx';
import {loginWithWallet,hasWalletBridge,disconnectWallet} from '../../utils/connectWallet.js';
import {addressHex} from '../bonez-swap/transactions.js';
import {CONTRACT,EXPLORER,formatTokens,readSelectedCycle,calendarSeconds,checkClaimDeployment} from './model.js';
import {claimReceipt,claimProgress,prepareClaim,submitClaim,recoverClaim} from './transactions.js';
import {validHash} from './claim-flow.js';
const messages={claimed:'Your allocation has already been claimed.',closed:'This claim window has closed.',paused:'Claims are temporarily paused.',preparing:'Allocations are being prepared.',upcoming:'Your allocation is reserved. Claims open at the time shown below.',connect:'Connect your Devnet wallet to see your allocation.',claimable:'Your allocation is ready to claim.','no-allocation':'This wallet has no allocation in this test cycle.'};
const when=(state,seconds)=>calendarSeconds(state,seconds)===null?'Updates after distribution resumes':new Date(Number(calendarSeconds(state,seconds))*1000).toLocaleString('en-US',{timeZone:'America/Chicago',dateStyle:'medium',timeStyle:'medium'})+' Central';
const progress=()=>{try{return claimProgress();}catch{return {invalid:true,result:null,txHash:null};}};
export default function ClaimsPage(){
  const account=useGetAccount(),anchor=useRef(null),lock=useRef(false);
  const [data,setData]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true);
  const [overlay,setOverlay]=useState(false),[review,setReview]=useState(null),[tick,setTick]=useState(0),[notice,setNotice]=useState('');
  const [pending,setPending]=useState(progress),[recovery,setRecovery]=useState('');
  const state=data?.wallet===(account.address||'')?data:null;
  const pendingBlocked=!!pending&&!pending.result;
  const accountMatches=review?.address===account.address&&review?.cycle===state?.cycle;
  useEffect(()=>{
    let active=true;
    Promise.resolve().then(async()=>{if(active)setLoading(true);await checkClaimDeployment();return readSelectedCycle(account.address?addressHex(account.address):null);}).then(next=>{
      if(active){setData(next?{...next,wallet:account.address||''}:{empty:true,wallet:account.address||''});setError('');}
    }).catch(e=>{if(active){setData(null);setError(e.message);}}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[account.address,tick]);
  useEffect(()=>{
    const timer=setInterval(()=>{if(!lock.current)setTick(n=>n+1);},15000);
    const sync=()=>{setPending(progress());setReview(null);};window.addEventListener('storage',sync);
    return()=>{clearInterval(timer);window.removeEventListener('storage',sync);};
  },[]);
  useEffect(()=>{
    if(!pending?.txHash||pending.result||pending.invalid)return;
    let active=true,timer;
    async function check(){
      try{
        if(lock.current){timer=setTimeout(check,6000);return;}
        const result=await claimReceipt();if(!active)return;setPending(result);
        if(result.status!=='pending'){setTick(n=>n+1);setNotice(result.status==='confirmed'?'Claim confirmed: the test-token payout and wallet claim state both match.':'This claim transaction failed. Refresh and review before trying again.');return;}
      }catch(e){if(active)setNotice(e.message+' Your claim has not been resubmitted.');}
      if(active)timer=setTimeout(check,6000);
    }
    check();return()=>{active=false;clearTimeout(timer);};
  },[pending?.txHash,pending?.result,pending?.invalid]);
  async function run(action){
    if(lock.current)return;lock.current=true;setBusy(true);setNotice('');
    try{await action();}catch(e){setReview(null);setNotice(e.message);}finally{setPending(progress());lock.current=false;setBusy(false);}
  }
  const connect=()=>run(async()=>{setReview(null);setOverlay(!hasWalletBridge());try{await loginWithWallet(anchor.current);}finally{anchor.current?.replaceChildren();setOverlay(false);}});
  const prepare=()=>run(async()=>{setReview(null);setNotice('Checking your allocation and the network fee…');if(!state?.cycle)throw Error('No published cycle available.');setReview(await prepareClaim(state.cycle));setNotice('Review the amount, then approve this one claim in xPortal.');});
  const sign=()=>run(async()=>{if(!accountMatches)throw Error('Wallet changed. Review again.');setNotice('Approve the claim in xPortal.');await submitClaim(review);setReview(null);setNotice('Claim submitted. Waiting for the receipt and test-token payout…');});
  return <main className="claims-shell">
    <header className="claims-heading"><a href="https://thepittzstop.com/">The PittzStop</a><span className="claims-network">Devnet · test tokens only</span></header>
    <section className="claims-card" aria-labelledby="claims-title">
      <p className="claims-eyebrow">PITTZ WEEKLY REWARDS</p><h1 id="claims-title">Your weekly claim</h1>
      <p className="claims-muted">{state?.cycle?'Rehearsal cycle '+state.cycle+'.':state?.empty?'No published cycle.':'Finding the published reward cycle.'} This preview uses PITTZTEST and mock allocations. It cannot claim real BONEZ.</p>
      <div className="claims-wallet">{account.address?<><span title={account.address}>{account.address.slice(0,10)}…{account.address.slice(-7)}</span><button disabled={busy} onClick={()=>run(async()=>{await disconnectWallet();setReview(null);setData(null);})}>Disconnect</button></>:<button disabled={busy} onClick={connect}>Connect xPortal</button>}</div>
      <div className="claims-amount"><span>{state?.claimed?'Claimed allocation':'Your allocation'}</span><strong>{state?.allocation==null?'—':formatTokens(state.allocation)} <small>PITTZTEST</small></strong></div>
      {error?<p role="alert">{error}</p>:<p>{state?.empty?'No sealed reward cycle has been published yet.':state?messages[state.status]:'Loading the reward cycle…'}</p>}
      {state?.cycle&&<><p className={'claims-status claims-status-'+state.status}>{state.status==='claimable'?'Ready to claim':state.status==='upcoming'?'Opening soon':state.status==='claimed'?'Already claimed':state.status==='paused'?'Paused':state.status==='closed'?'Window closed':state.status==='connect'?'Wallet not connected':state.status==='no-allocation'?'No allocation':'Preparing'}</p><dl className="claims-details"><div><dt>Claims open</dt><dd>{when(state,state.opens)}</dd></div><div><dt>Claim deadline</dt><dd>{when(state,state.deadline)}</dd></div><div><dt>Cycle budget</dt><dd>{formatTokens(state.budget)} PITTZTEST</dd></div></dl><p className="claims-muted">{state.paused?'The distribution clock is paused. Opening and closing dates will update when it resumes.':'Times are shown in Central time. Availability follows the contract’s distribution clock.'}</p></>}
      {review&&accountMatches?<div className="claims-review"><h2>Review your claim</h2><p><strong>{formatTokens(review.amount)} PITTZTEST</strong></p><p className="claims-address">To your wallet: {review.address}</p><p>Maximum fee: {Number(BigInt(review.spec.gasLimit)*BigInt(review.spec.gasPrice))/1e18} test EGLD.</p><button disabled={busy||pendingBlocked||loading||!!error} onClick={sign}>Approve in xPortal</button><button className="claims-secondary" disabled={busy} onClick={()=>setReview(null)}>Back</button></div>:<button className="claims-primary" disabled={busy||loading||!!error||pendingBlocked||state?.status!=='claimable'} onClick={prepare}>{busy?'Please wait…':state?.claimed?'Already claimed':'Review claim'}</button>}
      <button className="claims-secondary" disabled={busy} onClick={()=>{setReview(null);setData(null);setTick(n=>n+1);}}>Refresh status</button>
      {pending&&<section className={'claims-confirmation'+(pending.result==='confirmed'?' claims-confirmed':'')} aria-labelledby="claim-confirmation-title"><h2 id="claim-confirmation-title">{pending.invalid?'Saved claim needs review':pending.result==='confirmed'?'Claim confirmed':pending.result==='failed'?'Claim transaction failed':pending.txHash?'Confirming your claim':'Submission needs checking'}</h2>
        {pending.wallet&&<><p>Cycle {pending.cycle} · {formatTokens(pending.amountAtomic)} PITTZTEST</p><p className="claims-address">Claim wallet: {pending.wallet}</p>{pending.wallet!==account.address&&<p>This receipt belongs to the wallet shown above, rather than the currently connected wallet.</p>}</>}
        {pending.invalid?<p role="alert">The saved record could not be verified. Preserve it and inspect wallet history before another attempt.</p>:<>
          {pending.txHash&&<a href={EXPLORER+'/transactions/'+pending.txHash} target="_blank" rel="noreferrer">View claim receipt ↗</a>}
          {!pending.result&&<><p>{pending.txHash?'Waiting for the exact receipt, completed token payout and wallet claim state.':'If xPortal sent the claim but the response was lost, paste its transaction hash from wallet history. Do not submit another claim.'}</p>
          <button className="claims-secondary" disabled={busy||!pending.txHash} onClick={()=>run(async()=>{const r=await claimReceipt();setPending(r);setTick(n=>n+1);setNotice(r.status==='confirmed'?'Claim receipt and token payout confirmed.':'Receipt check: '+r.status);})}>Check confirmation</button>
          {(!pending.txHash||pending.legacy)&&<div className="claims-recovery"><label htmlFor="claim-recovery">Claim transaction hash</label><input id="claim-recovery" value={recovery} onChange={e=>setRecovery(e.target.value.trim())} autoComplete="off" spellCheck="false"/><button disabled={busy||!validHash(recovery)} onClick={()=>run(async()=>{const r=await recoverClaim(recovery);setPending(r);setTick(n=>n+1);setNotice('Recovered receipt checked: '+r.status);})}>Recover claim receipt</button></div>}</>}
        </>}
      </section>}
      <p role="status" aria-live="polite">{notice}</p>
      <details className="claims-help"><summary>How weekly claims work</summary><p>Your allocation comes from the published eligibility snapshot. Holding Pittz now does not create an allocation for this cycle. You pay only the network fee when claiming.</p><p>After the deadline, any unclaimed remainder goes to the fixed team wallet when the cycle is settled. This preview never settles rewards from a holder’s wallet.</p></details>
      <a className="claims-contract" href={EXPLORER+'/accounts/'+CONTRACT} target="_blank" rel="noreferrer">View Devnet contract ↗</a>
    </section><WalletConnectModal open={overlay} anchorRef={anchor} onClose={()=>setOverlay(false)}/>
  </main>;
}

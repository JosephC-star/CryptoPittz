import CycleDashboard from './CycleDashboard.jsx';
import {CONTRACT as HOLDER_CONTRACT} from '../pittz-claims/model.js';
import SettlementControls from './SettlementControls.jsx';
import {createRoot} from 'react-dom/client';
import {useEffect,useRef,useState} from 'react';
import {initApp} from '@multiversx/sdk-dapp/out/methods/initApp/initApp';
import {EnvironmentsEnum} from '@multiversx/sdk-dapp/out/types/enums.types';
import {useGetAccount} from '@multiversx/sdk-dapp/out/react/account/useGetAccount';
import WalletConnectModal from '../../components/WalletConnectModal.jsx';
import {loginWithWallet,hasWalletBridge,disconnectWallet} from '../../utils/connectWallet.js';
import {isolatedStorage} from '../pittz-claims/storage.js';
import {createPublicationWallet} from './wallet.js';
import {createPublisherClient} from './bridge.js';
import '../pittz-claims/claims.css';
const tokenKey='pittz-publisher:session';
const supplied=new URLSearchParams(location.hash.slice(1)).get('session');
if(supplied){sessionStorage.setItem(tokenKey,supplied);history.replaceState(null,'',location.pathname);}
async function request(path,body){
  const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+(sessionStorage.getItem(tokenKey)||'')},body:JSON.stringify(body),signal:AbortSignal.timeout(['/api/review','/api/retry-review','/api/prepare','/api/before-send','/api/reconcile'].includes(path)?600000:30000)});
  const data=await r.json();if(!r.ok)throw Error(data.error||'Local journal connection failed.');return data;
}
function testUnits(value){const n=BigInt(value);return String(n/1000000n)+'.'+String(n%1000000n).padStart(6,'0');}
function AllocationReview({data,busy,onAccept}){
  const [search,setSearch]=useState(''),[page,setPage]=useState(0),[checked,setChecked]=useState(false);
  const rows=data.wallets.filter(row=>row.wallet.toLowerCase().includes(search.trim().toLowerCase()));
  const pages=Math.max(1,Math.ceil(rows.length/25)),current=Math.min(page,pages-1);
  return <section className="claims-review"><h2>Review weekly allocations</h2><p>{data.notice}</p>
    <p>{data.totals.eligibleWalletCount} qualifying wallets · {testUnits(data.totals.budgetAtomic)} illustrative test units · {data.estimatedPublicationTransactions} publication transactions, each approved separately.</p>
    <p>Source scope: official MultiversX indexes with safeguards; OOX/XOXNO plus all contract-held NFTs excluded.</p>
    <label>Search wallet <input value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}} style={{width:'100%',boxSizing:'border-box'}}/></label>
    <div style={{overflowX:'auto'}}><table><thead><tr><th>Wallet</th><th>Qualifying Pittz</th><th>Illustrative units</th></tr></thead><tbody>{rows.slice(current*25,(current+1)*25).map(row=><tr key={row.wallet}><td style={{overflowWrap:'anywhere',maxWidth:350}}>{row.wallet}</td><td>{row.eligibleNFTs}</td><td>{testUnits(row.amountAtomic)}</td></tr>)}</tbody></table></div>
    <p><button disabled={busy||current===0} onClick={()=>setPage(current-1)}>Previous</button> Page {current+1} of {pages} <button disabled={busy||current+1>=pages} onClick={()=>setPage(current+1)}>Next</button></p>
    <details><summary>Source limits and exact review digest</summary><p style={{overflowWrap:'anywhere'}}>{data.reviewSha256}</p><ul>{(data.sourceLimitations||[]).map(text=><li key={text}>{text}</li>)}</ul><p>Production requirements remain separate; this acknowledgement only permits Devnet transaction review.</p></details>
    {!data.accepted&&<><label><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/> I reviewed these amounts and understand they are Devnet test tokens, not approved BONEZ payouts.</label><p><button disabled={busy||!checked} onClick={onAccept}>Acknowledge this Devnet review</button></p></>}
    {data.accepted&&<p>Exact allocation package acknowledged for this local session.</p>}
  </section>;
}

function PublicationProgress({busy}){
  const [progress,setProgress]=useState(null),[elapsed,setElapsed]=useState(0);
  useEffect(()=>{if(!busy){setProgress(null);return;}let current=true,timer;const start=Date.now();
    const poll=async()=>{try{const value=await request('/api/progress',{});if(current)setProgress(value);}catch{if(current)setProgress(null);}finally{if(current){setElapsed(Math.floor((Date.now()-start)/1000));timer=setTimeout(poll,1000);}}};
    poll();return()=>{current=false;clearTimeout(timer);};
  },[busy]);
  if(!busy)return null;
  return <div role="status" aria-live="polite"><p>Current operation: {elapsed}s elapsed. Keep this page open.</p>{progress?.running&&<p>{progress.stage==='wallets'?`Checking wallet allocations: pass ${progress.pass} of 2 · ${progress.completed} of ${progress.total}`:progress.stage==='contract'?'Reading current contract totals…':progress.stage==='identity'?'Verifying network and contract identity…':'Preparing the current operation…'}{Number.isInteger(progress.queries)?` · ${progress.queries} reads`:''}</p>}</div>;
}
function ReviewExpiry({expiresAt,onExpired}){
  const [now,setNow]=useState(Date.now());
  useEffect(()=>{setNow(Date.now());const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[expiresAt]);
  const seconds=Math.max(0,Math.ceil((expiresAt-now)/1000));
  useEffect(()=>{onExpired(seconds===0);},[seconds,onExpired]);
  return <p role="timer">{seconds?`Start approval within ${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}. Preparation runs first; the wallet review refreshes before xPortal opens.`:'This review expired. Select Review next step, or the same-nonce recovery control if an attempt is pending.'}</p>;
}

function Operator({config}){
  const account=useGetAccount(),anchor=useRef(null),lock=useRef(false);
  const [overlay,setOverlay]=useState(false),[busy,setBusy]=useState(false),[review,setReview]=useState(null),[message,setMessage]=useState('Connect the configured owner wallet on Devnet.'),[state,setState]=useState(config),[recovery,setRecovery]=useState(''),[allocationReview,setAllocationReview]=useState(null);
  const [expired,setExpired]=useState(false);
  const client=useRef(null);
  if(!client.current){
    const prefix='pittz-publisher:'+config.contract+':'+config.cycle+':';
    const stopStore={getItem:k=>localStorage.getItem(prefix+k),setItem:(k,v)=>localStorage.setItem(prefix+k,v),removeItem:k=>localStorage.removeItem(prefix+k)};
    client.current=createPublisherClient({request,onProgress:setMessage,wallet:createPublicationWallet({owner:config.owner,contract:config.contract}),stopStore});
  }
  async function run(action){
    if(lock.current)return;lock.current=true;setBusy(true);
    try{await action();}catch(e){setReview(null);setMessage(e.message+' If signing or sending began, reconcile before another attempt.');}
    finally{try{setState(await request('/api/status',{}));}catch{setMessage('Local journal unavailable. Preserve this tab and check wallet history before continuing.');}lock.current=false;setBusy(false);}
  }
  const reviewGate=!!state.operatorReview&&!state.operatorReview.accepted;
  return <main className="claims-shell"><section className="claims-card"><p className="claims-eyebrow">LOCAL DEVNET OPERATOR</p><h1>Manage a reward cycle</h1><CycleDashboard request={request} refreshKey={state} busy={busy}/><p><a href="/claims-devnet.html" target="_blank" rel="noreferrer">{config.contract===HOLDER_CONTRACT?'Open holder claim page ↗':'Open original Cycle 3 holder test ↗'}</a></p><p>Test tokens only. One reviewed transaction at a time.</p><p>Cycle {config.cycle} · {Number(config.budgetAtomic)/1e6} PITTZTEST</p><details><summary>Configured wallets</summary><p style={{overflowWrap:'anywhere'}}>Owner: {config.owner}</p><p style={{overflowWrap:'anywhere'}}>Contract: {config.contract}</p></details>
    {state.operatorReview&&<><p id="allocation-review">Allocation review: <strong>{state.operatorReview.accepted?'acknowledged':'required before transaction review'}</strong> · {state.operatorReview.publicationTransactions} transaction steps.</p><button disabled={busy} onClick={()=>run(async()=>{setAllocationReview(await request('/api/operator-review',{}));setMessage('Review the wallet amounts before acknowledging this Devnet package.');})}>View weekly allocation review</button></>}
    {allocationReview&&<AllocationReview data={allocationReview} busy={busy} onAccept={()=>run(async()=>{await request('/api/acknowledge-allocations',{reviewSha256:allocationReview.reviewSha256,acknowledgeTestOnly:true});setAllocationReview({...allocationReview,accepted:true});setMessage('Devnet package acknowledged. Connect the owner and review one transaction at a time.');})}/>}
    <p id="publication-controls">Journal: <strong>{state.history.status}</strong></p><p>{account.address===config.owner?'Configured owner connected.':account.address?'A different wallet is connected.':'Wallet disconnected.'}</p>
    <button disabled={busy} onClick={()=>run(async()=>{setReview(null);if(account.address)await disconnectWallet();setOverlay(!hasWalletBridge());try{await loginWithWallet(anchor.current);}finally{anchor.current?.replaceChildren();setOverlay(false);}})}>{account.address?'Reconnect xPortal':'Connect xPortal'}</button>
    <button disabled={busy||reviewGate||account.address!==config.owner||!!state.history.active} onClick={()=>run(async()=>{setMessage('Checking current Devnet state and wallet amounts…');setReview(await client.current.review());setMessage('Review the transaction below.');})}>Review next step</button>
    <PublicationProgress busy={busy}/>{review&&<div className="claims-review">{!busy&&<ReviewExpiry expiresAt={review.expiresAt} onExpired={setExpired}/>}<h2>{review.call.data.split('@')[0]}</h2><p>Owner nonce: {review.nonce}. Value: 0 test EGLD.</p><p>Maximum fee: {Number(BigInt(review.spec.gasLimit)*BigInt(review.spec.gasPrice))/1e18} test EGLD.</p><details><summary>Full transaction payload</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{review.call.data}</pre></details><button disabled={busy||expired||reviewGate||account.address!==config.owner} onClick={()=>run(async()=>{setMessage('Preparing this single transaction before xPortal approval…');const hash=await client.current.submit();setReview(null);setMessage('Submitted: '+hash+'. Reconcile the receipt before continuing.');})}>Approve this step in xPortal</button></div>}
    <button disabled={busy} onClick={()=>run(async()=>{const result=await client.current.reconcile();setMessage(result.notice||('Receipt check: '+result.status));})}>Reconcile submitted step</button>
    {state.history.active&&!state.history.active.txHash&&<div><p>If a transaction was submitted, recover its hash from wallet history. If the signing request was canceled, dismiss any old wallet prompts before reviewing an exact same-nonce retry.</p><button disabled={busy||reviewGate||account.address!==config.owner} onClick={()=>run(async()=>{setMessage('Checking the original nonce and wallet allocations for recovery…');setReview(await client.current.reviewRetry());setMessage('Canceled signing recovery: review the same call at the same nonce. This has not submitted anything.');})}>Review same-nonce retry</button><label>Submitted transaction hash<input value={recovery} onChange={e=>setRecovery(e.target.value)} style={{width:'100%',boxSizing:'border-box'}}/></label><button disabled={busy||!/^[a-f0-9]{64}$/.test(recovery)} onClick={()=>run(async()=>{await request('/api/attach',{txHash:recovery});setMessage('Hash recorded. Reconcile its receipt next.');})}>Record recovered hash</button></div>}
    <SettlementControls config={config} account={account.address} busy={busy} run={run} request={request} history={state.settlement?.history} setMessage={setMessage}/>
    <p role="status" aria-live="polite">{message}</p><p className="claims-muted">Keep the journal file backed up. An uncertain attempt stays blocked; this page never automatically repeats a transaction.</p></section><WalletConnectModal open={overlay} anchorRef={anchor} onClose={()=>setOverlay(false)}/></main>;
}
const root=createRoot(document.getElementById('root'));
async function start(){
  if(location.hostname!=='127.0.0.1')throw Error('Open this operator from its local journal server.');
  const config=await request('/api/status',{});
  await initApp({storage:{getStorageCallback:()=>isolatedStorage(sessionStorage,'pittz-publisher-sdk:')},dAppConfig:{environment:EnvironmentsEnum.devnet,providers:{walletConnect:{walletConnectV2Options:{metadata:{name:'Pittz local publisher · Devnet',description:'Owner-reviewed test-token publication',url:location.origin,icons:[],redirect:{universal:location.origin+'/'}}},walletConnectV2ProjectId:'05f778b27cb238c8d234a60f23935297'}}}});
  root.render(<Operator config={config}/>);
}
start().catch(e=>root.render(<main className="claims-shell"><h1>Local publisher unavailable</h1><p>{e.message}</p><p>Use the private session URL printed by the local journal server.</p></main>));

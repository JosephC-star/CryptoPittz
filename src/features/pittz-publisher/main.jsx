import {createRoot} from 'react-dom/client';
import {useRef,useState} from 'react';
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
  const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+(sessionStorage.getItem(tokenKey)||'')},body:JSON.stringify(body),signal:AbortSignal.timeout(120000)});
  const data=await r.json();if(!r.ok)throw Error(data.error||'Local journal connection failed.');return data;
}
function Operator({config}){
  const account=useGetAccount(),anchor=useRef(null),lock=useRef(false);
  const [overlay,setOverlay]=useState(false),[busy,setBusy]=useState(false),[review,setReview]=useState(null),[message,setMessage]=useState('Connect the configured owner wallet on Devnet.'),[state,setState]=useState(config),[recovery,setRecovery]=useState('');
  const client=useRef(null);
  if(!client.current){
    const prefix='pittz-publisher:'+config.contract+':'+config.cycle+':';
    const stopStore={getItem:k=>localStorage.getItem(prefix+k),setItem:(k,v)=>localStorage.setItem(prefix+k,v),removeItem:k=>localStorage.removeItem(prefix+k)};
    client.current=createPublisherClient({request,wallet:createPublicationWallet({owner:config.owner,contract:config.contract}),stopStore});
  }
  async function run(action){
    if(lock.current)return;lock.current=true;setBusy(true);
    try{await action();}catch(e){setReview(null);setMessage(e.message+' If signing or sending began, reconcile before another attempt.');}
    finally{try{setState(await request('/api/status',{}));}catch{setMessage('Local journal unavailable. Preserve this tab and check wallet history before continuing.');}lock.current=false;setBusy(false);}
  }
  return <main className="claims-shell"><section className="claims-card"><p className="claims-eyebrow">LOCAL DEVNET OPERATOR</p><h1>Publish a reward cycle</h1><p>Test tokens only. One reviewed transaction at a time.</p><p>Cycle {config.cycle} · {Number(config.budgetAtomic)/1e6} PITTZTEST</p><details><summary>Configured wallets</summary><p style={{overflowWrap:'anywhere'}}>Owner: {config.owner}</p><p style={{overflowWrap:'anywhere'}}>Contract: {config.contract}</p></details>
    <p>Journal: <strong>{state.history.status}</strong></p><p>{account.address===config.owner?'Configured owner connected.':account.address?'A different wallet is connected.':'Wallet disconnected.'}</p>
    <button disabled={busy} onClick={()=>run(async()=>{setReview(null);if(account.address)await disconnectWallet();setOverlay(!hasWalletBridge());try{await loginWithWallet(anchor.current);}finally{anchor.current?.replaceChildren();setOverlay(false);}})}>{account.address?'Reconnect xPortal':'Connect xPortal'}</button>
    <button disabled={busy||account.address!==config.owner||!!state.history.active} onClick={()=>run(async()=>{setReview(await client.current.review());setMessage('Review the transaction below.');})}>Review next step</button>
    {review&&<div className="claims-review"><h2>{review.call.data.split('@')[0]}</h2><p>Owner nonce: {review.nonce}. Value: 0 test EGLD.</p><p>Maximum fee: {Number(BigInt(review.spec.gasLimit)*BigInt(review.spec.gasPrice))/1e18} test EGLD.</p><details><summary>Full transaction payload</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{review.call.data}</pre></details><button disabled={busy||account.address!==config.owner} onClick={()=>run(async()=>{setMessage('Approve this single transaction in xPortal.');const hash=await client.current.submit();setReview(null);setMessage('Submitted: '+hash+'. Reconcile the receipt before continuing.');})}>Approve this step in xPortal</button></div>}
    <button disabled={busy} onClick={()=>run(async()=>{const result=await client.current.reconcile();setMessage(result.notice||('Receipt check: '+result.status));})}>Reconcile submitted step</button>
    {state.history.active&&!state.history.active.txHash&&<div><p>If a transaction was submitted, recover its hash from wallet history. If the signing request was canceled, dismiss any old wallet prompts before reviewing an exact same-nonce retry.</p><button disabled={busy||account.address!==config.owner} onClick={()=>run(async()=>{setReview(await client.current.reviewRetry());setMessage('Canceled signing recovery: review the same call at the same nonce. This has not submitted anything.');})}>Review same-nonce retry</button><label>Submitted transaction hash<input value={recovery} onChange={e=>setRecovery(e.target.value)} style={{width:'100%',boxSizing:'border-box'}}/></label><button disabled={busy||!/^[a-f0-9]{64}$/.test(recovery)} onClick={()=>run(async()=>{await request('/api/attach',{txHash:recovery});setMessage('Hash recorded. Reconcile its receipt next.');})}>Record recovered hash</button></div>}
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

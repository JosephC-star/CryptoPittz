import ReadinessControls from './ReadinessControls.jsx';
import CycleConfiguration from './CycleConfiguration.jsx';
import CycleDashboard from './CycleDashboard.jsx';
import SetupControls from './SetupControls.jsx';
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
import {validateHistoricalProof,HISTORICAL} from './historical-deployment.js';
import {DEPLOYMENT,validateDeploymentCall} from './deployment-policy.js';
import '../pittz-claims/claims.css';
const key='pittz-deployment:session',supplied=new URLSearchParams(location.hash.slice(1)).get('session');
if(supplied){sessionStorage.setItem(key,supplied);history.replaceState(null,'',location.pathname);}
async function request(path,body={}){
 const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+(sessionStorage.getItem(key)||'')},body:JSON.stringify(body),signal:AbortSignal.timeout(120000)});
 const result=await r.json();if(!r.ok)throw Error(result.error||'Local deployment server unavailable.');return result;
}
function Deployment({config}){
 const account=useGetAccount(),anchor=useRef(null),lock=useRef(false),client=useRef(null);
 const [state,setState]=useState(config),[fallbackChecked,setFallbackChecked]=useState(false),[checked,setChecked]=useState(false),[busy,setBusy]=useState(false),[overlay,setOverlay]=useState(false),[review,setReview]=useState(null),[hash,setHash]=useState(''),[message,setMessage]=useState('Review the settings, then connect the configured owner.');
 if(!client.current){
  let adapter;const wallet={async review(call,remote){await validateDeploymentCall(call);if(remote.fallback)validateHistoricalProof(remote.fallback);adapter=createPublicationWallet({owner:DEPLOYMENT.owner,contract:DEPLOYMENT.receiver,operation:'deployment',deploymentData:call.data,...(remote.fallback?{deploymentFallback:remote.fallback}:{})});return adapter.review(call);},recheck:(...a)=>adapter.recheck(...a),sign:(...a)=>adapter.sign(...a),validateSigned:(...a)=>adapter.validateSigned(...a),send:(...a)=>adapter.send(...a)};
  const prefix='pittz-deployment:'+config.binding+':';
  const stopStore={getItem:k=>localStorage.getItem(prefix+k),setItem:(k,v)=>localStorage.setItem(prefix+k,v),removeItem:k=>localStorage.removeItem(prefix+k)};
  client.current=createPublisherClient({request,wallet,stopStore});
 }
 async function run(action){if(lock.current)return;lock.current=true;setBusy(true);try{await action();}catch(e){setReview(null);setMessage(e.message+' If signing began, reconcile before trying again.');}finally{try{setState(await request('/api/status'));}catch{setMessage('Server unavailable. Preserve the journal and inspect wallet history.');}lock.current=false;setBusy(false);}}
 const canReview=state.acknowledged&&account.address===DEPLOYMENT.owner&&!state.history.completed;
 return <main className="claims-shell"><section className="claims-card"><p className="claims-eyebrow">DEVNET · TEST TOKENS ONLY</p><h1>Deploy the rehearsal contract</h1><CycleDashboard request={request} refreshKey={state} busy={busy}/><p>This creates a new contract. Schedule setup, funding and allocations are separate steps.</p>
 <div style={{overflowWrap:'anywhere'}}><p>Owner: {DEPLOYMENT.owner}</p><p>Fixed team wallet: {DEPLOYMENT.team}</p><p>Reward token: {DEPLOYMENT.token}</p><p>Tested WASM SHA-256: {DEPLOYMENT.wasmSha256}</p></div>
 <h2 id="deployment-controls">Contract settings</h2><ul><li>Readable: on</li><li>Upgradeable: off</li><li>Payable: off</li><li>Payable by smart contracts: off</li></ul><p>Exact metadata: <strong>0400</strong>. Native transfer: <strong>0 test EGLD</strong>.</p>
 {!state.history.completed&&<ReadinessControls busy={busy} run={run} request={request} setMessage={setMessage}/>}
 {!state.acknowledged&&<><label><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/> I reviewed these Devnet deployment settings.</label><p><button disabled={busy||!checked} onClick={()=>run(async()=>{await request('/api/acknowledge',{reviewSha256:config.binding,acknowledgeTestOnly:true});setMessage('Settings acknowledged for this session.');})}>Acknowledge settings</button></p></>}
 <p>{account.address===DEPLOYMENT.owner?'Configured owner connected.':account.address?'Different wallet connected.':'Wallet disconnected.'}</p><p>Journal: {state.history.status}</p>
 <button disabled={busy} onClick={()=>run(async()=>{setReview(null);if(account.address)await disconnectWallet();setOverlay(!hasWalletBridge());try{await loginWithWallet(anchor.current);}finally{anchor.current?.replaceChildren();setOverlay(false);}})}>Connect xPortal</button>
 <button disabled={busy||!canReview||!!state.history.active} onClick={()=>run(async()=>{setReview(await client.current.review());setMessage('Simulation passed. Review the predicted address before approving.');})}>Review deployment</button>
 {!state.history.completed&&<details style={{margin:'18px 0'}}><summary>Controlled Devnet fallback using historical gas</summary><p>This explicitly skips a fresh gas estimate for the exact previously successful deployment. It may still fail, including during submission, and can consume test EGLD. Maximum fee: 0.06 test EGLD. Production is excluded.</p><p>Historical gas used: {HISTORICAL.gasUsed.toLocaleString('en-US')}; fixed cap: {HISTORICAL.maxGasLimit.toLocaleString('en-US')}. Both the server and browser verify the original receipt and immutable bytecode before review.</p><label><input type="checkbox" checked={fallbackChecked} disabled={busy} onChange={e=>{setFallbackChecked(e.target.checked);setReview(null);}}/> I accept this specific Devnet fallback without a fresh gas estimate.</label><p><button disabled={busy||!canReview||!fallbackChecked||!!state.history.active||state.history.fallbackAttempted} onClick={()=>run(async()=>{setReview(await client.current.review({estimateMode:'historical-devnet',acknowledgeHistorical:true}));setMessage('Historical deployment evidence verified. Fresh gas estimation was skipped for this test review; inspect the details before xPortal approval.');})}>Review one Devnet fallback attempt</button></p>{state.history.fallbackAttempted&&<p>The fallback attempt is recorded. Recover or reconcile that attempt before continuing.</p>}</details>}
 {review&&<section className="claims-review"><h2>{review.fallback?'Approve the historical-gas Devnet fallback':'Approve one deployment'}</h2>{review.fallback&&<p><strong>No fresh gas estimate.</strong> The pinned historical deployment is the gas evidence. <a target="_blank" rel="noreferrer" href={'https://devnet-explorer.multiversx.com/transactions/'+HISTORICAL.txHash}>View the verified baseline receipt ↗</a></p>}<p>Owner nonce: {review.nonce}</p><p style={{overflowWrap:'anywhere'}}>Predicted contract: {review.predictedAddress}</p><p>Maximum network fee: {Number(BigInt(review.spec.gasLimit)*BigInt(review.spec.gasPrice))/1e18} test EGLD.</p><p>Metadata 0400 · VM 0500 · {DEPLOYMENT.token}</p><button disabled={busy||!canReview} onClick={()=>run(async()=>{setReview(null);const tx=await client.current.submit();setMessage('Submitted: '+tx+'. Reconcile to verify the deployed contract.');})}>{review.fallback?'Approve fallback deployment in xPortal':'Approve deployment in xPortal'}</button></section>}
 <p><button disabled={busy} onClick={()=>run(async()=>{const r=await client.current.reconcile();setMessage(r.notice||('Deployment check: '+r.status));})}>Reconcile deployment</button></p>
 {state.history.active&&!state.history.active.txHash&&<section className="claims-review"><p>If submitted, recover its transaction hash from wallet history. If signing was canceled, dismiss old wallet prompts before reviewing a retry at the same nonce.</p><label>Recovered transaction hash<input value={hash} onChange={e=>setHash(e.target.value)} style={{width:'100%'}}/></label><button disabled={busy||!/^[a-f0-9]{64}$/.test(hash)} onClick={()=>run(async()=>{await request('/api/attach',{txHash:hash});setMessage('Hash recorded. Reconcile next.');})}>Record recovered hash</button><button disabled={busy||!canReview||state.history.active.sendAuthorized||state.history.active.gasMode==='historical-devnet'&&!fallbackChecked} onClick={()=>run(async()=>setReview(await client.current.reviewRetry(state.history.active.gasMode==='historical-devnet'?{estimateMode:'historical-devnet',acknowledgeHistorical:true}:{})))}>Review same-nonce signing recovery</button>{state.history.active.sendAuthorized&&<p>The fallback broadcast was authorized. Inspect wallet history and reconcile; another fallback send is blocked.</p>}</section>}
 {state.history.completed&&<section className="claims-review"><h2>Deployment verified</h2><p>Receipt, tested bytecode, constructor values and exact metadata match.</p><a style={{overflowWrap:'anywhere'}} target="_blank" rel="noreferrer" href={'https://devnet-explorer.multiversx.com/accounts/'+state.history.deployedAddress}>{state.history.deployedAddress}</a><p>Keep this address and the deployment journal for schedule setup.</p></section>}
 <SetupControls deployed={state.history.completed} account={account.address} busy={busy} run={run} request={request} setMessage={setMessage}/><CycleConfiguration deployed={state.history.completed} refreshKey={state} busy={busy} run={run} request={request} setMessage={setMessage}/><p role="status" aria-live="polite">{message}</p><p className="claims-muted">Keep the journal backed up. Signing and sending require your explicit approval. An uncertain attempt blocks a fresh deployment.</p></section><WalletConnectModal open={overlay} anchorRef={anchor} onClose={()=>setOverlay(false)}/></main>;
}
const root=createRoot(document.getElementById('root'));
async function start(){
 if(location.hostname!=='127.0.0.1')throw Error('Use the private localhost session URL.');
 const config=await request('/api/status');
 if(config.owner!==DEPLOYMENT.owner||config.team!==DEPLOYMENT.team||config.token!==DEPLOYMENT.token||config.metadata!=='0400'||config.wasmSha256!==DEPLOYMENT.wasmSha256)throw Error('Deployment settings differ from browser pins.');
 await initApp({storage:{getStorageCallback:()=>isolatedStorage(sessionStorage,'pittz-deployment-sdk:')},dAppConfig:{environment:EnvironmentsEnum.devnet,providers:{walletConnect:{walletConnectV2Options:{metadata:{name:'Pittz deployment · Devnet',description:'Reviewed test-contract deployment',url:location.origin,icons:[],redirect:{universal:location.origin+'/'}}},walletConnectV2ProjectId:'05f778b27cb238c8d234a60f23935297'}}}});
 root.render(<Deployment config={config}/>);
}
start().catch(e=>root.render(<main className="claims-shell"><h1>Deployment unavailable</h1><p>{e.message}</p></main>));

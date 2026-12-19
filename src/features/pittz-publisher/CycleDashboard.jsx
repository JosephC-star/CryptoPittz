import {useEffect,useState} from 'react';
import './dashboard.css';
const units=n=>{const v=BigInt(n);return `${v/1000000n}.${String(v%1000000n).padStart(6,'0')}`;};
const clock=n=>new Date(Number(n)*1000).toLocaleString('en-US',{timeZone:'America/Chicago',timeZoneName:'short'});
const labels={'cycle-configured':'Cycle package ready for publishing','deployment-needed':'Deployment needed','deployment-pending':'Deployment needs reconciliation','setup-needed':'Schedule and funding needed','setup-pending':'Setup needs reconciliation','cycle-configuration-needed':'Ready for cycle configuration',unavailable:'Live totals unavailable',publishing:'Publishing in progress','opening-soon':'Claims opening soon','claims-open':'Claims open','settlement-due':'Settlement due',settled:'Settlement verified','closed-unverified':'Closed on-chain · receipt review needed',paused:'Distribution paused',canceled:'Cycle canceled','publication-window-missed':'Publication window missed'};
export default function CycleDashboard({request,refreshKey,busy}){
 const [data,setData]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[refresh,setRefresh]=useState(0);
 useEffect(()=>{let current=true;setData(null);setError('');setLoading(true);
  request('/api/dashboard',{}).then(d=>{if(current)setData(d);}).catch(e=>{if(current)setError(e.message);}).finally(()=>{if(current)setLoading(false);});
  return()=>{current=false;};
 },[request,refreshKey,refresh]);
 const p=data?.publication,t=data?.totals;
 return <section className="cycle-dashboard" aria-labelledby="cycle-dashboard-title"><div className="cycle-dashboard-header"><h2 id="cycle-dashboard-title">{data?.cycle?'Cycle '+data.cycle+' dashboard':'Cycle dashboard'}</h2><button className="claims-secondary" disabled={busy||loading} onClick={()=>setRefresh(v=>v+1)}>Refresh dashboard</button></div>
 <p role="status" aria-live="polite">{loading?'Reading dashboard…':error?'Dashboard unavailable. Refresh before continuing.':labels[data?.status]||'Status unavailable'}</p>
 {error&&<p role="alert">{error}</p>}
 {data&&<><div className="cycle-dashboard-next"><strong>Next action</strong><p>{data.nextAction.label}</p>{data.nextAction.href&&<a href={data.nextAction.href}>Go to the relevant controls ↓</a>}</div>
 <div className="cycle-dashboard-progress"><h3>Publishing progress</h3>{p.verifiedSteps===null?<p>No configured cycle yet · {p.totalSteps} planned publishing approvals for {p.plannedWallets} wallets in {p.totalBatches} allocation batches.</p>:<><p>{p.verifiedSteps} of {p.totalSteps} publishing steps verified.</p><progress aria-label="Verified publishing steps" value={p.verifiedSteps} max={p.totalSteps}/><p>{p.verifiedBatches} of {p.totalBatches} allocation batches verified · {p.plannedWallets} planned wallets.</p></>}{p.pending&&<p>A publishing attempt needs reconciliation.</p>}{data.setup&&<p>Deployment: {data.setup.deploymentVerified?'verified':'awaiting verification'} · setup: {data.setup.verifiedSteps} of {data.setup.totalSteps} steps verified.</p>}</div>
 <dl className="cycle-dashboard-totals">{[['Allocated',t?.allocatedAtomic],['Claimed (contract total)',t?.claimedAtomic],['Unclaimed allocations',t?.unclaimedAtomic],[data.settlementVerified?'Team transfer verified':'Expired to team (contract total)',t?.teamAtomic]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value===undefined?'Unavailable':units(value)+' '+data.token}</dd></div>)}</dl>
 {t&&<p>Cycle budget: {units(t.budgetAtomic)} {data.token}{t.unallocatedAtomic!=='0'?' · Still to allocate: '+units(t.unallocatedAtomic):''}.</p>}
 {data.window&&<dl className="claims-details"><div><dt>Distribution clock</dt><dd>{clock(data.window.distributionNow)}{data.window.paused?' (paused)':''}</dd></div><div><dt>Claims open</dt><dd>{clock(data.window.opens)}</dd></div><div><dt>Claim deadline</dt><dd>{clock(data.window.deadline)}</dd></div></dl>}
 {data.error&&<p role="alert">{data.error}</p>}{data.checkedAt&&<p className="claims-muted">Checked: {new Date(data.checkedAt).toLocaleString('en-US',{timeZone:'America/Chicago',timeZoneName:'short'})}. Refresh for current totals.</p>}
 <p className="claims-muted">{data.notice||'Live reward totals are unavailable. Verified journal progress is shown separately.'}</p><p className="claims-muted">Read-only overview. These links never sign or submit a transaction. Claim timing follows the contract’s distribution clock.</p></>}
 </section>;
}

// Aggregate, read-only dashboard. Full per-wallet publication checks remain on
// the explicit transaction review path, rather than every dashboard refresh.
import {buildReservePublicationPlan} from './build-reserve-publication-plan.mjs';
import {decodeView} from './check-reserve-publication.mjs';
import {decodeAddress} from './prepare-devnet-claim.mjs';
import {settlementRequest} from './check-cycle-settlement.mjs';
const uint=v=>{if(typeof v!=='string'||!/^(0|[1-9][0-9]*)$/.test(v))throw Error('Invalid cycle dashboard integer.');return BigInt(v);};
const stable=s=>JSON.stringify({...s,now:undefined});
export async function readCycleSummary(manifest,{expectedCodeHash,read=settlementRequest}={}){
 const plan=buildReservePublicationPlan(manifest,{distributionNow:0});
 if(typeof expectedCodeHash!=='string'||! /^[A-Za-z0-9+/]{43}=$/.test(expectedCodeHash))throw Error('Verified dashboard deployment hash required.');
 const api='https://devnet-api.multiversx.com',gateway='https://devnet-gateway.multiversx.com',c=BigInt(manifest.cycle).toString(16).padStart(Math.ceil(BigInt(manifest.cycle).toString(16).length/2)*2,'0');
 const vm=async(funcName,args=[],type='integer')=>{const r=await read(gateway+'/vm-values/query',{scAddress:manifest.contract,funcName,args});if(r.code!=='successful'||r.data?.data?.returnCode!=='ok')throw Error('Dashboard view unavailable: '+funcName);return decodeView(r.data.data.returnData,type);};
 const identity=async()=>{
  const n=await read(gateway+'/network/config'),a=await read(api+'/accounts/'+manifest.contract),t=await read(api+'/tokens/'+manifest.token);
  if(n.data?.config?.erd_chain_id!=='D'||a.address!==manifest.contract||a.ownerAddress!==manifest.owner||a.codeHash!==expectedCodeHash||a.isUpgradeable!==false||a.isReadable!==true||a.isPayable!==false||a.isPayableBySmartContract!==false||t.identifier!==manifest.token||t.decimals!==6)throw Error('Dashboard deployment identity or metadata mismatch.');
  if(await vm('getRewardToken',[],'text')!==manifest.token||await vm('getTeamWallet',[],'hex32')!==decodeAddress(manifest.team).toString('hex'))throw Error('Dashboard constructor mismatch.');
 };
 const snapshot=async()=>{
  const s={};for(const [k,fn,args,type] of [['now','getDistributionTime',[]],['paused','isPaused',[],'bool'],['budget','getBudget',[c]],['allocated','getAllocated',[c]],['claimed','getClaimedTotal',[c]],['expired','getExpired',[c]],['sealed','isSealed',[c],'bool'],['closed','isClosed',[c],'bool'],['canceled','isCanceled',[c],'bool']])s[k]=await vm(fn,args,type);
  if(s.budget!=='0'){s.opens=await vm('getOpens',[c]);s.deadline=await vm('getDeadline',[c]);s.manifest=await vm('getManifest',[c],'hex32');}return s;
 };
 await identity();const first=await snapshot(),last=await snapshot();await identity();
 if(stable(first)!==stable(last)||uint(last.now)<uint(first.now))throw Error('Cycle totals changed during reads. Refresh the dashboard again.');
 validateSummary(manifest,last,plan);return {checkedAt:new Date().toISOString(),state:last};
}
function validateSummary(manifest,s,plan=buildReservePublicationPlan(manifest,{distributionNow:0})){
 for(const k of ['now','budget','allocated','claimed','expired'])uint(s[k]);
 for(const k of ['paused','sealed','closed','canceled'])if(typeof s[k]!=='boolean')throw Error('Missing cycle dashboard flag.');
 const b=uint(s.budget),a=uint(s.allocated),c=uint(s.claimed),e=uint(s.expired);
 if(a>b||c+e>a||!s.closed&&e!==0n||s.sealed&&a!==b)throw Error('Cycle dashboard accounting is inconsistent.');
 if(b===0n){if(a!==0n||c!==0n||e!==0n||s.sealed||s.closed||s.canceled)throw Error('Unknown cycle has unexpected state.');}
 else if(s.budget!==manifest.budgetAtomic||s.opens!==String(manifest.opens)||s.deadline!==String(manifest.deadline)||s.manifest!==plan.manifestSha256)throw Error('Cycle dashboard differs from the reviewed manifest.');
 if(!s.sealed&&(c!==0n||e!==0n)||s.closed&&c+e!==b)throw Error('Cycle claim or closure accounting is inconsistent.');
 return s;
}
const action=(kind,label,href=null)=>({kind,label,href});
export function buildCycleDashboard(manifest,{report,error,publicationHistory,settlementHistory,allocationAccepted=true}){
 const plan=buildReservePublicationPlan(manifest,{distributionNow:0}),total=plan.steps.length,verified=publicationHistory.completed+1;
 if(!Number.isInteger(verified)||verified<0||verified>total)throw Error('Invalid publishing journal progress.');
 const base={mode:'cycle',cycle:manifest.cycle,contract:manifest.contract,token:manifest.token,publication:{verifiedSteps:verified,totalSteps:total,verifiedBatches:Math.min(Math.max(verified-1,0),total-2),totalBatches:total-2,plannedWallets:manifest.allocations.length,pending:!!publicationHistory.active},settlementVerified:!!settlementHistory.completed,totals:null,checkedAt:null,window:null};
 let next=publicationHistory.active?action('reconcile-publication','Reconcile the pending publishing step.','#publication-controls'):settlementHistory.active?action('reconcile-settlement','Reconcile the pending settlement.','#settlement-controls'):null;
 if(error||!report)return {...base,status:'unavailable',error:error||'Live cycle totals are unavailable.',nextAction:next||action('refresh','Refresh live cycle data before continuing.')};
 const s=validateSummary(manifest,report.state,plan);
 if(verified===total&&!s.sealed||settlementHistory.completed&&!s.closed)throw Error('Verified journal progress contradicts the live cycle state. Refresh and inspect the receipts.');
 const b=uint(s.budget),a=uint(s.allocated),c=uint(s.claimed),e=uint(s.expired),now=uint(s.now);
 let status;
 if(s.canceled){status='canceled';next??=action('inspect','Inspect the canceled cycle before continuing.');}
 else if(s.closed){status=settlementHistory.completed?'settled':'closed-unverified';next??=settlementHistory.completed?action('next-cycle','Choose and review the next cycle package.'):action('inspect-settlement','Inspect the closed cycle and its settlement evidence.','#settlement-controls');}
 else if(s.paused){status='paused';next??=action('paused','Distribution is paused. Review the pause before continuing.');}
 else if(b===0n||!s.sealed){
  status='publishing';
  if(now>=BigInt(manifest.opens)){status='publication-window-missed';next??=action('inspect','Publication window has passed. Inspect the cycle.');}
  else next??=!allocationAccepted?action('review-allocations','Review and acknowledge the wallet allocation package.','#allocation-review'):action('publish',b===0n?'Review cycle creation.':a<b?'Review the next allocation batch.':'Review sealing the fully allocated cycle.','#publication-controls');
 }else if(now<BigInt(manifest.opens)){status='opening-soon';next??=action('wait-open','Wait for the contract distribution clock to reach the opening.');}
 else if(now<BigInt(manifest.deadline)){status='claims-open';next??=action('claims','Claims are open. Monitor payouts until the deadline.');}
 else{status='settlement-due';next??=action('settle','Review settlement of the unclaimed remainder.','#settlement-controls');}
 return {...base,status,nextAction:next,checkedAt:report.checkedAt,window:{opens:String(manifest.opens),deadline:String(manifest.deadline),distributionNow:s.now,paused:s.paused},totals:{budgetAtomic:s.budget,allocatedAtomic:s.allocated,claimedAtomic:s.claimed,unclaimedAtomic:String(a-c-e),teamAtomic:s.expired,unallocatedAtomic:String(b-a)},notice:'Aggregate contract totals plus verified local journal progress. Full wallet checks and fresh transaction reviews are still required.'};
}
export function buildBootstrapDashboard(plan,deployment,setup,configuration){
 const d=deployment.history,h=setup.history;
 let status='deployment-needed',next=action('deploy','Review the new Devnet deployment.','#deployment-controls');
 if(d.active){status='deployment-pending';next=action('reconcile-deployment','Reconcile the pending deployment.','#deployment-controls');}
 else if(d.completed){
  if(h?.active){status='setup-pending';next=action('reconcile-setup','Reconcile the pending schedule or funding step.','#setup-controls');}
  else if(h?.completed===2){status='cycle-configuration-needed';next=action('configure-cycle','Choose test cycle dates and bind the reviewed allocation package.','#cycle-configuration');}
  else{status='setup-needed';next=action('setup',h?.completed===1?'Review the test-token reserve funding.':'Review the two-cycle schedule.','#setup-controls');}
 }
 if(configuration?.configured){status='cycle-configured';next=action('open-publisher','Open the saved cycle in its publishing operator.','#cycle-configuration');}
 return {mode:'bootstrap',status,nextAction:next,cycle:null,contract:d.deployedAddress,token:plan.deployment.token,totals:null,checkedAt:null,window:null,publication:{verifiedSteps:null,totalSteps:plan.source.publicationTransactions,verifiedBatches:null,totalBatches:plan.source.publicationTransactions-2,plannedWallets:plan.source.positiveWalletCount,pending:false},setup:{deploymentVerified:d.completed,verifiedSteps:h?.completed||0,totalSteps:2},notice:'No cycle is configured on this new deployment yet. Planned amounts are not live claims or payouts.'};
}

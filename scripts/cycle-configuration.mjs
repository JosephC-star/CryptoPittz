// Local first-cycle handoff for the retained Devnet rehearsal. Never signs or sends.
import {randomBytes} from 'node:crypto';
import {readFile,open,link,unlink} from 'node:fs/promises';
import {dirname} from 'node:path';
import {buildLargeRehearsal,digest,REHEARSAL} from './build-large-rehearsal.mjs';
import {bindLargeRehearsal} from './bind-large-rehearsal.mjs';
import {buildWeeklyOperatorReview} from './build-weekly-operator-review.mjs';
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join()===keys.sort().join();
export function createCycleConfiguration({plan,pkg,wasm,path,getReady,check,startPublisher,clock=Date.now}){
 if(JSON.stringify(buildLargeRehearsal(pkg,wasm))!==JSON.stringify(plan))throw Error('Retained cycle source and setup package mismatch.');
 const pinned=digest({plan,pkg}),source=pkg.review,positive=source.wallets.filter(w=>BigInt(w.amountAtomic)>0n);let review=null,opened=null;
 const unchanged=()=>{if(digest({plan,pkg})!==pinned)throw Error('Cycle source changed; restart with the reviewed package.');};
 const load=async()=>{
  let text;try{text=await readFile(path,'utf8');}catch(e){if(e.code==='ENOENT')return null;throw e;}
  const r=JSON.parse(text),{checksum,...body}=r;
  if(!exact(r,['schemaVersion','mode','setupSha256','contract','config','reviewSha256','checksum'])||r.schemaVersion!==1||r.mode!=='devnet-first-cycle-configuration'||r.setupSha256!==plan.setupSha256||checksum!==digest(body)||!exact(r.config,['schemaVersion','mode','chainID','contract','token','tokenDecimals','owner','team','cycle','scheduleWeek','opens','deadline','distributionNow','expectedCodeHash']))throw Error('Saved cycle configuration is corrupt or belongs to another setup.');
  const c=r.config;
  if(c.contract!==r.contract||c.chainID!=='D'||c.token!==REHEARSAL.token||c.owner!==REHEARSAL.owner||c.team!==REHEARSAL.team||c.expectedCodeHash!==REHEARSAL.codeHash||c.cycle!=='1'||c.scheduleWeek!=='1'||c.tokenDecimals!==6||c.opens-c.distributionNow<plan.timing.minimumPublicationLeadSeconds)throw Error('Saved Devnet cycle settings changed.');
  const configured=buildWeeklyOperatorReview({...pkg.inputs,config:c});if(configured.reviewSha256!==r.reviewSha256)throw Error('Saved cycle allocations or review digest changed.');return configured;
 };
 const summary=configured=>({cycle:configured.manifest.cycle,scheduleWeek:configured.manifest.scheduleWeek,contract:configured.manifest.contract,opens:configured.manifest.opens,deadline:configured.manifest.deadline,budgetAtomic:configured.manifest.budgetAtomic,reviewSha256:configured.reviewSha256,manifestSha256:configured.planSummary.manifestSha256,wallets:positive.length,publicationTransactions:source.estimatedPublicationTransactions,token:REHEARSAL.token});
 const save=async configured=>{
  const body={schemaVersion:1,mode:'devnet-first-cycle-configuration',setupSha256:plan.setupSha256,contract:configured.manifest.contract,config:configured.inputs.config,reviewSha256:configured.reviewSha256},record={...body,checksum:digest(body)},tmp=path+'.'+randomBytes(12).toString('hex')+'.tmp';
  const file=await open(tmp,'wx',0o600);
  try{await file.writeFile(JSON.stringify(record)+'\n');await file.sync();}finally{await file.close();}
  try{await link(tmp,path);const dir=await open(dirname(path),'r');try{await dir.sync();}finally{await dir.close();}}finally{await unlink(tmp);}
 };
 return async(route,body={})=>{
  unchanged();const saved=await load(),contract=await getReady();
  if(saved&&saved.manifest.contract!==contract)throw Error('Saved cycle is not bound to this verified deployment.');
  if(route==='/status')return {available:!!contract,status:saved?'configured':contract?'needs-dates':'waiting-for-verified-setup',configured:!!saved,summary:saved?summary(saved):null,source:{cutoff:source.cutoff,reviewSha256:pkg.reviewSha256,wallets:positive.length,budgetAtomic:source.totals.budgetAtomic,publicationTransactions:source.estimatedPublicationTransactions,policy:source.sourcePolicy,limitations:source.sourceLimitations},minimumLeadSeconds:plan.timing.minimumPublicationLeadSeconds,notice:'Retained retrospective allocations and illustrative PITTZTEST only. This is the first rehearsal cycle, not a new eligibility snapshot or a production start date.'};
  if(route==='/source'){
   if(!Number.isInteger(body.page)||body.page<0||body.page>1000||typeof body.search!=='string'||body.search.length>70||!/^[a-zA-Z0-9]*$/.test(body.search))throw Error('Invalid source review page or wallet search.');
   const rows=positive.filter(w=>w.wallet.toLowerCase().includes(body.search.toLowerCase())),pages=Math.max(1,Math.ceil(rows.length/25)),page=Math.min(body.page,pages-1);return {page,pages,count:rows.length,wallets:rows.slice(page*25,(page+1)*25).map(({wallet,amountAtomic,eligibleNFTs})=>({wallet,amountAtomic,eligibleNFTs}))};
  }
  if(!contract)throw Error('Verify deployment, schedule and funding before configuring the cycle.');
  if(route==='/open'){
   if(!saved)throw Error('Review and confirm the cycle dates first.');if(!opened){const result=await startPublisher(saved);const url=new URL(result.url);if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||!/^#session=[a-f0-9]{64}$/.test(url.hash))throw Error('Invalid local publisher handoff.');opened=result;}return opened;
  }
  if(saved)throw Error('This cycle package is already saved. Open its publishing operator; do not overwrite its dates or allocations.');
  if(route==='/review'){
   review=null;
   if(!Number.isSafeInteger(body.opens)||!Number.isSafeInteger(body.deadline))throw Error('Explicit claim opening and deadline required.');
   const configured=await bindLargeRehearsal(plan,pkg,wasm,{contract,opens:body.opens,deadline:body.deadline},{check:()=>check(contract)});
   review={ticket:randomBytes(32).toString('hex'),created:clock(),configured};return {ticket:review.ticket,...summary(configured)};
  }
  if(route==='/confirm'){
   if(!review||body.ticket!==review.ticket||clock()-review.created>180000||body.reviewSha256!==review.configured.reviewSha256||body.acknowledgeTestOnly!==true)throw Error('Fresh cycle review and exact Devnet acknowledgement required.');
   const r=review.configured;if(r.manifest.contract!==contract)throw Error('Deployment changed since cycle review.');
   const fresh=await bindLargeRehearsal(plan,pkg,wasm,{contract,opens:r.manifest.opens,deadline:r.manifest.deadline},{check:()=>check(contract)});
   if(JSON.stringify(fresh.manifest)!==JSON.stringify(r.manifest))throw Error('Cycle manifest changed during final review.');
   // Preserve the exact reviewed config/commitment; fresh reads recheck the lead
   // time and reserve without silently replacing the acknowledged package.
   await save(r);review=null;return {saved:true,summary:summary(r)};
  }
  throw Error('Unknown cycle configuration operation.');
 };
}

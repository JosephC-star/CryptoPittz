// Offline review-to-Devnet handoff. Never reads network, signs or broadcasts.
import {createHash} from 'node:crypto';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildAllocationReview} from './build-allocation-review.mjs';
import {buildReservePublicationPlan} from './build-reserve-publication-plan.mjs';
const sha=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export const OPERATOR_SOURCE='operator-reviewed-evidence';
const FIELDS=['schemaVersion','mode','chainID','contract','token','tokenDecimals','owner','team','cycle','scheduleWeek','opens','deadline','distributionNow','expectedCodeHash'];
function configCheck(config){
 if(!config||typeof config!=='object'||Array.isArray(config)||Object.keys(config).some(k=>!FIELDS.includes(k))||config.schemaVersion!==1||config.mode!=='devnet-weekly-operator-config'||config.chainID!=='D')throw Error('Explicit Devnet-only operator configuration required.');
 const hash=config.expectedCodeHash;
 if(typeof hash!=='string'||! /^(?:[A-Za-z0-9+/]{4}){10}[A-Za-z0-9+/]{3}=$/.test(hash)||Buffer.from(hash,'base64').length!==32||Buffer.from(hash,'base64').toString('base64')!==hash)throw Error('Verified deployed 32-byte code hash required.');
}
function allowedKeys(value,keys,label){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!keys.includes(k)))throw Error('Unexpected '+label+' fields; keys, signatures and unrelated data are not accepted.');
}
function sourceShape(evidence,inventory){
 allowedKeys(evidence,['cutoff','sourceCoverage','nfts'],'evidence');
 allowedKeys(evidence.sourceCoverage,['schemaVersion','mode','policyProfile','status','assurance','listingScope','cutoff','inventorySha256','sourceManifestSha256'],'source policy');
 if(!Array.isArray(evidence.nfts)||!Array.isArray(inventory))throw Error('Complete evidence and inventory arrays required.');
 for(const row of inventory)allowedKeys(row,['collection','nonce','rank'],'inventory row');
 for(const row of evidence.nfts){
  allowedKeys(row,['collection','nonce','rank','evidence','anchor','events'],'NFT evidence');
  allowedKeys(row.anchor,['wallet','listed','escrow'],'anchor');
  if(!Array.isArray(row.events))throw Error('Event array required.');
  for(const event of row.events){allowedKeys(event,['timestamp','before','after','sourceEventId','destinationEventId','departureMs'],'movement');allowedKeys(event.before,['wallet','listed','escrow'],'before state');allowedKeys(event.after,['wallet','listed','escrow'],'after state');}
 }
}
export function buildWeeklyOperatorReview({evidence,inventory,scenario,config=null}){
 sourceShape(evidence,inventory);
 if(evidence?.sourceCoverage?.mode!=='official-index-v1-reviewed-evidence'||evidence.sourceCoverage.policyProfile!=='official-index-OOX-XOXNO-v1')throw Error('Selected v1 source evidence required; mock/coverage-only inputs cannot create this handoff.');
 const report=buildAllocationReview(evidence,inventory,scenario);
 if(report.status!=='draft-calculated'||!report.sourcePolicy||report.unresolved.length)throw Error('Complete reconciled allocation draft required.');
 const allocations=report.wallets.filter(r=>BigInt(r.amountAtomic)>0n).map(({wallet,amountAtomic})=>({wallet,amountAtomic}));
 if(!allocations.length)throw Error('No positive recipient allocations.');
 const evidenceHash=sha({evidence,inventory,scenario});let manifest=null,planSummary=null;
 if(config!==null){
  configCheck(config);
  manifest={schemaVersion:1,mode:'devnet-reserve-allocation-manifest',chainID:'D',contract:config.contract,token:config.token,tokenDecimals:config.tokenDecimals,owner:config.owner,team:config.team,cycle:config.cycle,scheduleWeek:config.scheduleWeek,opens:config.opens,deadline:config.deadline,budgetAtomic:report.totals.budgetAtomic,source:{kind:OPERATOR_SOURCE,sha256:evidenceHash},allocations};
  const plan=buildReservePublicationPlan(manifest,{distributionNow:config.distributionNow});manifest=JSON.parse(plan.manifestCanonicalJson);planSummary={...plan.summary,manifestSha256:plan.manifestSha256};
 }
 const review={cutoff:report.cutoff,counts:report.counts,totals:report.totals,wallets:report.wallets,assumptions:report.assumptions,sourcePolicy:report.sourcePolicy,sourceLimitations:report.sourceLimitations,
  publicationBlockers:report.publicationBlockers,estimatedAllocationBatches:Math.ceil(allocations.length/50),estimatedPublicationTransactions:Math.ceil(allocations.length/50)+2,
  notice:'Devnet test-token rehearsal only. Illustrative amounts, not production BONEZ entitlements. Every transaction still needs explicit wallet approval.'};
 const body={schemaVersion:1,mode:'devnet-weekly-operator-review',publicationReady:false,eligibilityVerified:false,status:config?'needs-operator-acknowledgement':'needs-devnet-configuration',inputs:{evidence,inventory,scenario,config},review,manifest,planSummary};
 return {...body,reviewSha256:sha(body)};
}
export function validateWeeklyOperatorReview(pkg){
 if(!pkg||pkg.mode!=='devnet-weekly-operator-review'||pkg.publicationReady!==false||pkg.eligibilityVerified!==false)throw Error('Read-only Devnet operator package required.');
 const rebuilt=buildWeeklyOperatorReview(pkg.inputs);
 if(!same(pkg,rebuilt))throw Error('Operator package changed or derived allocations do not reconcile.');
 return rebuilt;
}
export function bindOperatorPackage(manifest,pkg,expectedCodeHash){
 const verified=validateWeeklyOperatorReview(pkg);
 if(!verified.manifest||!same(JSON.parse(buildReservePublicationPlan(manifest,{distributionNow:0}).manifestCanonicalJson),verified.manifest))throw Error('Operator package is unconfigured or bound to another manifest.');
 if(expectedCodeHash!==verified.inputs.config.expectedCodeHash)throw Error('Operator package deployed code hash mismatch.');
 return verified;
}
export function requireOperatorAcknowledgement(manifest,{operatorPackage,operatorAcceptance,expectedCodeHash}={}){
 if(manifest.source?.kind!==OPERATOR_SOURCE)return null;
 const pkg=bindOperatorPackage(manifest,operatorPackage,expectedCodeHash);
 if(operatorAcceptance?.reviewSha256!==pkg.reviewSha256||operatorAcceptance?.acknowledgeTestOnly!==true)throw Error('Review and explicitly acknowledge the exact Devnet allocation package first.');
 return pkg;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [evidence,inventory,scenario,output,config]=process.argv.slice(2);
 if(!evidence||!inventory||!scenario||!output||process.argv.length>7)throw Error('Usage: node scripts/build-weekly-operator-review.mjs EVIDENCE INVENTORY SCENARIO NEW_OUTPUT [DEVNET_CONFIG]');
 const load=async path=>JSON.parse(await readFile(path,'utf8'));
 const pkg=buildWeeklyOperatorReview({evidence:await load(evidence),inventory:await load(inventory),scenario:await load(scenario),config:config?await load(config):null});
 await mkdir(output,{recursive:false});await writeFile(join(output,'operator-review.json'),JSON.stringify(pkg,null,2)+'\n');
 if(pkg.manifest)await writeFile(join(output,'devnet-manifest.json'),JSON.stringify(pkg.manifest,null,2)+'\n');
 console.log(JSON.stringify({status:pkg.status,reviewSha256:pkg.reviewSha256,wallets:pkg.review.totals.positiveAmountWalletCount,estimatedPublicationTransactions:pkg.review.estimatedPublicationTransactions},null,2));
}

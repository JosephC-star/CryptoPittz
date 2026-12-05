import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {COUNTS} from '../../public/staking-preview/model.js';
import {buildWeeklyOperatorReview} from '../../scripts/build-weekly-operator-review.mjs';
const m=JSON.parse(await readFile(new URL('../../examples/claim-publication/manifest.json',import.meta.url)));
export function operatorInputs(configured=true){
 const nfts=Object.entries(COUNTS).flatMap(([collection,counts])=>Array.from({length:counts.reduce((a,b)=>a+b,0)},(_,i)=>({collection,nonce:i+1,rank:1,evidence:'verified',anchor:{wallet:i===0?m.team:m.owner,listed:false,escrow:false},events:[]})));
 const inventory=nfts.map(({collection,nonce,rank})=>({collection,nonce,rank})),cutoff='2026-12-04T10:24:53.400Z';
 const sourceCoverage={schemaVersion:1,mode:'official-index-v1-reviewed-evidence',policyProfile:'official-index-OOX-XOXNO-v1',status:'source-reconciled',assurance:'official-index-reconciled',listingScope:'canonical-OOX-XOXNO-plus-all-contract-held',cutoff,
 inventorySha256:createHash('sha256').update(JSON.stringify(inventory.map(r=>[`${r.collection}:${r.nonce}`,r.rank]).sort())).digest('hex'),sourceManifestSha256:Object.fromEntries(['ownership','recovery','starting','cutoff','window','events','oox','xoxno'].map(k=>[k,'a'.repeat(64)]))};
 const config=configured?{schemaVersion:1,mode:'devnet-weekly-operator-config',chainID:'D',contract:m.contract,token:m.token,tokenDecimals:6,owner:m.owner,team:m.team,cycle:m.cycle,scheduleWeek:m.scheduleWeek,opens:m.opens,deadline:m.deadline,distributionNow:m.opens-3600,expectedCodeHash:Buffer.alloc(32,7).toString('base64')}:null;
 return {evidence:{cutoff,nfts,sourceCoverage},inventory,scenario:{schemaVersion:1,mode:'read-only-allocation-scenario',budgetAtomic:'50000000',units:'illustrative-six-decimal-atoms'},config};
}
export const packageFixture=()=>buildWeeklyOperatorReview(operatorInputs());

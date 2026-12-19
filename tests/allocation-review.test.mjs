import test from 'node:test';
import assert from 'node:assert/strict';
import {COUNTS} from '../public/staking-preview/model.js';
import {buildAllocationReview} from '../scripts/build-allocation-review.mjs';
const A='erd1j5afnnskrvrme5j44u2drddw7tq9masxm0p3spt7dj4d8xac30aqsqh66n',B='erd1pdw067lnt8vgp2fugc05p4yx9f2k2q9ef65p4qup8y3m6k7ndcmst8l0m6';
function fixture(){
 const nfts=Object.entries(COUNTS).flatMap(([collection,counts])=>Array.from({length:counts.reduce((a,b)=>a+b,0)},(_,i)=>({collection,nonce:i+1,rank:1,evidence:'verified',anchor:{wallet:A,listed:true,escrow:false},events:[]})));
 const original=nfts.find(n=>n.collection==='original'),vice=nfts.find(n=>n.collection==='vice');
 original.rank=500;original.anchor.listed=false;vice.rank=150;vice.anchor={wallet:B,listed:false,escrow:false};
 return {evidence:{cutoff:'2026-11-18T06:00:00Z',nfts},inventory:nfts.map(({collection,nonce,rank})=>({collection,nonce,rank})),scenario:{schemaVersion:1,mode:'read-only-allocation-scenario',budgetAtomic:'110',units:'illustrative-six-decimal-atoms'}};
}
const run=f=>buildAllocationReview(f.evidence,f.inventory,f.scenario);
test('replays eligibility and conserves each atom, applying Vice 6/5 without approving policy',()=>{
 const r=run(fixture());assert.equal(r.status,'draft-calculated');assert.equal(r.publicationReady,false);assert.equal(r.eligibilityVerified,false);
 assert.deepEqual(r.wallets.map(w=>w.amountAtomic).sort(),['50','60']);assert.equal(r.totals.walletTotalAtomic,'110');assert.equal(r.counts.Eligible,2);assert.equal(r.counts.Listed,6703);
 assert.ok(r.publicationBlockers.length);assert.equal('steps' in r,false);assert.equal('chainID' in r,false);
});
test('integer residuals and row/wallet outputs are deterministic under evidence reordering',()=>{
 const a=fixture();a.scenario.budgetAtomic='111';const b=structuredClone(a);b.evidence.nfts.reverse();b.inventory.reverse();
 const x=run(a),y=run(b);assert.deepEqual(x.rows,y.rows);assert.deepEqual(x.wallets,y.wallets);assert.equal(x.totals.nftTotalAtomic,'111');
});
test('missing evidence or unverified flags withhold the entire monetary output',()=>{
 for(const mutate of [f=>f.evidence.nfts.pop(),f=>{f.evidence.nfts[0].evidence='unknown';}]){
  const f=fixture();mutate(f);const r=run(f);assert.equal(r.status,'blocked-evidence');assert.equal(r.rows,undefined);assert.equal(r.wallets,undefined);assert.equal(r.totals,undefined);
 }
});
test('invalid recipient checksum blocks amounts even if supplied evidence says verified',()=>{
 const f=fixture();f.evidence.nfts[0].anchor.wallet=A.slice(0,-1)+'x';const r=run(f);assert.equal(r.status,'blocked-addresses');assert.equal(r.wallets,undefined);
});
test('zero eligible NFTs retain an unallocated budget instead of inventing a team payout',()=>{
 const f=fixture();for(const n of f.evidence.nfts)n.anchor.listed=true;
 const r=run(f);assert.equal(r.status,'blocked-zero-eligible');assert.equal(r.totals.unallocatedAtomic,'110');assert.equal(r.totals.walletTotalAtomic,'0');assert.equal(r.publicationReady,false);
});
test('requires explicit illustrative units and rejects zero, imprecise and oversized budgets',()=>{
 for(const change of [{budgetAtomic:'0'},{budgetAtomic:110},{budgetAtomic:'33000000000001'},{units:'BONEZ'},{publicationReady:true}]){
  const f=fixture();Object.assign(f.scenario,change);assert.throws(()=>run(f));
 }
});
test('rendered review embeds untrusted text safely and has no outbound connections',async()=>{
 const {renderAllocationReview}=await import('../scripts/render-allocation-review.mjs');
 const report=run(fixture());report.publicationBlockers.push('</script><script>alert(1)</script>');
 const html=renderAllocationReview(report);
 assert.ok(html.includes('connect-src \'none\''));assert.ok(!html.includes('</script><script>alert(1)</script>'));assert.ok(html.includes('DRAFT SCENARIO'));
 const {Script}=await import('node:vm');assert.doesNotThrow(()=>new Script(html.match(/<script>([\s\S]*)<\/script>/)[1]));
 assert.throws(()=>renderAllocationReview({...report,publicationReady:true}));
});

test('a source coverage review suppresses all monetary output even with verified-looking NFTs',()=>{
 const f=fixture();f.evidence.sourceCoverage={schemaVersion:1,mode:'read-only-pittz-coverage-review',status:'blocked-coverage',publicationReady:true};
 const r=run(f);assert.equal(r.status,'blocked-evidence');assert.equal(r.rows,undefined);assert.equal(r.wallets,undefined);assert.equal(r.totals,undefined);assert.equal(r.publicationReady,false);
});

test('selected source policy calculates an illustrative draft while retaining production blockers',async()=>{
 const {createHash}=await import('node:crypto');const f=fixture();
 f.evidence.sourceCoverage={schemaVersion:1,mode:'official-index-v1-reviewed-evidence',policyProfile:'official-index-OOX-XOXNO-v1',status:'source-reconciled',assurance:'official-index-reconciled',listingScope:'canonical-OOX-XOXNO-plus-all-contract-held',cutoff:f.evidence.cutoff,
 inventorySha256:createHash('sha256').update(JSON.stringify(f.inventory.map(r=>[`${r.collection}:${r.nonce}`,r.rank]).sort())).digest('hex'),sourceManifestSha256:Object.fromEntries(['ownership','recovery','starting','cutoff','window','events','oox','xoxno'].map(k=>[k,'a'.repeat(64)]))};
 const r=run(f);assert.equal(r.status,'draft-calculated');assert.equal(r.totals.walletTotalAtomic,'110');assert.equal(r.publicationReady,false);assert.equal(r.eligibilityVerified,false);assert.equal(r.sourcePolicy.independentChainCompletenessVerified,false);assert(r.publicationBlockers.some(s=>s.includes('launch date')));assert.equal(r.sourceLimitations.length,2);
});

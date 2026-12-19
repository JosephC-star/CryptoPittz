import test from 'node:test';
import assert from 'node:assert/strict';
import {COUNTS, DAY, allocate} from '../public/staking-preview/model.js';
import {reviewEligibility} from '../scripts/claim-only-eligibility.mjs';

const cutoff = '2026-11-18T06:00:00Z';
const snapshot = Date.parse(cutoff), start = snapshot - 2 * DAY;
const holder = {wallet: 'holder-A', listed: false, escrow: false};
const other = {...holder, wallet: 'holder-B'};
const escrow = {wallet: 'market-contract', listed: true, escrow: true};
function fixture() {
  const nfts = Object.entries(COUNTS).flatMap(([collection, counts]) =>
    Array.from({length: counts.reduce((sum, count) => sum + count, 0)}, (_, i) => ({
      collection, nonce: i + 1, rank: 1, evidence: 'verified', anchor: {...holder}, events: [],
    })));
  return {input: {cutoff, nfts}, inventory: nfts.map(({collection, nonce, rank}) => ({collection, nonce, rank}))};
}
function run(change) {
  const {input, inventory} = fixture();
  change?.(input, inventory);
  return reviewEligibility(input, inventory);
}
const first = report => report.rows.find(row => row.id === 'original:1');

test('exact 48-hour ownership at the anchor qualifies, with no production amounts', () => {
  const report = run();
  assert.equal(report.status, 'replayed');
  assert.equal(report.counts.Eligible, 6705);
  assert.equal(first(report).heldSince, start);
  assert.equal(report.publicationReady, false);
  assert.equal('budgetAtomic' in report, false);
  assert.equal('amountAtomic' in first(report), false);
});

test('inbound one millisecond after the start misses the 48-hour threshold', () => {
  const report = run(input => {
    input.nfts[0].anchor = {...other};
    input.nfts[0].events = [{timestamp: start + 1, before: other, after: holder}];
  });
  assert.equal(first(report).reason, 'Held under 48 hours');
});

test('transfer away and back to the same wallet resets continuous holding', () => {
  const report = run(input => {
    input.nfts[0].events = [
      {timestamp: start + 1, before: holder, after: other},
      {timestamp: snapshot - 1, before: other, after: holder},
    ];
  });
  assert.equal(first(report).reason, 'Held under 48 hours');
});

test('return from marketplace escrow resets the hold', () => {
  const report = run(input => {
    input.nfts[0].anchor = {...escrow};
    input.nfts[0].events = [{timestamp: snapshot - 36 * 3600000, before: escrow, after: holder}];
  });
  assert.equal(first(report).reason, 'Held under 48 hours');
});

test('listing at snapshot excludes; listing and transfer after snapshot preserve the old owner', () => {
  const report = run(input => {
    input.nfts[0].events = [{timestamp: snapshot + 1, before: holder, after: escrow}];
    input.nfts[1].anchor = {...escrow};
  });
  assert.equal(first(report).eligible, true);
  assert.equal(first(report).wallet, holder.wallet);
  assert.equal(report.rows.find(row => row.id === 'original:2').reason, 'Listed');
});

test('transfer exactly at cutoff is included in snapshot state', () => {
  const report = run(input => {
    input.nfts[0].events = [{timestamp: snapshot, before: holder, after: other}];
  });
  assert.equal(first(report).wallet, other.wallet);
  assert.equal(first(report).reason, 'Held under 48 hours');
});

test('unlisted contract custody is excluded even if escrow label is false', () => {
  const report = run(input => {
    input.nfts[0].anchor.wallet = 'erd1qqqqqqqqqqqqqpgq7j4tf897grlkygask7fzwtcuman2r6dv30aqf5t3c3';
  });
  assert.equal(first(report).reason, 'Contract custody');
});

test('delisting without a custody change does not restart wallet ownership', () => {
  const report = run(input => {
    const listedInWallet = {...holder, listed: true};
    input.nfts[0].anchor = listedInWallet;
    input.nfts[0].events = [{timestamp: snapshot - 1, before: listedInWallet, after: holder}];
  });
  assert.equal(first(report).eligible, true);
});

test('missing evidence, unverified history or broken continuity blocks the entire eligible set', () => {
  for (const mutate of [
    input => input.nfts.pop(),
    input => { input.nfts[0].evidence = 'unknown'; },
    input => { input.nfts[0].events = [{timestamp: snapshot - 1, before: other, after: holder}]; },
  ]) {
    const report = run(mutate);
    assert.equal(report.status, 'blocked');
    assert.equal(report.rows, undefined);
    assert(report.unresolved.length > 0);
  }
});

test('equal counts cannot hide a substituted NFT identity or rank', () => {
  const report = run(input => { input.nfts[0].nonce = 900000; });
  assert.equal(report.status, 'blocked');
  assert.equal(report.unresolved.length, 2);
  assert.equal(run(input => { input.nfts[0].rank = 2; }).status, 'blocked');
});

test('duplicate identity and timezone-ambiguous cutoff are rejected', () => {
  assert.throws(() => run(input => { input.nfts[1] = {...input.nfts[0]}; }), /duplicate/);
  assert.throws(() => run(input => { input.cutoff = '2026-11-18T06:00:00'; }), /timezone/);
});

test('out-of-order events and events incorrectly included at the anchor boundary block replay', () => {
  for (const times of [[snapshot - 1, snapshot - 2], [start]]) {
    const report = run(input => {
      input.nfts[0].events = times.map(timestamp => ({timestamp, before: holder, after: holder}));
    });
    assert.equal(report.status, 'blocked');
  }
});

test('Vice weighting is exactly 6/5 and rounding conserves every atom under input reorder', () => {
  const og = {collection: 'original', nonce: 1, rank: 500, wallet: 'A', listed: false, heldSince: start};
  const vice = {...og, collection: 'vice', rank: 150, wallet: 'B'};
  const result = allocate(110n, snapshot, [og, vice]);
  assert.deepEqual(result.rows.map(row => row.amount), [50n, 60n]);
  const amounts = rows => Object.fromEntries(rows.map(row => [row.id, String(row.amount)]));
  const odd = allocate(111n, snapshot, [og, vice]);
  assert.deepEqual(amounts(odd.rows), amounts(allocate(111n, snapshot, [vice, og]).rows));
  assert.equal(odd.rows.reduce((sum, row) => sum + row.amount, 0n), 111n);
});

test('read-only source coverage blocks verified-looking rows and exposes no partial set', () => {
  const report = run(input => { input.sourceCoverage = {schemaVersion: 1, mode: 'read-only-pittz-coverage-review', status: 'blocked-coverage'}; });
  assert.equal(report.status, 'blocked'); assert.equal(report.rows, undefined);
  assert.equal(report.counts.Eligible, undefined); assert.equal(report.unresolved[0].id, 'source-coverage');
});
test('editing coverage readiness booleans cannot authorize a coverage review', () => {
  const report = run(input => { input.sourceCoverage = {schemaVersion: 1, mode: 'read-only-pittz-coverage-review', status: 'approved', eligibilityVerified: true, publicationReady: true}; });
  assert.equal(report.status, 'blocked'); assert.equal(report.publicationReady, false); assert.equal(report.rows, undefined);
});
test('unknown coverage kinds are rejected rather than treated as legacy verified input', () => {
  const {input, inventory} = fixture(); input.sourceCoverage = {schemaVersion: 1, mode: 'approved'};
  assert.throws(() => reviewEligibility(input, inventory), /Unsupported source coverage/);
});

async function selectedProfile(input, inventory) {
  const {createHash}=await import('node:crypto');
  return {schemaVersion:1,mode:'official-index-v1-reviewed-evidence',policyProfile:'official-index-OOX-XOXNO-v1',status:'source-reconciled',assurance:'official-index-reconciled',listingScope:'canonical-OOX-XOXNO-plus-all-contract-held',cutoff:input.cutoff,
    inventorySha256:createHash('sha256').update(JSON.stringify(inventory.map(r=>[`${r.collection}:${r.nonce}`,r.rank]).sort())).digest('hex'),
    sourceManifestSha256:Object.fromEntries(['ownership','recovery','starting','cutoff','window','events','oox','xoxno'].map(k=>[k,'a'.repeat(64)]))};
}
test('selected official-index scope permits draft replay without claiming independent completeness',async()=>{
 const {input,inventory}=fixture();input.sourceCoverage=await selectedProfile(input,inventory);
 const r=reviewEligibility(input,inventory);assert.equal(r.status,'replayed');assert.equal(r.counts.Eligible,6705);assert.equal(r.publicationReady,false);assert.equal(r.sourcePolicy.independentChainCompletenessVerified,false);
});
test('selected profile requires exact inventory, cutoff, scope and full source references',async()=>{
 for(const mutate of [c=>{c.cutoff='2026-01-01T00:00:00Z'},c=>{c.listingScope='all-marketplaces'},c=>{delete c.sourceManifestSha256.xoxno},c=>{c.inventorySha256='0'.repeat(64)}]){
  const {input,inventory}=fixture();input.sourceCoverage=await selectedProfile(input,inventory);mutate(input.sourceCoverage);assert.throws(()=>reviewEligibility(input,inventory),/source policy binding/);
 }
});
test('a selected source profile does not bypass missing or unverified NFT history',async()=>{
 const {input,inventory}=fixture();input.sourceCoverage=await selectedProfile(input,inventory);input.nfts[0].evidence='unverified';const r=reviewEligibility(input,inventory);assert.equal(r.status,'blocked');assert.equal(r.rows,undefined);
});

test('self-transfer does not reset continuous same-wallet ownership',()=>{
 const report=run(input=>{input.nfts[0].events=[{timestamp:snapshot-1,before:{...holder},after:{...holder}}];});
 assert.equal(first(report).eligible,true);assert.equal(first(report).heldSince,start);
});

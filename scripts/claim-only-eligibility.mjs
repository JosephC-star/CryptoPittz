// Offline eligibility review. No budget model, wallet signing or publication.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {COUNTS, DAY} from '../public/staking-preview/model.js';
import {replayHolding} from './practice-staking-payout.mjs';

const identity = row => `${row.collection}:${row.nonce}`;
const MAX_RANK = {original: 6969, vice: 1387};
const validIdentity = row => row && Object.hasOwn(COUNTS, row.collection) &&
  Number.isSafeInteger(row.nonce) && row.nonce > 0;

export function reviewEligibility(input, inventory) {
  const snapshot = Date.parse(input?.cutoff);
  if (typeof input?.cutoff !== 'string' || !/(Z|[+-]\d\d:\d\d)$/.test(input.cutoff) ||
      !Number.isSafeInteger(snapshot) || !Array.isArray(input.nfts) || !Array.isArray(inventory)) {
    throw Error('Provide a timezone-qualified cutoff, evidence rows and a reference inventory.');
  }
  const reference = new Map();
  const inventoryCounts = {original: 0, vice: 0};
  for (const nft of inventory) {
    if (!validIdentity(nft) || !Number.isSafeInteger(nft.rank) || nft.rank < 1 ||
        nft.rank > MAX_RANK[nft.collection] || reference.has(identity(nft))) {
      throw Error('Invalid or duplicate reference inventory identity/rank.');
    }
    reference.set(identity(nft), nft.rank);
    inventoryCounts[nft.collection]++;
  }
  for (const [collection, tiers] of Object.entries(COUNTS)) {
    if (inventoryCounts[collection] !== tiers.reduce((sum, count) => sum + count, 0)) {
      throw Error(`Incomplete reference inventory: ${collection}`);
    }
  }
  let sourcePolicy;
  if (Object.hasOwn(input, 'sourceCoverage')) {
    const coverage = input.sourceCoverage;
    if (coverage?.schemaVersion === 1 && coverage.mode === 'read-only-pittz-coverage-review') {
      return {
        mode: 'offline-claim-only-eligibility-review', cutoff: input.cutoff,
        status: 'blocked', publicationReady: false,
        sourceCoverage: 'Read-only coverage review is not an eligibility certification',
        inventorySha256: createHash('sha256').update(JSON.stringify([...reference].sort())).digest('hex'),
        coverage: {reference: reference.size, observed: input.nfts.length}, counts: {},
        unresolved: [{id: 'source-coverage', reason: 'No operational source policy selected for this read-only coverage review'}],
      };
    }
    const expectedHashes = ['ownership', 'recovery', 'starting', 'cutoff', 'window', 'events', 'oox', 'xoxno'].sort();
    const hashes = coverage?.sourceManifestSha256;
    const inventoryHash = createHash('sha256').update(JSON.stringify([...reference].sort())).digest('hex');
    if (!coverage || coverage.schemaVersion !== 1 || coverage.mode !== 'official-index-v1-reviewed-evidence' ||
        coverage.policyProfile !== 'official-index-OOX-XOXNO-v1' || coverage.status !== 'source-reconciled' ||
        coverage.assurance !== 'official-index-reconciled' || coverage.listingScope !== 'canonical-OOX-XOXNO-plus-all-contract-held' ||
        coverage.cutoff !== input.cutoff || coverage.inventorySha256 !== inventoryHash ||
        !hashes || typeof hashes !== 'object' || Array.isArray(hashes) ||
        JSON.stringify(Object.keys(hashes).sort()) !== JSON.stringify(expectedHashes) ||
        Object.values(hashes).some(value => typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value))) {
      throw Error('Unsupported source coverage input or mismatched source policy binding.');
    }
    sourcePolicy = {profile: coverage.policyProfile, assurance: coverage.assurance, listingScope: coverage.listingScope,
      sourceManifestSha256: hashes, independentChainCompletenessVerified: false};
  }
  const seen = new Set(), rows = [], unresolved = [];
  for (const nft of input.nfts) {
    const id = identity(nft ?? {});
    if (!validIdentity(nft) || seen.has(id)) throw Error(`Invalid or duplicate evidence identity: ${id}`);
    seen.add(id);
    if (reference.get(id) !== nft.rank) {
      unresolved.push({id, reason: 'Identity/rank does not match reference inventory'});
      continue;
    }
    const holding = replayHolding(nft, snapshot - 2 * DAY, snapshot);
    if (!holding) {
      unresolved.push({id, reason: 'Missing verification or inconsistent history'});
      continue;
    }
    const reason = holding.contractHeld ? (holding.marketplaceListed ? 'Listed' : 'Contract custody') :
      holding.marketplaceListed ? 'Listed' : holding.heldSince > snapshot - 2 * DAY ? 'Held under 48 hours' : 'Eligible';
    rows.push({id, wallet: holding.wallet, rank: nft.rank, reason,
      eligible: reason === 'Eligible', heldSince: holding.heldSince});
  }
  for (const id of reference.keys()) {
    if (!seen.has(id)) unresolved.push({id, reason: 'Missing evidence NFT'});
  }
  rows.sort((a, b) => a.id.localeCompare(b.id, 'en-US'));
  const counts = {};
  for (const row of rows) counts[row.reason] = (counts[row.reason] ?? 0) + 1;
  return {
    mode: 'offline-claim-only-eligibility-review',
    cutoff: input.cutoff,
    status: unresolved.length ? 'blocked' : 'replayed',
    publicationReady: false,
    sourceCoverage: sourcePolicy ? 'Official-index evidence under the selected v1 scope; no independent chain-completeness proof' : 'Supplied verification flags; independently reconciled collection evidence still required',
    ...(sourcePolicy ? {sourcePolicy} : {}),
    inventorySha256: createHash('sha256').update(JSON.stringify([...reference].sort())).digest('hex'),
    coverage: {reference: reference.size, observed: seen.size},
    counts, unresolved,
    // Do not expose a partial eligible set if any source row is unresolved.
    rows: unresolved.length ? undefined : rows,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4) throw Error('Usage: node scripts/claim-only-eligibility.mjs EVIDENCE.json INVENTORY.json');
  const report = reviewEligibility(JSON.parse(await readFile(process.argv[2], 'utf8')),
    JSON.parse(await readFile(process.argv[3], 'utf8')));
  console.log(JSON.stringify(report, null, 2));
  if (report.status === 'blocked') process.exitCode = 1;
}

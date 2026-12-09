// Offline Devnet call planner. No network, signing, nonces or broadcasting.
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {decodeAddress} from './prepare-devnet-claim.mjs';

const RESERVE_LIMIT = 33000000000000n;
const MAX_WINDOW = 6 * 86400 + 3600;
const hex = n => {const s = BigInt(n).toString(16); return s.padStart(s.length + s.length % 2, '0');};
function keys(object, allowed, label) {
  if (!object || typeof object !== 'object' || Array.isArray(object) || Object.keys(object).some(k => !allowed.includes(k))) throw Error('Unexpected ' + label + ' fields.');
}
function unsigned(value, max, label) {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value) || value.length > 20 || BigInt(value) > max) throw Error('Invalid ' + label + '.');
  return BigInt(value);
}
function holder(address) {
  const bytes = decodeAddress(address);
  if (bytes.subarray(0, 8).every(n => n === 0)) throw Error('Holder wallet required.');
  return bytes.toString('hex');
}
const view = (funcName, args, expected, operator = 'equals') => ({funcName, args, operator, expected});

export function buildReservePublicationPlan(input, {distributionNow} = {}) {
  keys(input, ['schemaVersion', 'mode', 'chainID', 'contract', 'token', 'tokenDecimals', 'owner', 'team', 'cycle', 'scheduleWeek', 'opens', 'deadline', 'budgetAtomic', 'source', 'allocations'], 'manifest');
  if (input.schemaVersion !== 1 || input.mode !== 'devnet-reserve-allocation-manifest' || input.chainID !== 'D' || input.tokenDecimals !== 6 || !/^PITTZTEST-[0-9a-f]{6}$/.test(input.token)) throw Error('Devnet six-decimal test-token manifest required.');
  const contractBytes = decodeAddress(input.contract);
  if (!contractBytes.subarray(0, 8).every(n => n === 0) || contractBytes.every(n => n === 0)) throw Error('Deployed contract address required.');
  holder(input.owner); holder(input.team);
  const cycle = unsigned(input.cycle, 18446744073709551615n, 'cycle');
  const week = unsigned(input.scheduleWeek, 4294967294n, 'schedule week');
  const budget = unsigned(input.budgetAtomic, RESERVE_LIMIT, 'budget');
  if (![input.opens, input.deadline, distributionNow].every(n => Number.isSafeInteger(n) && n >= 0) ||
      input.opens <= distributionNow || input.deadline <= input.opens || input.deadline - input.opens > MAX_WINDOW) throw Error('Invalid future distribution-time claim window.');
  keys(input.source, ['kind', 'sha256'], 'source reference');
  if (!['mock', 'replayed-evidence', 'operator-reviewed-evidence'].includes(input.source.kind) || !/^[a-f0-9]{64}$/.test(input.source.sha256)) throw Error('Evidence reference required; it is not an eligibility certification.');
  if (!Array.isArray(input.allocations) || !input.allocations.length) throw Error('Empty eligibility requires an explicit policy; this contract cannot seal an empty cycle.');
  const seen = new Set(); let total = 0n;
  const allocations = input.allocations.map(row => {
    keys(row, ['wallet', 'amountAtomic'], 'allocation');
    holder(row.wallet);
    if (seen.has(row.wallet)) throw Error('Duplicate allocation wallet.');
    seen.add(row.wallet);
    total += unsigned(row.amountAtomic, budget, 'allocation amount');
    return {wallet: row.wallet, amountAtomic: row.amountAtomic};
  }).sort((a, b) => a.wallet < b.wallet ? -1 : a.wallet > b.wallet ? 1 : 0);
  if (total !== budget) throw Error('Wallet allocations must equal the scheduled cycle budget exactly.');

  // A fixed key order and sorted wallets make the commitment independent of input ordering.
  const manifest = {schemaVersion: 1, mode: input.mode, chainID: 'D', contract: input.contract,
    token: input.token, tokenDecimals: 6, owner: input.owner, team: input.team, cycle: String(cycle), scheduleWeek: String(week),
    opens: input.opens, deadline: input.deadline, budgetAtomic: String(budget),
    source: {kind: input.source.kind, sha256: input.source.sha256}, allocations};
  const manifestCanonicalJson = JSON.stringify(manifest);
  const manifestSha256 = createHash('sha256').update(manifestCanonicalJson).digest('hex');
  const c = hex(cycle), w = hex(week);
  const common = [view('getRewardToken', [], input.token), view('getTeamWallet', [], input.team), view('isPaused', [], false)];
  const call = (label, data, before, after) => ({label,
    call: {sender: input.owner, receiver: input.contract, value: '0', chainID: 'D', data}, before: [...common, ...before], after});
  const steps = [call('Create cycle from the existing reserve', ['createCycle', c, hex(input.opens), hex(input.deadline), manifestSha256].join('@'), [
    view('isReserveFunded', [], true), view('getNextWeek', [], String(week)),
    view('getScheduledBudget', [w], String(budget)), view('getReserve', [], String(budget), 'at-least'),
    view('getBudget', [c], '0'), view('getNextPittzOpens', [], String(input.opens), 'at-most'),
    view('getDistributionTime', [], String(input.opens), 'less-than'),
  ], [view('getBudget', [c], String(budget)), view('getOpens', [c], String(input.opens)),
    view('getDeadline', [c], String(input.deadline)), view('getManifest', [c], manifestSha256), view('getAllocated', [c], '0')])];
  let allocated = 0n;
  for (let offset = 0; offset < allocations.length; offset += 50) {
    const batch = allocations.slice(offset, offset + 50);
    const before = [view('isClosed', [c], false), view('isSealed', [c], false),
      view('getManifest', [c], manifestSha256), view('getAllocated', [c], String(allocated)),
      view('getDistributionTime', [], String(input.opens), 'less-than'),
      ...batch.map(row => view('getAllocation', [c, holder(row.wallet)], '0'))];
    allocated += batch.reduce((sum, row) => sum + BigInt(row.amountAtomic), 0n);
    steps.push(call('Publish allocation batch ' + (offset / 50 + 1),
      ['addAllocations', c, ...batch.flatMap(row => [holder(row.wallet), hex(row.amountAtomic)])].join('@'), before,
      [view('getAllocated', [c], String(allocated)), ...batch.map(row => view('getAllocation', [c, holder(row.wallet)], row.amountAtomic))]));
  }
  steps.push(call('Seal the reconciled cycle', 'sealCycle@' + c, [
    view('isClosed', [c], false), view('isSealed', [c], false), view('getManifest', [c], manifestSha256),
    view('getAllocated', [c], String(budget)), view('getDistributionTime', [], String(input.opens), 'less-than'),
    ...allocations.map(row => view('getAllocation', [c, holder(row.wallet)], row.amountAtomic)),
  ], [view('isSealed', [c], true), view('getNextWeek', [], String(week + 1n))]));
  const settlement = call('Settle unclaimed rewards after the deadline', 'expireCycle@' + c, [
    view('isClosed', [c], false), view('isSealed', [c], true),
    view('getDistributionTime', [], String(input.deadline), 'at-least'),
  ], [view('isClosed', [c], true)]);
  return {mode: 'unsigned-devnet-reserve-publication-plan', publicationReady: false, eligibilityVerified: false,
    manifestCanonicalJson, manifestSha256,
    accountPreconditions: {address: input.contract, ownerAddress: input.owner},
    tokenPreconditions: {identifier: input.token, decimals: 6},
    summary: {cycle: String(cycle), scheduleWeek: String(week), walletCount: allocations.length,
      budgetAtomic: String(budget), allocationBatchCount: Math.ceil(allocations.length / 50), publicationCallCount: steps.length},
    executionRules: [
      'No call has been signed, simulated or broadcast by this offline tool.',
      'Schedule and reserve funding must already exist; this plan never transfers funding into createCycle.',
      'Read the actual contract distribution clock, token, team, schedule and reserve before execution.',
      'Independently review eligibility evidence and policy; a supplied SHA256 is only a reference.',
      'Before each call, check preconditions; obtain a fresh nonce and gas simulation only at signing time.',
      'After confirmation, verify postconditions and save the receipt. On an uncertain result, reconcile on-chain state; never blindly resend.',
      'Seal only after every planned wallet amount and total have been verified.',
      'Settlement amount is live budget minus claimed total, not the full budget. Verify its actual transfer to the fixed team and remaining reserve.',
    ], steps, settlement};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || !/^\d+$/.test(process.argv[3])) throw Error('Usage: node scripts/build-reserve-publication-plan.mjs MANIFEST.json DISTRIBUTION_NOW_SECONDS');
  const input = JSON.parse(await readFile(process.argv[2], 'utf8'));
  console.log(JSON.stringify(buildReservePublicationPlan(input, {distributionNow: Number(process.argv[3])}), null, 2));
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {buildReservePublicationPlan} from '../scripts/build-reserve-publication-plan.mjs';

const owner = 'erd1j5afnnskrvrme5j44u2drddw7tq9masxm0p3spt7dj4d8xac30aqsqh66n';
const team = 'erd1pdw067lnt8vgp2fugc05p4yx9f2k2q9ef65p4qup8y3m6k7ndcmst8l0m6';
const contract = 'erd1qqqqqqqqqqqqqpgqpltywqqq02hk6xlhwvxf9vxe4szg2hzk30aq87k5v0';
function fixture() {
  return {schemaVersion: 1, mode: 'devnet-reserve-allocation-manifest', chainID: 'D', contract,
    token: 'PITTZTEST-db8f43', tokenDecimals: 6, owner, team, cycle: '3', scheduleWeek: '2',
    opens: 1796921961, deadline: 1796923161, budgetAtomic: '50000000',
    source: {kind: 'mock', sha256: 'ab'.repeat(32)},
    allocations: [{wallet: owner, amountAtomic: '30000000'}, {wallet: team, amountAtomic: '20000000'}]};
}
const options = {distributionNow: 1796920161};
const plan = input => buildReservePublicationPlan(input, options);

test('uses zero-value reserve calls, binds the exact manifest, and never prepares funding or stale nonces', () => {
  const p = plan(fixture());
  assert.deepEqual(p.steps.map(s => s.call.data.split('@')[0]), ['createCycle', 'addAllocations', 'sealCycle']);
  assert.equal(p.steps[0].call.data, `createCycle@03@6b1ada69@6b1adf19@${p.manifestSha256}`);
  for (const s of [...p.steps, p.settlement]) {
    assert.deepEqual(Object.keys(s.call).sort(), ['chainID', 'data', 'receiver', 'sender', 'value']);
    assert.equal(s.call.value, '0'); assert.equal(s.call.chainID, 'D'); assert.equal(s.call.receiver, contract);
    assert(!s.call.data.includes('ESDTTransfer'));
  }
  assert.equal(p.settlement.call.data, 'expireCycle@03');
  assert.equal(p.publicationReady, false); assert.equal(p.eligibilityVerified, false);
  assert.equal(p.steps[0].before.find(q => q.funcName === 'getScheduledBudget').expected, '50000000');
  assert.equal(p.steps.at(-1).before.filter(q => q.funcName === 'getAllocation').length, 2);
});
test('wallet ordering cannot change the manifest commitment or transaction plan', () => {
  const a = fixture(), b = fixture(); b.allocations.reverse();
  assert.deepEqual(plan(a), plan(b));
  const p = plan(a);
  assert.equal(createHash('sha256').update(p.manifestCanonicalJson).digest('hex'), p.manifestSha256);
  b.source.sha256 = 'cd'.repeat(32);
  assert.notEqual(plan(b).manifestSha256, p.manifestSha256);
});
test('51 wallets become 50+1 with cumulative reconciliation and every amount checked before sealing', async () => {
  const saved = JSON.parse(await readFile(new URL('../public/staking-preview/claim-fixture.json', import.meta.url)));
  const input = fixture(); input.budgetAtomic = '51';
  input.allocations = saved.wallets.slice(0, 51).map(row => ({wallet: row.wallet, amountAtomic: '1'}));
  assert.equal(input.allocations.length, 51);
  const p = plan(input), batches = p.steps.filter(s => s.call.data.startsWith('addAllocations@'));
  assert.deepEqual(batches.map(s => (s.call.data.split('@').length - 2) / 2), [50, 1]);
  assert.deepEqual(batches.map(s => s.after.find(q => q.funcName === 'getAllocated').expected), ['50', '51']);
  assert.equal(batches[1].before.find(q => q.funcName === 'getAllocated').expected, '50');
  assert.equal(p.steps.at(-1).before.filter(q => q.funcName === 'getAllocation').length, 51);
  assert.equal(p.summary.publicationCallCount, 4);
});
test('rejects duplicates, partial totals, contract recipients, zero amounts and empty eligibility', () => {
  for (const mutate of [
    m => {m.allocations[1].wallet = owner;}, m => {m.allocations[0].amountAtomic = '30000001';},
    m => {m.allocations[0].amountAtomic = '0';}, m => {m.allocations[0].amountAtomic = 30000000;},
    m => {m.allocations[0].wallet = contract;}, m => {m.allocations[0].wallet = owner.slice(0, -1) + 'x';},
    m => {m.allocations = [];}, m => {m.budgetAtomic = '33000000000001';},
  ]) {const m = fixture(); mutate(m); assert.throws(() => plan(m));}
});
test('rejects production networks/tokens, mismatched units, unknown fields and unsupported sources', () => {
  for (const mutate of [m => {m.chainID = '1';}, m => {m.token = 'BONEZ-abcdef';},
    m => {m.tokenDecimals = 18;}, m => {m.signature = 'secret';}, m => {m.source.kind = 'live-approved';},
    m => {m.cycle = '18446744073709551616';}, m => {m.scheduleWeek = '4294967295';}]) {
    const m = fixture(); mutate(m); assert.throws(() => plan(m));
  }
});
test('requires an explicit contract clock and a future bounded claim window', () => {
  assert.throws(() => buildReservePublicationPlan(fixture()));
  assert.throws(() => buildReservePublicationPlan(fixture(), {distributionNow: fixture().opens}));
  const m = fixture(); m.deadline = m.opens + 6 * 86400 + 3600;
  assert.doesNotThrow(() => plan(m)); m.deadline++;
  assert.throws(() => plan(m)); m.deadline = m.opens;
  assert.throws(() => plan(m));
});

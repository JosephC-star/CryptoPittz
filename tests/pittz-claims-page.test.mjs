import test from 'node:test';
import assert from 'node:assert/strict';
import {claimStatus, readCycle, integerHex, formatTokens, TOKEN} from '../src/features/pittz-claims/model.js';
import {isolatedStorage} from '../src/features/pittz-claims/storage.js';

const open = {opens: 100n, deadline: 200n, now: 100n, sealed: true, closed: false, paused: false, claimed: false, allocation: 60000000n};
test('claim boundaries follow contract time, including the exact deadline', () => {
  assert.equal(claimStatus({...open, now: 99n}), 'upcoming');
  assert.equal(claimStatus(open), 'claimable');
  assert.equal(claimStatus({...open, now: 199n}), 'claimable');
  assert.equal(claimStatus({...open, now: 200n}), 'closed');
  assert.equal(claimStatus({...open, paused: true}), 'paused');
  assert.equal(claimStatus({...open, sealed: false}), 'preparing');
  assert.equal(claimStatus({...open, allocation: null}), 'connect');
  assert.equal(claimStatus({...open, allocation: 0n}), 'no-allocation');
  assert.equal(claimStatus({...open, claimed: true, closed: true}), 'claimed');
});
const encode = n => Buffer.from(BigInt(n).toString(16).padStart(BigInt(n).toString(16).length + BigInt(n).toString(16).length % 2, '0'), 'hex').toString('base64');
function fixture(overrides = {}) {
  const values = {getOpens: 100, getDeadline: 200, getBudget: 100000000, isSealed: 1, isClosed: 0,
    isPaused: 0, getDistributionTime: 100, getClaimedTotal: 0, getExpired: 0, getReserve: 50000000,
    getAllocation: 60000000, hasClaimed: 0, getPausedSeconds: 0, ...overrides};
  return async fn => [fn === 'getRewardToken' ? Buffer.from(values.token || TOKEN).toString('base64') : encode(values[fn])];
}
test('reads actual contract allocation and rejects inconsistent configuration', async () => {
  const wallet = 'ab'.repeat(32);
  assert.equal((await readCycle('2', wallet, fixture())).allocation, 60000000n);
  assert.equal((await readCycle('2', null, fixture())).status, 'connect');
  for (const change of [{token: 'BONEZ-real'}, {getBudget: 0}, {getDeadline: 100},
    {getAllocation: 100000001}, {getClaimedTotal: 60000000, getExpired: 40000001}, {isPaused: 2}, {hasClaimed: 2}]) {
    await assert.rejects(readCycle('2', wallet, fixture(change)));
  }
  await assert.rejects(readCycle('0', wallet, fixture()));
  await assert.rejects(readCycle('2', 'bad-wallet', fixture()));
});
test('cycle encoding and token formatting preserve atomic values', () => {
  assert.equal(integerHex('256'), '0100');
  assert.throws(() => integerHex('18446744073709551616'));
  assert.equal(formatTokens('60000000'), '60');
  assert.equal(formatTokens('1'), '0.000001');
  assert.equal(formatTokens('33000000000000'), '33000000');
});
test('Devnet logout cannot clear a Mainnet session', () => {
  const data = new Map([['sdk-dapp', 'mainnet']]);
  const backing = {get length() {return data.size;}, key: i => [...data.keys()][i] ?? null,
    getItem: k => data.get(k) ?? null, setItem: (k,v) => data.set(k,v), removeItem: k => data.delete(k)};
  const storage = isolatedStorage(backing);
  storage.setItem('sdk-dapp', 'devnet');
  assert.equal(storage.length, 1); assert.equal(storage.key(0), 'sdk-dapp');
  assert.equal(storage.getItem('sdk-dapp'), 'devnet');
  storage.clear();
  assert.equal(data.get('sdk-dapp'), 'mainnet'); assert.equal(storage.length, 0);
});
test('publisher SDK storage stays separate from claimant and Mainnet sessions', () => {
  const data=new Map([['sdk-dapp','mainnet']]);
  const backing={get length(){return data.size;},key:i=>[...data.keys()][i]??null,getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  const claimant=isolatedStorage(backing),publisher=isolatedStorage(backing,'pittz-publisher-sdk:');
  claimant.setItem('session','holder');publisher.setItem('session','operator');publisher.clear();
  assert.equal(claimant.getItem('session'),'holder');assert.equal(data.get('sdk-dapp'),'mainnet');assert.equal(publisher.length,0);
});

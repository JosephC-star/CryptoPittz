import {getAccount} from '@multiversx/sdk-dapp/out/methods/account/getAccount';
import {getNetworkConfig} from '@multiversx/sdk-dapp/out/methods/network/getNetworkConfig';
import {getAccountProvider} from '@multiversx/sdk-dapp/out/providers/helpers/accountProvider';
import {TransactionManager} from '@multiversx/sdk-dapp/out/managers/TransactionManager/TransactionManager';
import {addressHex, buildTransaction, checkTransaction} from '../bonez-swap/transactions.js';
import {guardianForAccount, withGuardian} from '../bonez-swap/guarded.js';
import {API, GATEWAY, CONTRACT, integerHex, jsonRequest, readCycle} from './model.js';

const PENDING = 'pittz-claims-devnet:pending';
let inFlight = false;
export const pendingClaim = () => sessionStorage.getItem(PENDING);
export async function claimReceipt(hash) {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw Error('Invalid transaction hash.');
  const result = await jsonRequest(GATEWAY + '/transaction/' + hash + '?withResults=true');
  const tx = result.data?.transaction;
  if (result.code !== 'successful' || !tx) throw Error('Transaction confirmation is unavailable.');
  // A transaction must have executed, rather than merely being accepted by the API.
  if (tx.status === 'success' && tx.logs?.events?.some(e => e.identifier === 'signalError')) return 'failed';
  return tx.status === 'success' ? 'confirmed' : ['fail', 'failed', 'invalid'].includes(tx.status) ? 'failed' : 'pending';
}
function context(expected) {
  const address = getAccount().address;
  if (!address || expected && address !== expected) throw Error('Wallet changed. Connect and review again.');
  if (getNetworkConfig().network.chainId !== 'D') throw Error('This page requires a Devnet wallet.');
  addressHex(address);
  return address;
}
async function previous() {
  const hash = pendingClaim();
  if (!hash) return;
  if (hash === 'uncertain' || await claimReceipt(hash) === 'pending') throw Error('Check your previous claim in wallet history before another attempt.');
  sessionStorage.removeItem(PENDING);
}
async function checks(address, cycle) {
  context(address);
  const [state, account] = await Promise.all([
    readCycle(cycle, addressHex(address)), jsonRequest(API + '/accounts/' + address + '?withGuardianInfo=true'),
  ]);
  if (state.status !== 'claimable') throw Error('This wallet has no claim available in the current window.');
  if (!Number.isSafeInteger(account.nonce) || account.nonce < 0) throw Error('Cannot verify the wallet transaction counter.');
  const guardian = guardianForAccount(account, addressHex);
  const spec = withGuardian({sender: address, receiver: CONTRACT, value: '0', data: 'claim@' + integerHex(cycle),
    gasLimit: 6000000, gasPrice: 1000000000, chainID: 'D', version: 1}, guardian);
  if (BigInt(account.balance) < BigInt(spec.gasLimit) * BigInt(spec.gasPrice)) throw Error('Keep enough test xEGLD for the maximum network fee.');
  return {state, account, spec};
}
async function simulate(tx) {
  const result = await jsonRequest(GATEWAY + '/transaction/cost', {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({...tx.toSendable(), signature: '0'.repeat(128), ...(tx.options & 2 ? {guardianSignature: '0'.repeat(128)} : {})}),
  });
  if (result.code !== 'successful' || result.error || result.data?.returnMessage || !Number.isSafeInteger(result.data?.txGasUnits) || result.data.txGasUnits > Number(tx.gasLimit)) throw Error('Claim simulation did not succeed. Refresh before trying again.');
}
export async function prepareClaim(cycle) {
  await previous();
  const address = context(), {state, account, spec} = await checks(address, cycle);
  const tx = buildTransaction(spec, account.nonce); checkTransaction(tx, spec); await simulate(tx); context(address);
  return {address, cycle, amount: String(state.allocation), spec, created: Date.now()};
}
export async function submitClaim(review) {
  if (inFlight) throw Error('A claim is already in progress.');
  inFlight = true;
  try {
    await previous(); context(review.address);
    if (Date.now() - review.created > 60000) throw Error('Review expired. Review your claim again.');
    const {state, account, spec} = await checks(review.address, review.cycle);
    if (String(state.allocation) !== review.amount || JSON.stringify(spec) !== JSON.stringify(review.spec)) throw Error('Claim details changed. Review again.');
    const tx = buildTransaction(spec, account.nonce); checkTransaction(tx, spec); await simulate(tx);
    context(review.address);
    if (Date.now() - review.created > 60000) throw Error('Review expired. Review again.');
    const signed = await getAccountProvider().signTransactions([tx]);
    if (signed?.length !== 1) throw Error('Signing was cancelled.');
    checkTransaction(signed[0], spec, true);
    if (signed[0].nonce !== BigInt(account.nonce)) throw Error('Signed transaction counter changed. Review again.');
    const latest = await checks(review.address, review.cycle);
    if (latest.account.nonce !== account.nonce || JSON.stringify(latest.spec) !== JSON.stringify(spec)) throw Error('Wallet details changed. Review again.');
    context(review.address);
    // Persist a stop flag before transmission. A failed response must never trigger automatic resubmission.
    sessionStorage.setItem(PENDING, 'uncertain');
    const sent = await TransactionManager.getInstance().send(signed);
    const hash = sent?.[0]?.hash;
    if (!/^[a-f0-9]{64}$/.test(hash || '')) throw Error('Submission status is uncertain. Check wallet history.');
    sessionStorage.setItem(PENDING, hash);
    return hash;
  } finally { inFlight = false; }
}

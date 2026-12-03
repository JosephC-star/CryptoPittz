export const CONTRACT = 'erd1qqqqqqqqqqqqqpgqpltywqqq02hk6xlhwvxf9vxe4szg2hzk30aq87k5v0';
export const TOKEN = 'PITTZTEST-db8f43';
export const API = 'https://devnet-api.multiversx.com';
export const GATEWAY = 'https://devnet-gateway.multiversx.com';
export const EXPLORER = 'https://devnet-explorer.multiversx.com';
export const integerHex = value => {
  if (!/^[1-9]\d*$/.test(String(value)) || BigInt(value) > 18446744073709551615n) throw Error('Invalid cycle.');
  const hex = BigInt(value).toString(16);
  return hex.padStart(hex.length + hex.length % 2, '0');
};
export const decodeInteger = value => {
  const bytes = atob(value || '');
  return bytes ? BigInt('0x' + Array.from(bytes, c => c.charCodeAt(0).toString(16).padStart(2, '0')).join('')) : 0n;
};
export const formatTokens = value => {
  const n = BigInt(value), fraction = String(n % 1000000n).padStart(6, '0').replace(/0+$/, '');
  return String(n / 1000000n) + (fraction ? '.' + fraction : '');
};
export async function jsonRequest(url, options = {}) {
  const response = await fetch(url, {cache: 'no-store', signal: AbortSignal.timeout(20000), ...options});
  if (!response.ok) throw Error('Devnet is unavailable. Refresh later; check wallet history before retrying a submitted claim.');
  return response.json();
}
export async function queryContract(funcName, args, request = jsonRequest) {
  const result = await request(GATEWAY + '/vm-values/query', {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({scAddress: CONTRACT, funcName, args}),
  });
  if (result.code !== 'successful' || result.data?.data?.returnCode !== 'ok' || !Array.isArray(result.data.data.returnData)) throw Error('Unable to verify the reward contract.');
  return result.data.data.returnData;
}
export function claimStatus(state) {
  if (state.claimed) return 'claimed';
  if (state.closed || state.now >= state.deadline) return 'closed';
  if (state.paused) return 'paused';
  if (!state.sealed) return 'preparing';
  if (state.now < state.opens) return 'upcoming';
  if (state.allocation === null) return 'connect';
  return state.allocation > 0n ? 'claimable' : 'no-allocation';
}
export async function readCycle(cycle, walletHex, query = queryContract) {
  const c = integerHex(cycle);
  if (walletHex && !/^[a-f0-9]{64}$/.test(walletHex)) throw Error('Invalid wallet.');
  const fields = {opens: ['getOpens', [c]], deadline: ['getDeadline', [c]], budget: ['getBudget', [c]],
    sealed: ['isSealed', [c]], closed: ['isClosed', [c]], paused: ['isPaused', []], now: ['getDistributionTime', []],
    claimedTotal: ['getClaimedTotal', [c]], expired: ['getExpired', [c]], reserve: ['getReserve', []]};
  const entries = await Promise.all(Object.entries(fields).map(async ([name, [fn, args]]) => [name, decodeInteger((await query(fn, args))[0])]));
  const state = Object.fromEntries(entries);
  if (['sealed', 'closed', 'paused'].some(key => state[key] > 1n)) throw Error('Invalid cycle status.');
  const token = (await query('getRewardToken', []))[0];
  if (atob(token || '') !== TOKEN || state.budget <= 0n || state.opens <= 0n || state.deadline <= state.opens || state.claimedTotal + state.expired > state.budget) throw Error('Reward cycle configuration could not be verified.');
  state.allocation = null; state.claimed = false;
  if (walletHex) {
    const [allocation, claimed] = await Promise.all([query('getAllocation', [c, walletHex]), query('hasClaimed', [c, walletHex])]);
    state.allocation = decodeInteger(allocation[0]); state.claimed = decodeInteger(claimed[0]) === 1n;
    if (decodeInteger(claimed[0]) > 1n) throw Error('Invalid claim status.');
    if (state.allocation > state.budget) throw Error('Invalid wallet allocation.');
  }
  state.sealed = state.sealed === 1n; state.closed = state.closed === 1n; state.paused = state.paused === 1n;
  return {...state, status: claimStatus(state)};
}

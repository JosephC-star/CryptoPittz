export const CONTRACT = 'erd1qqqqqqqqqqqqqpgqpltywqqq02hk6xlhwvxf9vxe4szg2hzk30aq87k5v0';
export const EXPECTED_CODE_HASH = 'o577Ah49DBb/zVB6D3H/IGVwB6loRTg9egNJrjBuiI8=';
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
  if(typeof value!=='string'||! /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value))throw Error('Invalid contract integer.');
  const bytes = atob(value);if(btoa(bytes)!==value)throw Error('Noncanonical contract response.');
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
  single(result.data.data.returnData);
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
    claimedTotal: ['getClaimedTotal', [c]], expired: ['getExpired', [c]], reserve: ['getReserve', []], pausedSeconds: ['getPausedSeconds', []]};
  const entries = await Promise.all(Object.entries(fields).map(async ([name, [fn, args]]) => [name, decodeInteger(single(await query(fn, args)))]));
  const state = Object.fromEntries(entries);
  if (['sealed', 'closed', 'paused'].some(key => state[key] > 1n)) throw Error('Invalid cycle status.');
  const token = single(await query('getRewardToken', []));
  if (atob(token || '') !== TOKEN || state.budget <= 0n || state.opens <= 0n || state.deadline <= state.opens || state.claimedTotal + state.expired > state.budget) throw Error('Reward cycle configuration could not be verified.');
  state.allocation = null; state.claimed = false;
  if (walletHex) {
    const [allocation, claimed] = await Promise.all([query('getAllocation', [c, walletHex]), query('hasClaimed', [c, walletHex])]);
    state.allocation = decodeInteger(single(allocation)); state.claimed = decodeInteger(single(claimed)) === 1n;
    if (decodeInteger(claimed[0]) > 1n) throw Error('Invalid claim status.');
    if (state.allocation > state.budget) throw Error('Invalid wallet allocation.');
  }
  state.sealed = state.sealed === 1n; state.closed = state.closed === 1n; state.paused = state.paused === 1n;
  return {...state, status: claimStatus(state)};
}

// Creation history locates IDs; contract views remain authoritative for eligibility,
// publication state and the distribution clock. Never infer cycle ID from week.
export const PUBLISHER = 'erd1j5afnnskrvrme5j44u2drddw7tq9masxm0p3spt7dj4d8xac30aqsqh66n';
function single(result) {
  if (!Array.isArray(result) || result.length !== 1 || typeof result[0] !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(result[0])) throw Error('Incomplete contract response.');
  return result[0];
}
export async function discoverCycles(request = jsonRequest) {
  const cycles = new Map(), hashes = new Set();
  for (let page = 0; page < 10; page++) {
    const params = new URLSearchParams({sender:PUBLISHER, receiver:CONTRACT, function:'createCycle', status:'success', size:'100', from:String(page * 100), order:'desc'});
    const rows = await request(API + '/transactions?' + params);
    if (!Array.isArray(rows) || rows.length > 100) throw Error('Cycle history is unavailable.');
    for (const row of rows) {
      if (row.sender !== PUBLISHER || row.receiver !== CONTRACT || row.status !== 'success' || row.value !== '0' || !/^[a-f0-9]{64}$/.test(row.txHash || '') || hashes.has(row.txHash)) throw Error('Cycle history changed or contains an unexpected transaction. Refresh later.');
      hashes.add(row.txHash);
      if (typeof row.data !== 'string' || row.data.length > 2048) throw Error('Invalid cycle history payload.');
      const data = atob(single([row.data]));
      const match = /^createCycle@([a-f0-9]+)@([a-f0-9]+)@([a-f0-9]+)@([a-f0-9]{64})$/.exec(data);
      if (!match || match.slice(1,4).some(h => h.length % 2 || h.length > 16)) throw Error('Invalid cycle creation payload.');
      const cycle = String(BigInt('0x' + match[1])); integerHex(cycle);
      const opens = BigInt('0x' + match[2]), deadline = BigInt('0x' + match[3]);
      if (opens <= 0n || deadline <= opens || cycles.has(cycle)) throw Error('Ambiguous cycle creation history.');
      cycles.set(cycle,{cycle,opens,deadline,manifest:match[4]});
    }
    if (rows.length < 100) return [...cycles.values()];
  }
  throw Error('Cycle history exceeds the discovery limit; no partial selection is allowed.');
}
export function rankCycles(cycles, now) {
  const group = c => now >= c.opens && now < c.deadline ? 0 : now < c.opens ? 1 : 2;
  return [...cycles].sort((a,b) => {
    const difference = group(a) - group(b); if (difference) return difference;
    const av = group(a) === 0 ? a.deadline : a.opens, bv = group(b) === 0 ? b.deadline : b.opens;
    if (av === bv) return BigInt(a.cycle) < BigInt(b.cycle) ? -1 : 1;
    return av < bv ? (group(a) === 2 ? 1 : -1) : (group(a) === 2 ? -1 : 1);
  });
}
export async function readSelectedCycle(walletHex, {request = jsonRequest, query = queryContract} = {}) {
  const cycles = await discoverCycles(request);
  const now = decodeInteger(single(await query('getDistributionTime', [])));
  let previous = null;
  for (const candidate of rankCycles(cycles,now)) {
    const state = await readCycle(candidate.cycle,walletHex,query);
    const manifest = atob(single(await query('getManifest',[integerHex(candidate.cycle)])));
    const manifestHex = [...manifest].map(c=>c.charCodeAt(0).toString(16).padStart(2,'0')).join('');
    if (state.opens !== candidate.opens || state.deadline !== candidate.deadline || manifestHex !== candidate.manifest) throw Error('Cycle index and contract disagree. Refresh later.');
    if (!state.sealed) continue;
    if (!state.closed && state.now < state.deadline) return {...state,cycle:candidate.cycle};
    if (!previous) previous = {...state,cycle:candidate.cycle};
  }
  return previous;
}
export function calendarSeconds(state, distributionSeconds) {
  // While paused, the eventual wall-clock opening cannot be predicted.
  return state.paused ? null : BigInt(distributionSeconds) + state.pausedSeconds;
}

export async function checkClaimDeployment(request=jsonRequest){
  const [network,account,token]=await Promise.all([
    request(GATEWAY+'/network/config'),request(API+'/accounts/'+CONTRACT),request(API+'/tokens/'+TOKEN)
  ]);
  if(network.data?.config?.erd_chain_id!=='D'||account.address!==CONTRACT||account.ownerAddress!==PUBLISHER||account.codeHash!==EXPECTED_CODE_HASH||token.identifier!==TOKEN||token.decimals!==6)throw Error('The Devnet reward deployment could not be verified. Claims are unavailable.');
}

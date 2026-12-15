// Read-only Devnet reconciliation. Never signs, submits, or retries a transaction.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {buildReservePublicationPlan} from './build-reserve-publication-plan.mjs';
import {decodeAddress} from './prepare-devnet-claim.mjs';
const API = 'https://devnet-api.multiversx.com';
const GATEWAY = 'https://devnet-gateway.multiversx.com';
const hex = n => {const s = BigInt(n).toString(16); return s.padStart(s.length + s.length % 2, '0');};
const integer = bytes => bytes.length ? BigInt('0x' + bytes.toString('hex')).toString() : '0';
export function decodeView(data, type) {
  if (!Array.isArray(data) || data.length !== 1 || typeof data[0] !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data[0])) throw Error('Malformed VM result.');
  const b = Buffer.from(data[0], 'base64');
  if (b.toString('base64') !== data[0]) throw Error('Noncanonical VM result.');
  if (type === 'bool') {if (b.length > 1 || (b.length && b[0] !== 1)) throw Error('Invalid boolean.'); return b.length === 1;}
  if (type === 'hex32') {if (b.length !== 32) throw Error('Invalid 32-byte result.'); return b.toString('hex');}
  if (type === 'text') return b.toString('utf8');
  return integer(b);
}
export function reconcilePublication(manifest, state) {
  // Rebuild from the source manifest; never trust supplied transaction-plan JSON.
  const plan = buildReservePublicationPlan(manifest, {distributionNow: 0});
  const blocked = reason => ({status: 'blocked', reason, publicationReady: false, nextCall: null});
  const num = value => {if (typeof value !== 'string' || !/^(0|[1-9]\d*)$/.test(value)) throw Error('Missing or invalid state integer.'); return BigInt(value);};
  if (!Array.isArray(state.allocations) || state.allocations.length !== manifest.allocations.length) throw Error('Incomplete wallet state.');
  const now = num(state.now), budget = num(state.budget), allocated = num(state.allocated);
  if (typeof state.paused !== 'boolean' || typeof state.sealed !== 'boolean' || typeof state.closed !== 'boolean' || typeof state.canceled !== 'boolean') throw Error('Missing state flags.');
  if (state.paused) return blocked('Distribution is paused.');
  if (state.canceled || state.closed) return blocked('Cycle is canceled or closed; do not reuse its ID.');
  if (budget === 0n) {
    if (allocated !== 0n || state.sealed || state.allocations.some(a => num(a) !== 0n)) return blocked('Unknown cycle contains inconsistent state.');
    if (state.reserveFunded !== true || num(state.nextWeek) !== BigInt(manifest.scheduleWeek) || num(state.scheduledBudget) !== BigInt(manifest.budgetAtomic) || num(state.reserve) < BigInt(manifest.budgetAtomic) || num(state.nextOpens) > BigInt(manifest.opens) || now >= BigInt(manifest.opens)) return blocked('Schedule, reserve or opening precondition failed.');
    // stagedPittz has no public view: a fresh simulation is still mandatory.
    return {status: 'create-candidate', publicationReady: false, nextCall: plan.steps[0].call};
  }
  if (budget !== BigInt(manifest.budgetAtomic) || state.manifest !== plan.manifestSha256 || num(state.opens) !== BigInt(manifest.opens) || num(state.deadline) !== BigInt(manifest.deadline)) return blocked('Existing cycle does not match this manifest.');
  if (!Array.isArray(state.allocations) || state.allocations.length !== manifest.allocations.length) throw Error('Incomplete wallet state.');
  const rows = JSON.parse(plan.manifestCanonicalJson).allocations;
  let total = 0n, firstMissing = -1;
  for (let i = 0; i < rows.length; i++) {
    const actual = num(state.allocations[i]);
    if (actual === 0n) {if (firstMissing < 0) firstMissing = i;}
    else if (actual !== BigInt(rows[i].amountAtomic) || firstMissing >= 0) return blocked('Wallet allocations diverge from the planned batch prefix.');
    total += actual;
  }
  if (total !== allocated) return blocked('Aggregate includes missing or unexpected wallet allocations.');
  if (state.sealed) {
    if (firstMissing >= 0 || num(state.nextWeek) < BigInt(manifest.scheduleWeek) + 1n) return blocked('Sealed cycle failed allocation or schedule reconciliation.');
    return {status: now < BigInt(manifest.deadline) ? 'published' : 'settlement-review', publicationReady: false, nextCall: null};
  }
  if (num(state.nextWeek) !== BigInt(manifest.scheduleWeek) || now >= BigInt(manifest.opens)) return blocked('Unsealed cycle missed its publication window or schedule changed.');
  if (firstMissing >= 0 && firstMissing % 50 !== 0) return blocked('Partial batch found; investigate rather than resending.');
  const index = firstMissing < 0 ? plan.steps.length - 1 : 1 + firstMissing / 50;
  return {status: firstMissing < 0 ? 'seal-candidate' : 'batch-candidate', publicationReady: false, nextCall: plan.steps[index].call};
}
async function request(url, body) {
  const r = await fetch(url, {signal: AbortSignal.timeout(15000), ...(body ? {method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body)} : {})});
  if (!r.ok) throw Error('Devnet read failed: ' + r.status);
  return r.json();
}
export async function checkPublication(manifest, {expectedCodeHash, read = request, onProgress = () => {}, concurrency = 8} = {}) {
  const started=Date.now();let queries=0;
  if(!Number.isInteger(concurrency)||concurrency<1||concurrency>8)throw Error('Read concurrency must be between 1 and 8.');
  const progress=detail=>onProgress({...detail,queries,elapsedMs:Date.now()-started});
  async function parallel(items,fn){let next=0,failed=false;const out=new Array(items.length);const workers=Array.from({length:Math.min(concurrency,items.length)},async()=>{while(!failed){const i=next++;if(i>=items.length)return;try{out[i]=await fn(items[i],i);}catch(e){failed=true;throw e;}}});const results=await Promise.allSettled(workers),error=results.find(r=>r.status==='rejected');if(error)throw error.reason;return out;}
  buildReservePublicationPlan(manifest, {distributionNow: 0});
  if (typeof expectedCodeHash !== 'string' || !expectedCodeHash.length) throw Error('Independently verified deployed codeHash required.');
  const vm = async (funcName, args = [], type = 'integer') => {
    queries++;const r = await read(GATEWAY + '/vm-values/query', {scAddress: manifest.contract, funcName, args});
    if (r.code !== 'successful' || r.data?.data?.returnCode !== 'ok') throw Error('VM query failed: ' + funcName);
    return decodeView(r.data.data.returnData, type);
  };
  const identity = async () => {
    const [net,account,token]=await parallel([GATEWAY+'/network/config',API+'/accounts/'+manifest.contract,API+'/tokens/'+manifest.token],url=>{queries++;return read(url);});
    if (net.data?.config?.erd_chain_id !== 'D' || account.ownerAddress !== manifest.owner || account.codeHash !== expectedCodeHash || token.identifier !== manifest.token || token.decimals !== 6) throw Error('Network, owner, deployed code or token metadata mismatch.');
    if (await vm('getRewardToken', [], 'text') !== manifest.token || await vm('getTeamWallet', [], 'hex32') !== decodeAddress(manifest.team).toString('hex')) throw Error('Contract token or team mismatch.');
  };
  const c = hex(manifest.cycle), w = hex(manifest.scheduleWeek);
  const snapshot = async pass => {
    progress({stage:'contract',pass,completed:0,total:manifest.allocations.length});
    const s = {};
    const fields = [
      ['now','getDistributionTime',[]], ['paused','isPaused',[],'bool'], ['reserveFunded','isReserveFunded',[],'bool'],
      ['nextWeek','getNextWeek',[]], ['scheduledBudget','getScheduledBudget',[w]], ['reserve','getReserve',[]], ['nextOpens','getNextPittzOpens',[]],
      ['budget','getBudget',[c]], ['allocated','getAllocated',[c]], ['sealed','isSealed',[c],'bool'], ['closed','isClosed',[c],'bool'], ['canceled','isCanceled',[c],'bool'],
    ];
    await parallel(fields,async([key,name,args,type])=>{s[key]=await vm(name,args,type);});
    if (s.budget !== '0') {s.manifest = await vm('getManifest',[c],'hex32'); s.opens = await vm('getOpens',[c]); s.deadline = await vm('getDeadline',[c]);}
    // Bound independent read-only wallet queries while retaining manifest order.
    const rows=[...manifest.allocations].sort((a,b)=>a.wallet < b.wallet ? -1 : 1);
    let completed=0;
    s.allocations=await parallel(rows,async row=>{const value=await vm('getAllocation',[c,decodeAddress(row.wallet).toString('hex')]);progress({stage:'wallets',pass,completed:++completed,total:rows.length});return value;});
    return s;
  };
  progress({stage:'identity',completed:0,total:manifest.allocations.length});
  await identity(); const a = await snapshot(1); const b = await snapshot(2); await identity();
  const stable = s => JSON.stringify(Object.fromEntries(Object.keys(s).filter(k=>k!=='now').sort().map(k=>[k,s[k]])));
  if (stable(a) !== stable(b) || BigInt(b.now) < BigInt(a.now)) throw Error('State changed during reads; discard this report and read again.');
  return {mode:'read-only-devnet-publication-check', checkedAt: new Date().toISOString(), timing:{elapsedMs:Date.now()-started,queries,walletReads:manifest.allocations.length*2,concurrency}, state:b, ...reconcilePublication(manifest,b),
    caveats:['Reads are not an atomic snapshot or a signing authorization.', 'Eligibility, staged-cycle exclusivity, gas simulation, fresh nonce, pending receipts and final signing-time rechecks remain required.', 'No transaction was signed, submitted or retried.']};
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4) throw Error('Usage: node scripts/check-reserve-publication.mjs MANIFEST.json VERIFIED_CODE_HASH');
  console.log(JSON.stringify(await checkPublication(JSON.parse(await readFile(process.argv[2],'utf8')), {expectedCodeHash:process.argv[3]}),null,2));
}

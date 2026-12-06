import {useEffect, useRef, useState} from 'react';
import {useGetAccount} from '@multiversx/sdk-dapp/out/react/account/useGetAccount';
import WalletConnectModal from '../../components/WalletConnectModal.jsx';
import {loginWithWallet, hasWalletBridge, disconnectWallet} from '../../utils/connectWallet.js';
import {addressHex} from '../bonez-swap/transactions.js';
import {CONTRACT, EXPLORER, formatTokens, readSelectedCycle, calendarSeconds} from './model.js';
import {claimReceipt, pendingClaim, prepareClaim, submitClaim} from './transactions.js';

const messages = {
  claimed: 'Your allocation has already been claimed.', closed: 'This claim window has closed.',
  paused: 'Claims are temporarily paused.', preparing: 'Allocations are being prepared.',
  upcoming: 'Claims open at the time shown below.', connect: 'Connect your Devnet wallet to see your allocation.',
  claimable: 'Your allocation is ready to claim.', 'no-allocation': 'This wallet has no allocation in this test cycle.',
};
const when = (state, seconds) => calendarSeconds(state,seconds) === null ? 'Updates after distribution resumes' : new Date(Number(calendarSeconds(state,seconds)) * 1000).toLocaleString('en-US', {timeZone: 'America/Chicago', dateStyle: 'medium', timeStyle: 'short'}) + ' Central';

export default function ClaimsPage() {
  const account = useGetAccount(), anchor = useRef(null), lock = useRef(false);
  const [data, setState] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const state = data?.wallet === (account.address || '') ? data : null;
  const [overlay, setOverlay] = useState(false), [review, setReview] = useState(null), [tick, setTick] = useState(0);
  const [notice, setNotice] = useState(''), [pending, setPending] = useState(pendingClaim), [receipt, setReceipt] = useState('');
  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      return readSelectedCycle(account.address ? addressHex(account.address) : null);
    }).then(next => { if (active) {setState(next ? {...next, wallet: account.address || ''} : {empty:true,wallet:account.address || ''}); setError('');} }).catch(e => { if (active) {setState(null); setError(e.message);} });
    return () => {active = false;};
  }, [account.address, tick]);
  useEffect(() => {
    const timer = setInterval(() => {if (!lock.current) setTick(n => n + 1);}, 15000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!pending || pending === 'uncertain') return;
    let active = true, timer;
    async function check() {
      try {
        const result = await claimReceipt(pending);
        if (!active) return;
        if (result !== 'pending') {
          setReceipt(result); setTick(n => n + 1);
          setNotice(result === 'confirmed' ? 'Claim confirmed on Devnet. Your allocation is refreshing.' : 'The transaction failed. Review the receipt before trying again.');
          return;
        }
      } catch { /* A missing receipt must not be treated as a failed transaction. */ }
      if (active) timer = setTimeout(check, 6000);
    }
    check();
    return () => {active = false; clearTimeout(timer);};
  }, [pending]);
  const pendingBlocked = !!pending && (!receipt || pending === 'uncertain');
  const accountMatches = review?.address === account.address && review?.cycle === state?.cycle;
  async function run(action) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setNotice('');
    try { await action(); }
    catch (e) {setReview(null); setNotice(e.message); setPending(pendingClaim());}
    finally {lock.current = false; setBusy(false);}
  }
  const connect = () => run(async () => {
    setOverlay(!hasWalletBridge());
    try {await loginWithWallet(anchor.current); setReview(null);}
    finally {anchor.current?.replaceChildren(); setOverlay(false);}
  });
  const prepare = () => run(async () => {setReview(null); setNotice('Checking your allocation and simulating the claim…'); if (!state?.cycle) throw Error('No published cycle available.'); setReview(await prepareClaim(state.cycle)); setNotice('Review your claim, then approve in xPortal.');});
  const sign = () => run(async () => {
    if (!accountMatches) throw Error('Wallet changed. Review again.');
    setNotice('Approve the claim in xPortal.');
    const hash = await submitClaim(review);
    setReview(null); setReceipt(''); setPending(hash); setNotice('Claim submitted. Waiting for confirmation…');
  });
  return <main className="claims-shell">
    <header className="claims-heading"><a href="/">The PittzStop</a><span className="claims-network">Devnet · test tokens</span></header>
    <section className="claims-card" aria-labelledby="claims-title">
      <p className="claims-eyebrow">PITTZ WEEKLY REWARDS</p><h1 id="claims-title">Your weekly claim</h1>
      <p className="claims-muted">{state?.cycle ? `Rehearsal cycle ${state.cycle}.` : state?.empty ? 'No published cycle.' : 'Finding the published reward cycle.'} Uses PITTZTEST, with mock allocations.</p>
      <div className="claims-wallet">{account.address ? <><span title={account.address}>{account.address.slice(0,10)}…{account.address.slice(-7)}</span><button disabled={busy || pendingBlocked} onClick={() => run(async () => {await disconnectWallet(); setReview(null); setState(null);})}>Disconnect</button></> : <button disabled={busy} onClick={connect}>Connect xPortal</button>}</div>
      <div className="claims-amount"><span>{state?.claimed ? 'Claimed allocation' : 'Your allocation'}</span><strong>{state?.allocation == null || !state ? '—' : formatTokens(state.allocation)} <small>PITTZTEST</small></strong></div>
      {error ? <p role="alert">{error}</p> : <p>{state?.empty ? 'No sealed reward cycle has been published yet.' : state ? messages[state.status] : 'Loading the reward cycle…'}</p>}
      {state?.cycle && <dl className="claims-details"><div><dt>Opens</dt><dd>{when(state,state.opens)}</dd></div><div><dt>Deadline</dt><dd>{when(state,state.deadline)}</dd></div><div><dt>Cycle budget</dt><dd>{formatTokens(state.budget)} PITTZTEST</dd></div><div><dt>Claimed / sent to team</dt><dd>{formatTokens(state.claimedTotal)} / {formatTokens(state.expired)}</dd></div></dl>}
      {review && accountMatches ? <div className="claims-review"><h2>Review your claim</h2><p><strong>{formatTokens(review.amount)} PITTZTEST</strong> to your connected wallet.</p><p>Maximum network fee: {Number(BigInt(review.spec.gasLimit) * BigInt(review.spec.gasPrice)) / 1e18} test xEGLD.</p><button disabled={busy || pendingBlocked} onClick={sign}>Approve in xPortal</button><button className="claims-secondary" disabled={busy} onClick={() => setReview(null)}>Back</button></div> : <button className="claims-primary" disabled={busy || pendingBlocked || state?.status !== 'claimable'} onClick={prepare}>{busy ? 'Please wait…' : state?.claimed ? 'Already claimed' : 'Review claim'}</button>}
      <button className="claims-secondary" disabled={busy} onClick={() => {setReview(null); setState(null); setTick(n => n + 1);}}>Refresh status</button>
      <p role="status" aria-live="polite">{pending === 'uncertain' ? 'Submission status is uncertain. Check your wallet history before another attempt.' : notice}</p>
      {pending && pending !== 'uncertain' && <a href={EXPLORER + '/transactions/' + pending} target="_blank" rel="noreferrer">View claim receipt ↗</a>}
      <p className="claims-muted">After the deadline, unclaimed rewards are sent to the team wallet when the cycle is settled.</p>
      <a className="claims-contract" href={EXPLORER + '/accounts/' + CONTRACT} target="_blank" rel="noreferrer">View Devnet contract ↗</a>
    </section>
    <WalletConnectModal open={overlay} anchorRef={anchor} onClose={() => setOverlay(false)} />
  </main>;
}

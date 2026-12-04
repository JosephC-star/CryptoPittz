# Claim page integration (Devnet only)

The isolated `/claims-devnet.html` entry reads the weekly contract
`erd1qqqqqqqqqqqqqpgqpltywqqq02hk6xlhwvxf9vxe4szg2hzk30aq87k5v0`,
using only `PITTZTEST-db8f43` and chain `D`. Cycle selection is automatic. Cycle 2 is closed.
Its completed rehearsal claimed 60, settled 40 to the team and retained 50 reserve.
These mock allocations make no assertion about NFT eligibility.

Build the extra entry with `VITE_CLAIMS_DEVNET=true npm run build`, or run
`VITE_CLAIMS_DEVNET=true npm run dev`. Netlify deploy previews include the entry.
Ordinary production builds omit it. It is unlinked from the normal site and has
noindex metadata. Mainnet pages and their initialization remain unchanged.
SDK storage uses a separate prefix. WalletConnect still uses the SDK provider;
the storage separation does not create a separate xPortal account.

The page discovers successful owner-to-contract `createCycle` transactions from
the Devnet index, paginating 100 entries at a time with a 1,000-entry limit. It
validates sender/receiver, value, transaction identity and encoded metadata, then
checks contract timing, manifest and sealed status. It prefers an open sealed
cycle, then the nearest upcoming sealed cycle, then the latest sealed past cycle.
Unsealed/canceled cycles are skipped. Missing, inconsistent, duplicate, truncated
or unavailable history stops selection; no stale build-time cycle is substituted.
An indexer lag may delay discovery. Changing the contract owner requires updating
the fixed reviewed publisher address. This bounded index discovery is not an
on-chain latest-cycle view or an authenticated complete-history proof.

`VITE_PITTZ_CLAIM_CYCLE` is no longer used. No URL parameter can substitute a
contract, token, network, recipient, cycle or claim amount. Reviews and claim
transactions remain bound to the cycle displayed when the review was created.
The page reads allocations and timing from the contract, including its paused
distribution clock. It does not compute or publish weekly allocations.

Signing requires a user review and a fresh successful cost simulation. Wallet,
network, allocation, claim window, protection settings, signed payload and nonce
are rechecked. Pending/uncertain submission is retained across reloads; tracking
failure does not resend. The page provides a receipt link and status refresh.
Contract execution remains authoritative if a deadline passes during signing.

Remaining: browser acceptance of this entry and mobile wallet connection; a
future approved Devnet cycle to exercise the positive page-signing path; final
eligibility/publication pipeline and production reward schedule. The existing
manual-wallet rehearsal does not establish page-signing acceptance. No Mainnet
contract, real BONEZ, production release or new reward cycle is authorized here.

Calendar display adds completed pause seconds to the contract's distribution
clock. While paused it withholds future wall-clock dates until resume; elapsed
pause time is not mistaken for a permanent calendar date. Signing still uses
actual contract time and rechecks the exact reviewed cycle.

Live read-only verification after the local publishing rehearsal discovered sealed
cycle 3 automatically: budget 50 PITTZTEST, no claims, no remaining free reserve,
and opening/deadline Dec 10, 2026 at 10:59:21/11:19:21 America/Chicago while
unpaused. These short mock claim times are a Devnet fixture, not the approved
production weekly window. No new cycle or transaction was created by this update.

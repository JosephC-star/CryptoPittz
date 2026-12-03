# Claim page integration (Devnet only)

The isolated `/claims-devnet.html` entry reads the weekly contract
`erd1qqqqqqqqqqqqqpgqpltywqqq02hk6xlhwvxf9vxe4szg2hzk30aq87k5v0`,
using only `PITTZTEST-db8f43` and chain `D`. Cycle 2 is the default and is closed.
Its completed rehearsal claimed 60, settled 40 to the team and retained 50 reserve.
These mock allocations make no assertion about NFT eligibility.

Build the extra entry with `VITE_CLAIMS_DEVNET=true npm run build`, or run
`VITE_CLAIMS_DEVNET=true npm run dev`. Netlify deploy previews include the entry.
Ordinary production builds omit it. It is unlinked from the normal site and has
noindex metadata. Mainnet pages and their initialization remain unchanged.
SDK storage uses a separate prefix. WalletConnect still uses the SDK provider;
the storage separation does not create a separate xPortal account.

`VITE_PITTZ_CLAIM_CYCLE` selects a positive uint64 cycle at build time. No URL
parameter can substitute a contract, token, network, recipient or claim amount.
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

# Read-only Devnet publication reconciliation

Run `node scripts/check-reserve-publication.mjs MANIFEST.json VERIFIED_CODE_HASH`.
Obtain the exact deployed account `codeHash` independently from a deployment
record checked against the reviewed artifact. Do not substitute the WASM SHA256
or automatically trust whichever code hash the current API returns.

This checks the fixed Devnet gateway/API, chain D, owner, pinned code hash,
six-decimal test token and fixed team. It rebuilds the unsigned plan from the
manifest rather than accepting editable transaction-plan JSON. VM response
errors, missing results and malformed values stop the read.

Two complete sequential reads must agree on schedule, reserve, cycle and every
planned wallet allocation. The distribution clock may advance, but not reverse.
Identity is checked before and after. This catches observed changes; it is not
an atomic/finalized snapshot and cannot prevent a change immediately afterward.
API errors and inconsistent reads require a new read, never a transaction retry.

Reports distinguish create, next whole allocation batch, seal, published,
settlement review and blocked states. Exact amounts and allocated total must
agree with the sorted manifest prefix. A partial batch, unexpected aggregate,
wrong manifest, canceled/reused ID or late unsealed cycle blocks continuation.
A sealed cycle never produces another publishing call. Settlement remains a
separate review: this checker does not assert transfer/receipt reconciliation.

Candidate calls remain `publicationReady:false`. They are not approval to sign:
actual ownership/listing evidence, policy approval, staged-cycle exclusivity,
account funding, gas simulation, nonce and pending-transaction receipts must be
checked immediately before signing. The contract currently has no public
staged-cycle view; simulation is necessary to detect another staged cycle.
No executor, signer, automatic retry or receipt journal is implemented here.

Offline validation:

```sh
node --test tests/reserve-publication-check.test.mjs \
  tests/reserve-publication-plan.test.mjs scripts/test-devnet-claim.mjs
```

Tests include full read-adapter mocks, API/VM identity failures and changing
state. These are not evidence of a new live Devnet publication or end-to-end
resumption of submitted transactions. No real BONEZ or Mainnet is supported.

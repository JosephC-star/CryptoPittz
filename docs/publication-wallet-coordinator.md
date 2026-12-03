# Devnet wallet submission coordinator

The new `scripts/submit-reserve-publication.mjs` connects the Node state checker
and disk receipt journal to an injected wallet adapter. A matching browser SDK
adapter is in `src/features/pittz-publisher/wallet.js` and reuses the site's
xPortal signing methods. Neither module auto-runs or adds a production page.

## Implemented sequence

1. Reject an unresolved attempt and read the next planned contract step.
2. Ask the adapter to review a fresh nonce, wallet, guardian, fee cap and simulation.
3. Recheck contract state and wallet, then fsync a prepared attempt before signing.
4. Obtain and validate one signed transaction. Recheck contract state, nonce,
   wallet protection and simulation after signing.
5. Send once and save the returned hash. An exception, missing hash, canceled
   signing or failed write leaves a stop record rather than offering a retry.
6. Separately fetch a gateway receipt, bind it to the exact call and prepared
   nonce, reject smart-contract errors, and reconcile advanced contract state.

The browser adapter allows only zero-value Devnet create/add/seal calls to its
configured contract from its configured owner. Its gas cap is configurable up to
60 million plus guardian overhead; this is a maximum fee cap, not a gas estimate.
The gateway cost check must succeed within it. The adapter checks signed payload,
nonce and guardian signatures. Publication manifest/evidence checks remain the
coordinator's responsibility, not the wallet adapter's.

## Runtime boundary still to connect

Node holds the local durable journal; xPortal SDK signing runs in the browser.
They cannot directly import each other. The coordinator accepts an explicit
adapter/transport but **no browser-to-Node transport, operator screen or server
is installed by this change**. Production and preview claim pages are unchanged.
A transport must preserve review handles in the browser, restrict the owner,
origin and session, and make journal acknowledgement mandatory before signing.
Do not expose signing control through an unauthenticated localhost endpoint.

Once that connection exists, the operator must explicitly initiate each reviewed
step. No private key or automatic signer is introduced. This implementation does
not assert eligibility/policy approval or authorize a Mainnet publication.

The receipt reader uses the fixed Devnet gateway transaction endpoint with
results. Receipt status plus state reconciliation is operational evidence, not
an independently verified consensus/finality proof. Never retry on a 404,
network failure or incomplete response. Receipt API shape and browser signing
still require a controlled live Devnet acceptance check when transport is ready.
Settlement transfers and finality/receipt handling for other operations remain
outside this publishing coordinator.

## Validation

```sh
node --test tests/publication-submission.test.mjs \
  tests/publication-receipt-journal.test.mjs \
  tests/reserve-publication-check.test.mjs \
  tests/reserve-publication-plan.test.mjs scripts/test-devnet-claim.mjs
```

These tests use an injected wallet simulator with actual local journal files.
They verify journal-before-sign ordering, failed disk writes, signing rejection,
changed signed payload validation, state changes while signing, lost responses,
wrong receipt nonce and success without advanced state. They do not prove live
SDK/browser transport or xPortal acceptance. Browser adapter syntax is checked;
its live wallet behavior is not yet exercised by these tests.

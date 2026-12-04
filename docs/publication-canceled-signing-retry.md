# Explicit recovery after canceled signing

An interrupted signature leaves an active journal attempt because the attempt
was saved before opening the wallet. The first local operator had no direct way
to recover this cancellation; its guard correctly blocked a new preparation.

The new **Review same-nonce retry** button preserves the original attempt. It is
an explicit operator action, never an automatic retry. It may review only the
exact planned call with the original prepared nonce. Both Devnet API and gateway
must agree that this is still the owner's next nonce, and the live contract
identity and allocations must still select exactly that publishing step.

## Current rehearsal

Cycle 3 creation at nonce 51 was confirmed and journal-reconciled:
`640fca9a52887ada3bd022ce7b5f910fcce933f0f5b2f2d7561264dbf599abac`.
The following allocation step was prepared at nonce 52; the user reported the
request did not appear in xPortal and canceled it. Later history still showed
creation as latest, and gateway next nonce 52. History absence by itself did not
clear the attempt.

## Local recovery procedure

1. Dismiss/cancel outstanding xPortal requests, including those from old tabs.
2. Stop the local server with Ctrl+C, pull the development branch and rebuild
   with `npx vite build --config vite.publisher.config.js`. Preserve the same
   journal file; do not delete browser stop flags or edit the journal.
3. Restart with the same manifest, journal and pinned code hash. Open the newly
   printed private session URL in Chrome. Use **Reconnect xPortal** to end the
   old provider session and reconnect the configured Devnet owner.
4. Click **Review same-nonce retry**. For this attempt, the review must still be
   `addAllocations` at nonce 52 with the same mock 30/20 PITTZTEST allocation.
5. Explicitly approve only that reviewed step. Reconcile its receipt once it is
   submitted. Do not click repeatedly if the wallet or network response is lost.

The journal appends a `retry-same-nonce` audit event before another signature.
It does not clear or complete the original attempt. Normal wallet review,
Guardian/payload validation, simulation, nonce and post-sign state checks still
apply. Before each send grant, the backend repeats same-nonce preflight. It never
silently changes the retry to nonce 53 or advances to another step. If an older
copy wins the nonce race, inspect/recover that transaction's receipt instead.

Known hashes, unknown prepared nonce, disagreements, query failures, state
changes and an advanced account nonce all block retry. No gas replacement or
private-key signer is introduced. This mechanism is for the existing local
single-operator Devnet workflow. Independently verified finality and production
operating policy remain separate; it is not a general-purpose replacement-tx API.

Repeated **Reconcile submitted step** on an idle journal now reports nothing
pending instead of implying a previously completed transaction lost its hash.

Validation: 42 automated checks pass, including actual HTTP bridge tests with a
simulated wallet, canceled-signing recovery without journal deletion, exact
nonce enforcement and refusal after state/nonce advancement. The operator build
passes. Live xPortal cancellation/retry acceptance remains to be performed.

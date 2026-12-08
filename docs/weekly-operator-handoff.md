# Weekly review to local Devnet publisher

This connects the source-qualified allocation review to the existing local Devnet publication workflow. No live rewards, schedule change, funding, wallet connection, signing, merge or deployment is performed by building a package.

## Review package

`build-weekly-operator-review.mjs` rebuilds allocations from the complete evidence, reference inventory and illustrative scenario. It requires the selected `official-index-OOX-XOXNO-v1` profile, rejects unknown/secret-bearing fields, incomplete eligibility, invalid recipients and unreconciled amounts, and retains the source references and draft production blockers. It does not trust a supplied amount report or transaction-plan JSON.

Without explicit test-cycle configuration, the result is `needs-devnet-configuration` and contains **no publication manifest**. It does not invent a launch date, test window or cycle number. The actual retained v1 dataset produces 833 positive-recipient wallets and an estimated 17 allocation batches, plus create/seal: **19 publication transactions** under the current 50-wallet contract batching. Each needs separate wallet approval. Unclaimed settlement is separate.

```sh
node scripts/build-weekly-operator-review.mjs EVIDENCE.json INVENTORY.json SCENARIO.json NEW_OUTPUT
node scripts/render-weekly-operator-review.mjs NEW_OUTPUT/operator-review.json > operator-review.html
```

The standalone HTML is a read-only preview, not an interactive publisher. It includes wallet search, test amounts, source limits, production blockers and the exact package digest. The illustrative 50-unit scenario is not an approved BONEZ budget.

## Explicit Devnet configuration

A configured package additionally needs schemaVersion 1, mode `devnet-weekly-operator-config`, chainID `D`, the existing Devnet contract/test token/decimals/owner/fixed team, explicit cycle and schedule week, future opens/deadline relative to the supplied distribution clock, and the independently checked deployed 32-byte base64 code hash. Unknown fields, Mainnet, real tokens, malformed hashes and invalid windows are rejected. Configuration is an input, not discovered or guessed by the builder.

```sh
node scripts/build-weekly-operator-review.mjs EVIDENCE.json INVENTORY.json SCENARIO.json \
  NEW_CONFIGURED_OUTPUT DEVNET_CONFIG.json
npx vite build --config vite.publisher.config.js
node scripts/publication-bridge-server.mjs NEW_CONFIGURED_OUTPUT/devnet-manifest.json \
  PRIVATE_RUNTIME/journal.jsonl VERIFIED_CODE_HASH dist-publisher 4317 \
  NEW_CONFIGURED_OUTPUT/operator-review.json
```

The parent directory for the journal must already exist and stay outside served assets. Keep the private local session URL private. Do not reuse an already-created cycle or assume a schedule week/reserve is available: live checks still enforce these conditions. This change does not stage or fund a new cycle automatically.

## Exact-package acknowledgement

New manifests use `operator-reviewed-evidence` and require their matching package. The server reconstructs and validates the full package, manifest, deployment hash and digest before opening. It adds:

- `operator-review`: read-only wallet amounts, scope, totals, transaction count and digest.
- `acknowledge-allocations`: exact digest plus explicit test-token acknowledgement.
- A gate on transaction review, retries, nonce preparation and send grants until acknowledgement.

The publisher UI displays the allocation review before transaction preparation and requires a checkbox acknowledging Devnet-only test amounts. It then uses the existing owner-only wallet flow, gas simulation, fresh nonce, per-step journal preparation, explicit signature and one-time send grant. Acknowledging a package is **not** wallet approval of its transactions.

Acknowledgement lasts only for the current local server session. A restart requires it again. The disk transaction journal remains durable. Receipt attachment and reconciliation remain available before acknowledgement so an existing uncertain attempt is not stranded or accidentally repeated. The direct submission coordinator enforces the same package acknowledgement, rather than providing a second path around the UI gate.

Legacy manually prepared mock/replayed Devnet rehearsal manifests keep their existing behavior. Generated weekly manifests use the new source kind; they cannot start without the matching package. No Mainnet path is introduced.

## Wallet-state reconciliation

The read-only state checker now queries at most four wallet allocations concurrently, keeping manifest order. Both complete state snapshots and the before/after identity checks remain mandatory. A failed read stops new work and waits for outstanding reads to finish before returning the error. This does not turn non-atomic reads into an atomic snapshot. Full 833-wallet live preflight performance and fees have not been benchmarked by this change; tests use injected local responses.

## Boundaries and remaining work

The current dataset's real handoff stays unconfigured. The source scope is selected, but production weights, token units, weekly budgets, cutoff convention and launch date remain separate. Existing batch-count and receipt-journal rules remain in force. No test dates or live token amounts are selected here.

The publisher now has separate owner-initiated Devnet settlement controls; see [devnet-settlement-controls.md](devnet-settlement-controls.md). Settlement uses the contract's actual distribution clock, actual unclaimed amount and fixed team recipient, with a separate durable journal and receipt/transfer review. It never automatically signs or transfers rewards.

Validation covers package tampering, unsupported sources, Mainnet/real-token rejection, missing acknowledgement before wallet work, exact digest/deployment binding, one send after explicit acknowledgement, session restart with receipt recovery, and bounded ordered wallet reads with failure draining. Existing uncertain-signature, same-nonce retry, journal-integrity and legacy publication tests remain passing. The local publisher build succeeds; its existing SDK bundle-size warning remains.

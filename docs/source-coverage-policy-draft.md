# Rewards source coverage: review and proposed v1 policy

**Draft for review, not active production policy.** No payout, rule change, launch date or publication is authorized by this document.

## Confirmed result

The combined offline review revalidates the complete original ownership capture and recovery, all starting and exact proposal-cutoff holdings, raw indexed event controls, buffered transfer counts, and both canonical marketplace collection views. Every source is bound to the saved ownership/window manifests. Marketplace responses must match their fixed read-only request identities and exact cutoff block/root.

Of 6,705 Pittz, **191 are confirmed contract-held exclusions**. OOX accounts for 47 and XOXNO for 100. The other 44 sit in three other contracts, and are excluded without identifying their business purpose. A marketplace-specific decoder is not needed to apply the universal contract-custody exclusion.

The remaining **6,514 wallet-held NFTs remain blocked**, rather than being labeled eligible or globally unlisted. Their absence from the canonical custody sets establishes only that limited observation. The public transfer and raw-event indexes agree on zero movements in the reviewed interval, while independent complete history remains unestablished.

## Proposed practical v1 policy

Use the official public MultiversX historical state and indexed history as the declared operational sources, with retained raw responses, exact window/block/root checks, count reconciliation, positive/negative filter controls and blocked results on missing or inconsistent data. State explicitly that different API/index query paths can share upstream data and are not independent consensus proofs. This would be an operational assurance policy, not a newly proven property of the existing data.

Define snapshot membership using the last shard headers proposed at or before the scheduled cutoff, after their execution roots are confirmed. The capture can finish later without changing the selected headers. Do not describe this as all effects being globally visible at the cutoff instant. The current starting/cutoff headers share corresponding rounds across all three shards; future runs still need explicit per-shard boundary resolution.

Keep every contract-held NFT excluded, regardless of venue. OOX and XOXNO are the specifically reconciled marketplace custody scopes. Before calling wallet-held NFTs eligible, define whether “listed” includes any noncustodial/off-chain listing outside those supported scopes. This draft does not silently narrow the owners' existing rule or assert universal coverage.

If independently complete chain history or universal off-chain listing detection remains mandatory, the current sources do not satisfy it. More repeats of this quiet-window rehearsal will not supply those properties; a suitable additional source or infrastructure and a bounded market definition are needed. Do not invent another arbitrary 48-hour wait as a substitute.

No reward rates or allocation weights are changed here. Production schedule, starting date, token units and final reward policy remain subject to their existing separate confirmation.

## Software changes

`review-pittz-source-coverage.py` performs the combined offline source review, classifies all NFTs, and produces a reference inventory and unverified eligibility input carrying an explicit read-only source-coverage marker. It never makes new network calls. Copies of holdings journals are used for replay so the original evidence remains untouched.

`claim-only-eligibility.mjs` recognizes that marker and withholds the entire eligible set. The allocation review therefore produces no NFT amounts, wallet amounts or totals. Editing readiness booleans or marking individual NFT histories verified does not turn a read-only coverage review into a certification. Existing standalone synthetic rehearsal inputs retain their prior behavior; no production publication path is added.

`render-pittz-coverage.py` produces a standalone searchable owner-facing report with 25 NFTs per page, decision filters, contract exclusions and the remaining questions. It has no external requests, wallet access or signing controls.

## Reproduce

```sh
python scripts/review-pittz-source-coverage.py ownership/capture ownership/recovery \
  historical-checkpoint cutoff-checkpoint oox/query xoxno/query NEW_OUTPUT
python scripts/render-pittz-coverage.py NEW_OUTPUT/coverage.json NEW_OUTPUT/report.html
node scripts/claim-only-eligibility.mjs NEW_OUTPUT/eligibility-input.json NEW_OUTPUT/inventory.json
# Expected: blocked, exit status 1, no eligible rows.
python -m unittest discover -s tests -p 'test_*.py'
node --test tests/claim-only-eligibility.test.mjs tests/allocation-review.test.mjs
```

The historical checkpoint must contain its complete `holdings/` responses and `transfer-index/`; the cutoff checkpoint must contain `cutoff-holdings/`, `raw-events/` and `window/`. Preserve the complete original ownership capture and recovery separately. Saved summary JSON alone is not a substitute for raw sources.

Tests cover unknown-contract exclusion, canonical auction/custody mismatches, duplicate/unknown identities, invalid owner checksums, unknown coverage formats, false readiness flags and suppression of every monetary output. The real 6,705-NFT bridge also returned `blocked-evidence` with no monetary fields. No Mainnet writes, merges or production deployment occur.

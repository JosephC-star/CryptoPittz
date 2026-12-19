# Read-only allocation report and collector review

`build-allocation-review.mjs` bridges the existing 48-hour eligibility replay and
integer allocation model into one per-NFT/per-wallet report. It never calls a
network, emits publishing transactions, chooses a launch date, or generates an
emission schedule. It always sets publicationReady and eligibilityVerified false.

```sh
node scripts/build-allocation-review.mjs EVIDENCE.json INVENTORY.json \
  examples/allocation-review/scenario.json > allocation-review.json
node scripts/render-allocation-review.mjs allocation-review.json > allocation-review.html
node --test tests/allocation-review.test.mjs tests/claim-only-eligibility.test.mjs \
  tests/practice-staking-payout.test.mjs tests/in-wallet-staking-preview.test.mjs
```

The example budget is explicitly illustrative: 50,000,000 six-decimal atoms,
representing 50 illustrative units. It is neither a scheduled production BONEZ
amount nor authorization to spend the Devnet reserve. Draft tier weights and an
eligible-only denominator are displayed as assumptions, not owner approval.

Missing/inconsistent evidence or invalid wallet addresses withhold all monetary
outputs. Complete provisional replay produces per-NFT reasons and draft amounts,
aggregated wallet exclusions/totals, exact conservation checks and source hashes.
Zero-eligible input retains the entire budget as unallocated and blocks instead
of fabricating a team recipient. Eligible wallets rounded to zero remain visible.
The HTML has local search/filter/pagination, no remote resources, no wallet access
and no outbound connections. Its embedded text is escaped before script parsing.

## Recovered historical execution

Source: Pittz-Eligibility-Replay-Evidence-2026-12-02.zip,
Library ID libfile_32344dea26588191852cda907de93c3e.
Exact original evidence SHA256:
73ef05344ede412462f510a5a7c4c634085f64e920c59220b3f0ad0af7bbb7ee.
Inventory SHA256:
926c0c715de55bd6b1e710abdc57be8ef710ed19dfb00c815983479d20e22b52.
The restored files matched both checkpoint digests.

Cutoff: 2026-11-08T17:23:11Z (historical replay, not a Wednesday production cycle).
All 6,705 identities matched the reference. Provisional replay counted 6,478
candidate-eligible, 164 listed, 61 other contract-held and 2 held under 48 hours.
829 wallets appear in the report; 823 have candidate-eligible NFTs and positive
draft amounts. NFT/wallet totals both equal 50,000,000 illustrative atoms with
zero unallocated. This does not certify historical listing absence or current
eligibility. No new on-chain transaction or waiting-period rehearsal was needed.

## Existing code and missing data connections

| Input | Existing reusable work | Missing collector work |
| --- | --- | --- |
| Inventory and embedded ranks | `audit-staking-ranks.py`, full identity/rank comparison | Repeatable capture with source bytes/hashes and stable reference inventory version |
| Starting custody | Normalized anchor state in replay | Verified state at the 48-hour window start, via historical state or a bounded prospective capture |
| Token movements | Transfer page/count audit; parent and result-log nonce decoding | Repeatable complete range collection, execution ordering, cross-shard deduplication and finality evidence |
| Listing status | OOX/XOXNO event readers and exclusions | Historical starting listings, recognized open/close/expiry events and explicit coverage of supported venues |
| Cutoff state | Continuity replay through the exact cutoff | Independent final owner/listing reconciliation against the retained raw captures |
| Reward policy | Draft tiers, Vice 6/5, integer residual conservation | Approved tier weights/denominator, exact units, weekly budget table and launch date |
| Publishing input | Separate unsigned reserve publication planner | Gate that accepts approved policy and reconciled evidence; this draft report cannot bypass it |

Current owner/listing endpoints are not historical cutoff proof. Matching indexed
page counts is not independent chain completeness. An empty listing reader result
must not be treated as a verified absence of listings. Supplied verification flags
are not a substitute for retained raw data and reconciliation.

The next data milestone is a repeatable capture/reconciliation package for one
bounded ownership window, producing the replay's existing normalized schema and
an explicit coverage ledger. Unsupported venues or incomplete anchors block that
package. A new live 48-hour interval may be required to validate a prospective
collector if historical coverage cannot be established, but not to test this
report adapter. The current historical report is a development artifact only.

Validation: 27 targeted tests pass (20 existing and seven new), covering totals,
Vice weighting, deterministic residuals, missing evidence, bad addresses,
zero-eligible handling, strict scenario units, and HTML text escaping. There is
no production readiness claim or live collector completion in this change.

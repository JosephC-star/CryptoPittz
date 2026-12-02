# Claim-only eligibility review — December 2, 2026

This development branch adds an offline eligibility review, based on the earlier
preview's custody replay. No UI, live-site, LP or signing changes are made.
The old preview branch remains a historical dependency, not a production candidate.
The owner has since confirmed weekly payouts over 6.3 years. See
`claim-only-weekly-policy.md` for the separate revised Devnet contract source and
the superseded biweekly notes. That source change does not modify the deployment.

## Run

```sh
node --test tests/in-wallet-staking-preview.test.mjs tests/practice-staking-payout.test.mjs tests/claim-only-eligibility.test.mjs
node scripts/claim-only-eligibility.mjs EVIDENCE.json INVENTORY.json
```

The inventory is an array of `{collection, nonce, rank}`. Evidence has an explicit
timezone-qualified `cutoff` and the original normalized `nfts` schema documented
in `in-wallet-staking-preview.md`. Use embedded project ranks, not explorer display
ranks. A reference inventory must contain all 5,310 Original and 1,395 Vice NFTs.
Matching counts alone are insufficient: every identity and rank is compared.

The new entry point does not invoke the historical weekly schedule or allocate
token amounts. It always reports `publicationReady: false`. Supplied `verified`
flags are inputs, not independent certification of the collection pipeline. A
missing, substituted, mismatched or unresolved record blocks the entire eligible
set. Duplicates and malformed configuration are errors.

## Recovered November 6–8 evidence

The baseline capture ended November 6 at 17:23:11 UTC. The follow-up cutoff was
November 8 at 17:23:11 UTC, exactly 48 elapsed hours later. Offline replay found:

| Recorded result | NFTs |
| --- | ---: |
| Candidate eligible | 6,478 |
| Listed | 164 |
| Other contract custody | 61 |
| Returned to wallet less than 48 hours earlier | 2 |
| Total | 6,705 |

These are conditional historical results, not new production entitlements. All
6,705 identities and embedded ranks matched a read-only inventory capture made
December 2. That comparison does not prove metadata immutability in the past.

The historical public transfer index was captured again: three indexed rows and
two parent transactions per collection. Decoded token events touch only Original
nonce `1a4b` and Vice nonce `02f3`. All four saved movements match the raw parent
and destination execution logs at the legacy evidence's second precision. No
missing parent transaction remained. Count/page agreement is index reconciliation,
not an independent proof of chain completeness. Raw captures and their hashes are
saved in the separate eligibility evidence checkpoint.

## Validation

20 tests pass: 7 existing regression tests and 13 new claim-only checks. New
coverage includes exact 48-hour ownership, a one-millisecond short hold, away/back
transfers, escrow return, snapshot versus later transfer/listing, contract custody,
delisting without custody change, missing or inconsistent evidence, substituted
IDs/ranks, duplicate IDs, timezone ambiguity, ordering and anchor boundaries.
Vice weighting and integer residual conservation are also checked against the
historical allocation model. Passing its weighting tests does not approve the
model's draft tier weights or weekly emission schedule for production.

## Remaining gates

1. Recover or validate final historical owner/listing state, venue coverage and
   independent event completeness. The original baseline is provisional.
2. Replay the later November 8–10 rehearsal if its complete follow-up can be
   recovered; it is a different interval and should not be conflated with this one.
3. Generate the final weekly budget table after the launch date and exact calendar
   end convention are settled, and reconcile exact tier weights and token units.
   Weekly payouts over 6.3 years are now owner-confirmed; the old draft weekly
   model's remaining assumptions are not automatically approved by that correction.
4. Feed verified eligibility into a reviewed allocation/publication adapter and
   isolated claim-page integration. Preserve 33m funding, Vice20%, 48-hour holding,
   snapshot-owner entitlement and fixed-team unclaimed settlement; omit LP work.

Historical replay permits development without a new 48-hour wait. A fresh live
collection is needed if old coverage cannot be established or the updated
collector needs operational validation. No production-readiness claim is made.

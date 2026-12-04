# Unsigned reserve publication planner

This is an offline Devnet preparation tool. It does not collect ownership data,
approve eligibility, read contract state, simulate gas, request signatures or send
transactions. It adds the missing reserve-aware call-planning bridge without
creating another live test cycle. Mainnet and real BONEZ inputs are rejected.

## Reproduce the mock example

```sh
node scripts/build-reserve-publication-plan.mjs \
  examples/claim-publication/manifest.json 1796920161 > /tmp/publication-plan.json
node --test tests/reserve-publication-plan.test.mjs
```

The example allocates 50 PITTZTEST as 30/20 to two test wallets, matching the
remaining second schedule budget. Cycle ID3 and schedule week2 are separate:
canceling an unsealed cycle consumes an ID but does not advance the schedule.
The example uses fixed future test times solely for reproducibility. It does not
authorize publication or require waiting until those times to develop this tool.

## Input and commitment

The schema requires chain `D`, a six-decimal PITTZTEST identifier, checksum-valid
contract/owner/team addresses, positive decimal-string cycle/schedule identifiers,
integer Unix opening/deadline seconds, a decimal-string atomic budget, a source
reference and positive per-wallet atomic amounts. Unknown fields are rejected.
Amounts must sum to the budget, no wallet can appear twice, and contract wallets
cannot receive holder allocations. Empty snapshots require separate policy and
are rejected rather than assigned a fabricated recipient.

The `distributionNow` argument is explicit. For actual execution, obtain it from
`getDistributionTime`, not an assumed browser wall clock after pauses. All plan
times use the contract's distribution clock. The planner checks future opening
and the contract's maximum six-day-plus-one-hour window.

Wallets are sorted and manifest fields have a fixed serialization order. Hash the
UTF-8 bytes of `manifestCanonicalJson` exactly, without an appended newline, to
reproduce `manifestSha256`. `createCycle` commits that hash. The referenced source
hash should match retained source bytes; the planner cannot independently verify
it. Mock references and supplied verification claims are not real eligibility
certification. Output always retains `publicationReady:false` and
`eligibilityVerified:false`.

## Prepared calls

1. Zero-value `createCycle`, using a previously funded schedule/reserve.
2. Zero-value `addAllocations` calls, at most 50 distinct wallets per batch.
3. Zero-value `sealCycle`, after every planned allocation and total are verified.
4. A separate zero-value `expireCycle` call, available only after the deadline.

No funding transfer is attached to `createCycle`. Schedule creation and one-time
`fundReserve` are intentionally outside this per-cycle plan. Claim transactions
are also outside the publisher's plan and remain the holder's action.

Each step includes **declarative** `before`/`after` view checks. They are readable
requirements for a future executor or operator, not checks this tool executes.
`args` are top-encoded hex; expected integers are decimal strings, booleans are
JSON booleans, token identifiers are UTF-8, addresses are Bech32, and manifest
commitments are hex. Account-owner and token-decimal checks are API metadata
requirements rather than contract views. Also validate the deployed code/source.

Preconditions check the next schedule week/budget, available reserve, token/team,
claim clock, and manifest/allocated-prefix state. Before sealing, verify **every
wallet amount**, not only the aggregate. An executor must fail closed if any
query, metadata check or simulation cannot be verified.

An actual executor must add fresh nonces, gas estimates/simulation and user
approval at the time of signing. The plan deliberately contains no nonce,
signature, fixed gas allowance or automatic retry. After confirmation, reconcile
postconditions and persist receipts. On a timeout, check the receipt and planned
wallets before deciding which next step is safe; do not blindly repeat the batch.

Settlement transfers the current budget minus claimed total to the contract's
fixed team wallet. The original planned budget is not the settlement amount.
Check the actual transfer, closed status, live reserve and all outstanding cycle
liabilities afterward. A static plan cannot substitute for that reconciliation.

## Remaining work

The next bridge is a state-reading preflight/executor with resumable receipts and
the chosen owner-signing workflow. Collector/evidence reconciliation, final
policy/schedule, zero-eligible handling, active-cycle page selection and the
production-token variant remain separate. The planner does not close those gaps.

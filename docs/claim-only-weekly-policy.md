# Claim-only weekly policy correction

On December 2, Joe supplied the owner's clarification: payouts are **weekly over
6.3 years**. The conflicting biweekly/6.9-year notes came from an earlier screenshot
and must not drive this implementation. Start date remains unconfirmed.

Preserve the existing 33,000,000 BONEZ funding plan, nine-month halvings, Vice20%
bonus, 48-hour continuous same-wallet ownership before the Wednesday Central
snapshot, snapshot listing/contract exclusions and snapshot-owner entitlement.
Claim-only settlement sends unclaimed allocations to the fixed team wallet.

## Contract correction

The December 2 Devnet accounting rehearsal deployed the November 25 source with
a 14-day minimum cycle interval. That build cannot stage ordinary weekly cycles.
The separate `contracts/pittz-claims-weekly-devnet` package carries forward the
November 25 reserve/claim/team-expiry implementation and changes the interval to
seven elapsed days minus the one-hour Central spring-forward allowance. The
publisher still supplies exact America/Chicago calendar times. The six-day claim
window and one-hour fall-back allowance are preserved.

New scenario coverage checks ordinary seven-day spacing, spring-forward six-day
23-hour spacing, fall-back seven-day one-hour spacing and rejection one second
before the shortest permitted interval. Existing reserve, claim, cancellation,
pause/resume and expiry scenarios are carried forward.

The old `contracts/pittz-claims` prototype and existing Devnet deployment are
preserved. This source change performs no upgrade, deployment or fund movement.
Build and validate this revised package before a fresh Devnet deployment.

## Schedule status

The recovered weekly model now agrees with the confirmed cadence and nominal
duration. Its exact 2,301-day convention, tier-weight table and production token
units still require reconciliation; the correction alone does not approve every
draft modeling assumption. Do not silently double or convert a weekly practice
amount into a biweekly amount. Final budgets depend on the confirmed launch date
and calendar halving boundaries. No final production funding plan is generated.

Prior claim60/team40/reserve50 Devnet evidence remains valid for the flows it
exercised. It did not exercise a second weekly opening; that is the regression
addressed here.

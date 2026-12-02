# CryptoPittz claim-only rewards

This package contains the Devnet contract, Rust scenario suite, and a rehearsal runbook. Deploy as a new Devnet contract. The original prototype and the attached draft are preserved separately.

## Reward policy carried forward

- Funding plan of 33,000,000 BONEZ from the existing funded wallet. The funding wallet and the claim contract are separate addresses.
- Owner clarification supplied December 2 confirms weekly payouts over 6.3 years, with nine-month halvings and the existing 20% Vice bonus. This replaces the conflicting biweekly/6.9-year notes. Preserve the 33m reserve. The historical weekly model is a candidate source for schedule generation; tier weights, exact end-date convention and production token decimals still need reconciliation before funding.
- Use the weekly Wednesday midnight Central snapshot. Require 48 consecutive hours in the same eligible wallet before that snapshot. Exclude Pittz listed or held in contracts at the snapshot. An eligible holder can claim the resulting allocation even after a post-snapshot transfer.
- Earlier approved claims ran from Wednesday 12:00 a.m. Central through Monday, with Tuesday 12:00 a.m. Central as the first excluded instant. The launch date remains TBD.
- At the deadline, a separate expiration transaction sends only the cycle budget minus successful claims to the fixed team wallet. Fully claimed cycles close without a transfer.

## Contract behavior and timing

The contract only accepts a fungible token with the PITTZTEST ticker. Six-decimal test amounts are used in the runbook. The contract takes a budget schedule and publishes owner-supplied wallet allocations against it. The manifest digest is an audit reference. NFT history, listing checks, rank weights and bonuses must be applied by the off-chain allocation process before publication.

The contract enforces minimum seven-day opening spacing with a one-hour spring-forward allowance and a maximum six-day claim window with a one-hour fall-back allowance. These bounds admit Central calendar times. The publisher must supply exact times using America/Chicago, including the DST offset at each boundary. The ABI retains inherited names such as getNextWeek for compatibility. That value indexes schedule slots, each of which represents one cycle.

Pausing freezes the inherited distribution clock. Once resumed, the wall-clock opening and deadline shift by accumulated paused seconds. If a rehearsal has paused before staging, convert planned Unix wall times to distribution-clock times by subtracting getPausedSeconds. Record any further shift after a pause. Production still needs a decision on how paused on-chain boundaries interact with fixed Central calendar dates and off-chain snapshots.

The owner must finish publishing and seal the cycle before it opens. A real snapshot and claims opening at the same instant would leave no time to finalize holdings and publish allocations. Confirm the publication interval and final opening time before a production rollout. The rehearsal uses mock allocations with adequate publication lead time.

The draft does not provide the complete approved weekly budget table, the production token units, a verified production team address, or a live eligibility pipeline. This build exercises reserve and settlement behavior with test tokens. See DEVNET-REHEARSAL.md for the test procedure and reconciliation checks.

## Build and test

The verified build used Rust 1.100.0, target wasm32v1-none, and MultiversX SDK 0.66.3. With Rust and that target installed:

```sh
sha256sum -c SHA256SUMS
cargo test --locked --workspace
(cd meta && cargo run --locked -- build --locked --no-wasm-opt)
```

Verify delivered checksums before rebuilding. Rebuilding on another path can change generated metadata. The release WASM uses Rust's size optimization. The additional wasm-opt pass was skipped.

## Weekly revision status

This source is derived from the November 25 claim-only package. Its minimum cycle spacing is now seven days minus the Central spring-forward allowance. The deployed December 2 rehearsal contract used a 14-day guard and is not this revised build. No upgrade, redeployment or real funding has been performed by this source change. Start date remains unconfirmed. Previous mock claim, pause/resume and team-expiry evidence remains valid for those exercised flows; weekly scheduling needs its own build and tests.

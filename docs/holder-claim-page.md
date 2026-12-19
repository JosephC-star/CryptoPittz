# Holder claim page · Devnet

The claimant page is available at `/claims-devnet.html` on the existing local operator server. **Open holder claim page** on the operator screen opens it in another tab. It is a holder flow: it does not load allocations, settle a cycle, accept private keys or send real BONEZ. The live website and its default production build entries are unchanged.

## Holder experience

- Connect xPortal using the existing Devnet wallet integration. Claimant SDK storage is separate from the publisher and Mainnet SDK sessions.
- The page discovers published cycle IDs from successful owner creation transactions, checks their dates and manifest commitments against contract views, and selects a sealed active/upcoming cycle before historical closed cycles. It does not assume the cycle ID equals the week number.
- It shows the connected wallet's on-chain allocation, opening and deadline in Central time, and upcoming, paused, ready, already claimed, no-allocation or closed status. An unconnected wallet shows no allocation amount. Pause-aware date projections are withheld while paused.
- **Review claim** performs fresh deployment, wallet, allocation, clock, nonce, guardian, balance and gas-simulation checks. The review shows the token amount, recipient and maximum test-EGLD fee. **Approve in xPortal** initiates exactly one claim transaction. Rechecks after signing prevent sending if the window, wallet, nonce or allocation changed.
- The confirmation panel retains the exact claim wallet/cycle/amount/nonce/hash across reloads. It only says **Claim confirmed** after the matching successful Devnet receipt, finalized direct fungible PITTZTEST payment to that wallet, and on-chain `hasClaimed` plus allocation reconcile. A pending/missing receipt, payment or index read is not treated as success or an automatic retry.

Before the cycle deadline, claims are governed by the contract distribution clock rather than the device clock. The displayed time projection includes previously accumulated pause seconds. Eligibility comes from the published snapshot, not from simply holding an NFT when opening the page.

## Recovery

The browser stores only public claim context in the `pittz-claims-devnet:claim-record-v1` local-storage key. It writes an unresolved marker before transmission. Losing a send response leaves the claim blocked; paste the transaction hash from wallet history into **Recover claim receipt**. A wrong receipt cannot replace the saved transaction context. Confirmation reads may be retried, but sending is never retried automatically.

Canceling the SDK's signing-only request before transmission does not create a sent claim, so the holder can explicitly review again. A failed, correctly matched receipt is shown as failed; a fresh review is still required for another claim attempt. The contract also prevents a wallet from claiming the same cycle twice. Do not delete a saved unresolved record to bypass recovery.

An older session-only pending marker is retained until a recovered receipt can be bound to the connected claimant and actual cycle allocation. Unknown or malformed saved records block the flow for investigation. Switching wallets does not relabel an existing receipt as the newly connected wallet's claim.

The receipt verifier currently accepts the direct fungible ESDT transfer-result format observed on this deployed Devnet contract. Other receipt formats fail closed for review. This release does not introduce generic production token or contract configuration.

## Local build and run

Update the existing development checkout and rebuild. Stop an older local bridge with Ctrl+C before restarting it; preserve `publisher-runtime` and both publication/settlement journals.

```sh
git pull --ff-only origin dev/claim-only-eligibility-20261202
npx vite build --config vite.publisher.config.js
node scripts/publication-bridge-server.mjs examples/claim-publication/manifest.json \
  publisher-runtime/cycle-3.jsonl 'o577Ah49DBb/zVB6D3H/IGVwB6loRTg9egNJrjBuiI8=' \
  dist-publisher 4317
```

Open the newly printed private operator URL in Chrome, then **Open holder claim page**. The holder page itself needs no operator session token. The server serves only its two HTML entries and built assets; journals remain outside served assets. The standard production website still excludes this Devnet entry unless an existing explicit preview flag is enabled.

For the existing Cycle 3 rehearsal, the owner wallet has a 30-PITTZTEST mock allocation; the team test wallet has 20. The claim window remains December 10, 2026, 10:59:21–11:19:21 AM Central, subject to distribution pauses. No launch date, real reward amount or new test cycle was chosen.

## Validation

Unit tests cover exact opening/deadline behavior, pause handling, allocation display inputs, cycle selection, disconnected/zero/already-claimed wallets, wallet switches, altered/expired reviews, changed state while signing, explicit cancellation, one send, pre-send storage failure, response-loss recovery after reload, mismatched receipts, finalized payout proof, failed execution and legacy pending records. Deployment tests reject a different network, code, owner or token. Publisher and settlement regression tests remain part of the focused verification.

Read-only live compatibility checks on December 8, 2026 selected Cycle 3 as upcoming and found the owner's 30-PITTZTEST allocation. The new confirmation path also verified the existing historical Cycle 2 owner claim (`362bee9b1cac029c729cdc0b22f28777445c7cf1feca08efb949a68ee8f4fff1`, nonce 49, 60 PITTZTEST), including its indexed payout and current claim state. This is historical compatibility evidence, not a new claim.

The local build succeeds. The SDK's existing large-bundle warning remains. A local headless-browser smoke attempt could not start because the environment's Chromium launcher points to a missing binary, so rendered mobile/desktop and actual xPortal checks remain for the user's Chrome rehearsal. Automated wallet tests use injected transports; no wallet was connected and no transaction was signed or sent during development. Nothing was merged or deployed to the live website.

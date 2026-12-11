# Larger Devnet publishing rehearsal

This prepares the retained retrospective 833-wallet review for a **different deployment** of the exact already-tested weekly Devnet contract. It does not modify the original Cycle 3, the holder page's current deployment, the website, LP behavior, production policy or any live BONEZ funding.

## Concrete setup

- Owner: `erd1j5afnnskrvrme5j44u2drddw7tq9masxm0p3spt7dj4d8xac30aqsqh66n`.
- Fixed team: `erd1pdw067lnt8vgp2fugc05p4yx9f2k2q9ef65p4qup8y3m6k7ndcmst8l0m6`.
- Devnet chain `D`; six-decimal `PITTZTEST-db8f43`.
- Proposed test schedule: 50 PITTZTEST for each of two cycles, funded once with **100 PITTZTEST**. The second scheduled amount leaves room for another weekly rehearsal instead of exhausting the schedule after the first publication. This is test funding, not an approved production budget.
- First cycle ID 1, schedule week 1. Opening/deadline remain unset until deployment and funding are verified. Binding requires at least three hours of publication lead time; this is a buffer, not a benchmarked completion guarantee.
- The saved December 4 source review contains 833 positive recipients and 6,514 qualifying Pittz. It is retrospective data for a publishing/size rehearsal, not a newly captured eligibility snapshot or a current production entitlement list. It does not redirect allocations to test accounts we control.
- First publication: 17 allocation batches plus create and seal = 19 separate approvals. Deployment plus schedule and funding add **three one-time setup approvals**: 22 before the first publication is complete. Settlement requires a separate approval after the deadline.

The pinned WASM is 11,925 bytes, SHA-256 `1c50b2bad200a32474571a60d5221c86a87c50398bdd9a453d37961948fc4a2e`. Its deployed code hash is `o577Ah49DBb/zVB6D3H/IGVwB6loRTg9egNJrjBuiI8=` (BLAKE2b-256, a different digest from file SHA-256). Recovery checks both pinned values and deployment metadata; it does not trust a downloaded file merely because it has a familiar name. No Rust toolchain or contract source change is needed to reuse these exact bytes. This is byte reuse, not a fresh source rebuild.

## Prepare the bundle

Recover the saved operator review from the retained weekly operator checkpoint. Keep generated setup/runtime files outside served assets and separate from the original Cycle 3 journal.

```sh
node scripts/recover-rehearsal-wasm.mjs NEW_WASM_FILE
node scripts/build-large-rehearsal.mjs SAVED_OPERATOR_REVIEW NEW_WASM_FILE NEW_SETUP_FOLDER
```

The fresh output folder contains the bytecode, `deployment-only.abi.json`, source review, setup plan and file checksums. The ABI is an explicitly scoped **deployment/setup interface**, containing the known constructor and append/fund endpoints; it is not represented as a complete compiler-generated ABI. Code/plan digests and public arguments are review references, never signing authorization.

## Deploy through xPortal

The inspected Explorer utility defaults to upgradeable and payable-by-contract metadata (`0504`) and does not expose those controls. Do not use that deployment form for this pinned rehearsal. Use the separate localhost deployment page, which validates the WASM and exact zero-value `0400` payload independently in Node and the browser.

```sh
npx vite build --config vite.publisher.config.js
node scripts/deployment-bridge-server.mjs NEW_SETUP_FOLDER
```

`NEW_SETUP_FOLDER` is the extracted rehearsal folder containing `setup-plan.json`, `operator-review.json` and `pittz-claims-weekly-devnet.wasm`. Quote the path if it contains spaces. The default journal is `publisher-runtime/large-deployment.jsonl`, outside served assets. Port 4319 leaves the original operator untouched. Open the private session URL printed in the terminal in Chrome.

Review and acknowledge the settings, connect the owner, select **Review deployment**, then **Approve deployment in xPortal**. Review simulates the exact transaction, verifies the current owner nonce against two sources, and displays the predicted new address. Reconcile after submission. Success requires a matching receipt, deployment hash, pinned code, all four metadata flags, constructor views and empty fresh setup state. Deployment alone does not append a schedule or fund the reserve.

If signing is canceled or the response is lost, preserve the journal. Record a recovered hash and reconcile; a same-nonce retry is available only while the original nonce remains unchanged and no hash is recorded. The page never automatically signs or retries. A failed receipt stays blocked for inspection. A restarted server requires acknowledgement again but can reconcile a recorded deployment without signing. Never delete the journal to work around a block.

The base gas cap is 60 million units, subject to successful live simulation; guarded accounts include the existing guardian allowance. If simulation or an identity read is unavailable, approval stays blocked. No private keys are accepted by this server.

Wait for the successful deployment receipt and record its new address/hash. Do not enter the original Cycle 3 contract address. A claimed deployment address is verified live before the setup handoff progresses:

```sh
node scripts/check-large-rehearsal.mjs NEW_SETUP_FOLDER/setup-plan.json NEW_CONTRACT
```

The checker reads identity and setup state twice and returns only the next unsigned candidate call:

| Verified state | Next owner action |
| --- | --- |
| Empty schedule, no reserve or Cycle 1 | Review `appendSchedule` with two `50000000` atomic-unit budgets |
| Exact schedule, not yet funded, sufficient owner test tokens | Review a nonce-zero PITTZTEST payment of `100000000` atoms to `fundReserve` |
| Exact full reserve, next week 1, unused Cycle 1 | Choose the test opening/deadline and bind the allocation package |
| Partial/mismatched/consumed schedule, wrong identity, pause or insufficient funding | Investigate; no candidate call is offered |

Schedule and reserve funding are now available on the **same localhost deployment page** after its deployment journal verifies the new contract. No additional server or port is needed.

1. Review the displayed schedule (50 + 50 PITTZTEST in the retained bundle), the 100 PITTZTEST total reserve and verified contract address; acknowledge those exact amounts.
2. Select **Review schedule**, inspect the exact `appendSchedule` call and fee cap, approve that single step in xPortal, then **Reconcile setup step**.
3. Select **Review reserve funding**. This is an explicit zero-native-value ESDT transfer from the owner to `fundReserve`, not an EGLD payment. Review the token, total amount and recipient before approving in xPortal.
4. Reconcile again. Completion requires the exact funding receipt, finalized API execution results, full reserve views and actual contract PITTZTEST balance. A receipt alone cannot mark funding complete.
5. Only after both steps verify, choose the test cycle dates and use the binder below. Setup does not open claims or publish allocations.

The durable setup journal is `DEPLOYMENT_JOURNAL.setup.jsonl`, separate from deployment and all existing Cycle 3 journals. Preserve it across server restarts. A canceled/unknown signing attempt blocks new setup calls; recover its hash or explicitly review the same call at the original nonce. Changed nonce/state, failed receipts, partial/consumed setup, insufficient owner test tokens and unavailable gas estimates block progress. No signature, automatic retry or transfer happens on page load.

This UI requires the deployment recorded by this local deployment journal. An independently deployed or already-configured contract is deliberately not silently adopted; inspect and reconcile its original setup evidence first. The two-step controls have local mock/HTTP recovery coverage; live verification on the new contract still depends on a successful Devnet deployment and service availability.

## Bind the publication package

The deployment page now offers the guided first-cycle handoff described in [first-cycle-setup.md](first-cycle-setup.md), including Central-time inputs, final review and automatic localhost publisher launch. The commands below remain an optional manual fallback.

Once setup reports ready, select explicit test timestamps (Unix seconds in the contract's distribution clock). The binder rereads the fresh funded setup, validates the source package and exact WASM, and emits a new operator package plus manifest:

```sh
node scripts/bind-large-rehearsal.mjs NEW_SETUP_FOLDER NEW_CONTRACT \
  OPENS_SECONDS DEADLINE_SECONDS NEW_CONFIGURED_FOLDER
npx vite build --config vite.publisher.config.js
node scripts/publication-bridge-server.mjs NEW_CONFIGURED_FOLDER/devnet-manifest.json \
  NEW_PRIVATE_RUNTIME/journal.jsonl 'o577Ah49DBb/zVB6D3H/IGVwB6loRTg9egNJrjBuiI8=' \
  dist-publisher 4318 NEW_CONFIGURED_FOLDER/operator-review.json
```

Create the new private runtime directory first. Port 4318 keeps the original 4317 rehearsal separate. The original Cycle 3 holder page remains bound to its current contract, and its link is labeled accordingly when viewing another deployment. Changing the holder page to a different verified deployment is a separate step; this bundle does not silently switch it.

Review and acknowledge the exact allocation package before the existing per-transaction publisher flow. Time each step and record actual gas/fees, receipt hashes, any response-loss recovery and final wallet/aggregate checks. Full live performance for 833 wallets remains **unmeasured** until this deployment is funded and the rehearsal runs; no new duration or fee claim is made by preparing this bundle.

## Validation and boundaries

Tests cover setup identity and metadata mismatch, Mainnet/real-token rejection, exact schedule/payment encoding, partial/consumed/funded state, insufficient owner tokens, duplicate-setup prevention via state checks, pinned bytecode rejection and stable double reads. The retained 833-wallet review and exact recovered WASM also pass a synthetic funded-state binding integration check, producing the expected 19 publication calls without saving or signing a fabricated deployment manifest.

No fresh contract address, opening/deadline, deployment transaction, test-token transfer or signature has been generated by the offline preparation. The original December 10 Cycle 3 test is preserved. Production reward units/rates, approved budget table, launch date and release review remain separate.

### Deployment review network errors

The deployment estimator uses the official API's `transaction/cost` forwarding route so upstream HTTP failures remain readable by the browser. Its estimate request follows the installed SDK convention of `gasLimit: 0` with dummy signatures; the reviewed/signed transaction retains its actual gas cap and real wallet signatures. An estimate never broadcasts a transaction. Missing, zero, malformed, unsuccessful or over-cap estimates block approval.

On December 10, direct gas-cost and simulation probes returned upstream gateway HTTP 500; the API forwarding route returned HTTP 400 containing that upstream failure. Changing CORS handling cannot repair the remote service. Preserve the idle journal and retry **Review deployment** after service recovery. If an approval was already attempted, reconcile the saved attempt first.

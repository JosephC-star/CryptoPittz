# Controlled historical-gas Devnet fallback

This is an explicit alternative for the pinned rehearsal deployment while fresh large-request estimation is failing. Normal review still requires a fresh estimate. Nothing switches modes automatically after an error, and setup, publication, claims, settlement and Mainnet have no historical-estimate bypass.

## Evidence and limits

- Exact WASM SHA-256: `1c50b2bad200a32474571a60d5221c86a87c50398bdd9a453d37961948fc4a2e`.
- Exact zero-native-value constructor call, VM `0500`, metadata `0400`, PITTZTEST token and fixed team address remain pinned.
- Historical deployment receipt: `f108d0eb025f89a86107bbe1597fe5e928e04304e21640d596345828a2fb611a`, nonce 40.
- Historical gas used: 40,541,140; historical cap: 45,000,000.
- New fallback cap: exactly 60,000,000 gas at 1,000,000,000 gas price, at most **0.06 test EGLD**. If an active guardian is required, its allowance fits inside this total cap; protection/signature checks remain required.

Both server and browser independently read and verify the historical successful Devnet receipt, exact transaction payload, measured gas, original deployment hash, owner, unupgradeable/readable/nonpayable metadata and immutable bytecode. The browser also independently checks the WASM SHA-256. Historical success is evidence, not a fresh simulation: network execution costs may differ and the new attempt may fail. The request transport may also reject the large submission, just as it rejects estimation.

## Owner flow

1. Connect the configured owner in xPortal on Devnet and acknowledge the normal exact deployment settings.
2. Expand **Controlled Devnet fallback using historical gas**. Review the no-fresh-estimate disclosure and maximum test fee; check the specific acceptance box.
3. Select **Review one Devnet fallback attempt**. This only reads/verifies evidence and prepares a short-lived review; it does not sign or submit.
4. Inspect the predicted new address, nonce, historical receipt link and 0.06 test EGLD maximum fee. Select **Approve fallback deployment in xPortal** only when ready, then perform the wallet approval yourself.
5. Reconcile the deployment. The same receipt, immutable code, constructor and new-contract checks still apply. The fallback receipt must retain the exact acknowledged gas price and cap.

## Single-use recovery

The durable deployment journal records the historical mode and baseline hash before signing. Immediately before a send is permitted, the server writes a **single-use broadcast authorization** to that same journal. A lost authorization response leaves a durable stop even if the browser never reaches its send call. It cannot be reissued after a restart.

Canceled signing before broadcast authorization can be explicitly recovered at the exact original nonce and predicted address, after acknowledging the same fallback disclosure again. It remains the same prepared attempt. After broadcast authorization, another fallback send is blocked: inspect wallet history, recover a hash if present and reconcile. There is no automatic retry, journal reset or overwrite.

The private endpoint requires the normal deployment acknowledgement plus `estimateMode: historical-devnet` and explicit fallback acknowledgement for that review. It cannot turn a pending fresh-estimate attempt into a historical one or authorize a second deployment. Changed nonce, account protection, payload, fee cap, historical identity or predicted-address state blocks progress.

Local tests cover baseline mismatches, explicit acknowledgement, unchanged ordinary reviews, durable preparation, canceled signing recovery, nonce changes, single-use/lost authorization, restart recovery, receipt fee caps and HTTP access. The historical reference verifier also passed against the live original deployment. This fallback has not itself been broadcast by the development tests.

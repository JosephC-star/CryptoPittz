# Unsigned deployment readiness

The deployment page includes **Check Devnet readiness** before its wallet connection controls. The check does not need a connected xPortal session, does not sign or send transactions, does not spend fees, and does not modify a journal. It is run explicitly; there is no polling or automatic retry.

The private localhost route verifies Devnet identity, owner account/nonce agreement and guardian information. It estimates an unsigned zero-value self-transfer as a control and the exact pinned deployment as the target. Both requests use the official SDK serialization, zero estimate gas limit and placeholder signatures. The reviewed transaction's real fee cap is never replaced by the estimate request's zero gas limit.

Results distinguish account/network failure, a failing control estimate, a failing deployment estimate, insufficient test EGLD for the maximum fee, and readiness for wallet review. A successful readiness report is informational: the existing wallet review, fresh nonce, guardian, exact payload and gas checks still run before signing. Estimated gas over the cap, missing results, VM signal errors and failed smart-contract results cannot pass validation.

## December 11 investigation

The official installed SDK (15.4.1) reproduces the same upstream nginx HTTP 500 for the pinned deployment estimate. This rules out custom fetch serialization as the sole cause. The original transaction and current deployment have identical sender, receiver, zero value and full bytecode/metadata/constructor data; the earlier deployment succeeded using 40,541,140 gas under a 45,000,000 limit. The current base cap remains 60,000,000.

Small estimates succeed (50,000 gas for a zero-value self-transfer, and 2,435,384 gas for an existing contract getter). A similarly sized large memo estimate fails with the deployment's upstream error. This is evidence of a larger-request estimation problem, not proof that all Devnet services are down. The precise upstream cause remains unconfirmed. No cap increase, signature bypass, arbitrary RPC substitution or deployment broadcast was used to work around it.

To use: open the normal private deployment session and select **Run unsigned readiness check**. Connect xPortal only when ready to perform the separately reviewed wallet flow. If deployment readiness fails, preserve the existing journals and use the reported distinction when investigating the service. No repeated QR scans are needed to run these diagnostics.

The follow-up comparison across the API, gateway and versioned gateway is recorded in [the support draft](multiversx-estimation-support-draft.md), with a minimal unsigned memo reproduction and a saved JSON report. All three small controls succeeded; all same-sized memo and deployment requests failed. Valid nullable empty result fields are now accepted by the estimate validator.

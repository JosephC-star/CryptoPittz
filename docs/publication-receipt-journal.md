# Publication receipt journal

This is an append-only local JSONL journal for the unsigned Devnet publisher.
It never signs, submits, replaces or retries transactions. It is not a completed
publishing executor and has not been connected to a live wallet submission.

Each record binds the exact canonical manifest and planned call. A chained
checksum detects accidental edits/reordering, not malicious rewriting or removal
of a complete tail. Preserve a separate durable copy; deleting/restoring an old
journal can lose unresolved attempts. Never use this file as signing authority.

## Operator sequence

Run `node scripts/publication-receipt-journal.mjs MANIFEST JOURNAL ACTION ARG`:

| Action | ARG | Purpose |
| --- | --- | --- |
| status | omitted | Read journal without network requests |
| prepare | independently verified codeHash | Read contract state and record an attempt before requesting a signature |
| attach | transaction hash | Save the exact submitted transaction hash as soon as available |
| receipt | normalized receipt JSON file | Record a public receipt observation |
| resolve | independently verified codeHash | Re-read state and mark progress only after matching success receipt |

A normalized receipt has exactly `txHash`, `status` (`pending`, `success`, `fail`),
`sender`, `receiver`, `chainID`, `value`, `data` (decoded endpoint text), and integer
`nonce`. No secret/signature fields belong in this journal. Independently fetch
and verify receipt authenticity, complete execution results and finality before
normalizing. A user-written status or HTTP 200 does not establish success. This
module validates correspondence, not provider authenticity or finality.

The CLI's prepare/resolve actions use the existing read-only state checker.
Imported states passed directly to library functions are test/operator inputs,
not independently authenticated evidence. All output remains
`publicationReady:false`; simulation, ownership evidence, pending transactions,
fresh nonce and signing-time checks remain necessary.

Only one unresolved attempt is allowed. A crash before hash capture, missing or
pending receipt, failed execution, conflicting receipt, mismatched payload or
unchanged contract state blocks another preparation. Failed attempts intentionally
require operator investigation; there is no reset/abandon/retry command. Never
clear a journal to bypass this. Confirm whether a transaction exists and obtain
its receipt before proceeding. Already-published cycles cannot be prepared again.

Writes use an exclusive lock, append, file fsync and directory fsync. Locks are
not automatically broken after a crash. Preserve and investigate stale locks or
truncated trailing records; no automatic repair discards evidence. This assumes
one cooperating local workflow on a filesystem supporting these operations,
not distributed writers. Runtime journals should be durably backed up outside
Git, with no wallet secrets. A signing executor still needs to make the journal
write a mandatory gate before opening the wallet.

Validation:
`node --test tests/publication-receipt-journal.test.mjs tests/reserve-publication-check.test.mjs tests/reserve-publication-plan.test.mjs scripts/test-devnet-claim.mjs`

Offline scenarios cover interruption before hash capture, pending/failed/wrong
receipts, success without state progress, batch continuation, corrupted journals,
concurrent writers and truncated files. No new live publication was performed.

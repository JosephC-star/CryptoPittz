# Weeks containing NFT transfers

The selected source policy remains official MultiversX indexes with safeguards, canonical OOX/XOXNO listing scope, and every contract-held NFT excluded. This change adds a nonempty-movement path to the existing source review; it does not publish transactions, choose production emissions, or enable live rewards.

## Retained event history

`collect-pittz-movement-events.py` captures both collections with exact counts, deterministic index order, bounded pages, empty tails and a count after pagination. Negative topic and positive topic/time controls remain mandatory. Date queries explicitly use `epoch_second` string bounds. Timed-out, partially successful or inexact index results never become complete captures.

For each parent represented in the buffered window, it also captures all project-topic events linked to that parent, without an assumed cross-shard delay. This allows source and destination records outside the initial one-second buffer to be reconciled. Requests remain fixed read-only searches at the documented public event index. Limits are 100 rows per page, 100 pages per query and 2,000 parent roots per collection; exceeding them stops with retained incomplete evidence. Offline review replays the exact request sequence and raw response hashes without network access.

## Ownership phases and time

`pittz-movement-adapter.py` decodes unit NFT movements from `ESDTNFTTransfer` and `MultiESDTNFTTransfer`, including multi-collection batches. It checks event IDs, transaction/root hashes, address checksums, millisecond timestamps, shard IDs and execution positions. Exact duplicate event IDs may be deduplicated; conflicting duplicates are rejected.

A cross-shard transfer has a debit record on the sender shard and a credit record on the receiving shard. Matching parent/NFT/sender/receiver records are paired once, and the recipient's hold begins at **arrival**, not departure. A transfer that is in flight at either snapshot boundary blocks reconciliation rather than assigning an owner. Same-shard movements use their single event. Self-transfers preserve the hold; transfer away and back or a return from escrow resets it. Arrivals exactly at the starting boundary are already in the anchor; arrivals exactly at cutoff are included; later movements do not move snapshot entitlement.

The adapter does not invent a total order for ambiguous same-millisecond changes. Missing phases, repeated indistinguishable cross-shard transfers in one root parent, overlapping custody intervals, mismatching endpoints and unsupported collection lifecycle events remain explicit errors. Known canonical listing context events are retained separately and do not masquerade as additional transfers.

## Starting proofs and allocation integration

`pittz-movement-window.py` cross-checks movement legs against the saved transfer API's candidate hashes and reconstructs candidate starting owners backwards from the verified cutoff candidates. That reverse chain is **not a historical ownership proof**. Every NFT moved within the window requires a targeted starting-state response at its owner's actual shard/block, checked for block nonce, hash, execution root, NFT identity, rank and unit balance. Those responses are bound to the movement, transfer and window manifests.

The combined source reviewer still requires direct starting holdings for every untouched NFT and complete matching cutoff holdings. Changed candidates are reconciled with the supplemental starting proofs; contradictory observations block the whole review. It then passes the fully normalized before/after states to the existing 48-hour eligibility engine and draft allocation calculation. Parent transaction failure status is not used to discard movement logs. Transfer API candidates without movement records do not invent ownership changes; raw movement records absent from the candidate index block reconciliation.

The zero-event path remains available. Nonempty windows require the new retained event and anchor captures; they cannot use an empty event list as a shortcut. All output remains read-only and scoped to the selected official-index policy, with independent chain completeness and universal listing coverage unclaimed.

## Operator commands

After preparing complete source ownership, candidate starting holdings, cutoff holdings, the window and both canonical marketplace captures:

```sh
python scripts/collect-pittz-movement-events.py NEW_EVENT_DIRECTORY \
  --start START_WITH_TIMEZONE --cutoff CUTOFF_WITH_TIMEZONE
python scripts/collect-pittz-movement-events.py NEW_EVENT_DIRECTORY --verify
python scripts/review-pittz-source-coverage.py ownership/capture ownership/recovery \
  historical-checkpoint cutoff-checkpoint oox/query xoxno/query NEW_OUTPUT \
  --policy-profile official-index-OOX-XOXNO-v1 \
  --movement-events NEW_EVENT_DIRECTORY --movement-anchors NEW_ANCHOR_DIRECTORY \
  --capture-movement-anchors
```

Omit `--capture-movement-anchors` for a wholly offline replay using retained anchors. The historical checkpoint's `transfer-index/` must cover the same buffered window; an inventory or date mismatch stops the run. Existing ending-owner capture still needs candidates that reconcile at the pinned cutoff; post-cutoff candidate discovery is not added here. The next operator workflow must report capture/reconciliation errors and must not proceed to publishing from an incomplete capture.

## Validation and evidence boundaries

A real November 6–8 sample retained 12 raw project-topic events, eight transfer-phase legs, four paired ownership transfers affecting two NFTs, and four canonical marketplace context records. Its six transfer API candidates and four parent roots reconcile with the movement records. The event and API captures replay offline. This validates parsing and parent correlation; it is **not** a newly certified November eligibility window. Old account-state anchors are not assumed available.

A separate synthetic integration fixture exercises the complete 6,705-NFT source path, paginated index reads, cross-shard phase closure, historical starting-owner proofs, marketplace cutoff views, eligibility, draft allocation and anchor tamper rejection without network access. Two changed NFT holdings are excluded under 48 hours, and the illustrative 50-unit budget reconciles exactly. Synthetic fixtures are not observations about real wallet eligibility and are labeled accordingly in review artifacts.

Run Python and related Node tests:

```sh
python -m unittest discover -s tests -p 'test_*.py'
node --test tests/claim-only-eligibility.test.mjs tests/allocation-review.test.mjs
```

Primary schema references:
- https://docs.multiversx.com/developers/event-logs/esdt-events/
- https://docs.multiversx.com/sdk-and-tools/indices/es-index-events/
- https://docs.multiversx.com/sdk-and-tools/notifier/

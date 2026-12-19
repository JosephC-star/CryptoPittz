# Exact cutoff holdings and raw event cross-check

This continues the saved December 2–4, 2026 historical rehearsal. The complete starting-holdings check already matched all 6,705 NFT/owner candidates. It does not start a new timer or publish allocations.

## Cutoff holdings

All 6,705 candidates also match at the selected cutoff states. The former up-to-20-second gap in the saved ending observations is now reconciled for this proposal-time snapshot:

- Shard 2 uses the exact original cutoff block.
- Shard 1 has the same confirmed execution root at the original observation and cutoff blocks. Equal shard execution roots permit reuse of already validated state membership. Original block coordinates remain intact; no response is relabeled as a later query.
- Shard 0 has a different root and requires fresh holdings reads.

The checker revalidates the complete original ownership capture, targeted recoveries and linked execution proofs before allowing reuse. This saved **633 wallet queries covering 4,970 NFTs**. It made **205 new bulk wallet reads**, plus **11 targeted NFT reads** for one failed bulk request. All 838 wallets are covered, with zero absences and zero unresolved NFTs. Full offline replay rederived both reused and queried results without new requests.

Use the existing checker with explicit cutoff options:

```sh
python scripts/check-pittz-historical-holdings.py NEW_OUTPUT capture recovery window \
  --boundary-name cutoff --reuse-equal-roots
# Repeat with --resume to revalidate retained responses and continue unfinished work.
```

Default starting-holdings behavior is unchanged. Ending-state reuse is rejected for a starting-holdings run. Resume rejects a changed boundary or reuse policy and recomputes reused outcomes from source evidence.

## Raw indexed event cross-check

The documented public endpoint `https://index.multiversx.com/events/_search` supports read-only searches of raw events. The checker filters the hex collection identifier in event topics. It does not limit parent transaction status, so a failed parent's stored movement events are not discarded merely because its parent failed.

Controls require a negative topic to produce zero, a real collection topic to produce a positive all-time sample, and a narrow time range around that actual sample to remain positive. Recent window rows must include consistent millisecond timestamps. Legacy all-time control records may lack milliseconds; they are controls, not replay events. Responses with timeouts, failed index shards, inexact totals, ignored topic/time filters or unretained pagination remain blocked.

The positive time control exposed a date-query issue: numeric second boundaries without an explicit format returned a false zero. The retained mapping declares `epoch_second`. Correct requests use explicit `format: epoch_second` and string bounds. Both incomplete attempts remain separate evidence, not successful checks.

With corrected, passing controls, both collections returned **zero raw topic events in the buffered window**, agreeing with the saved zero-transfer API counts. This is a cross-check of another index/query path, **not an independent operator or a complete finalized-chain ledger**. Topic matching also does not prove absence of every possible noncustodial listing change.

```sh
python scripts/check-pittz-event-index.py NEW_EVENT_DIRECTORY window
python scripts/check-pittz-event-index.py NEW_EVENT_DIRECTORY window --verify
python -m unittest discover -s tests -p 'test_*.py'
```

Offline verification checks raw response hashes, exact retained request identities, positive/negative controls and derived counts. It makes no new network calls. A window requiring more than 100 event rows fails explicitly rather than claiming empty or complete history; paginated event replay is not implemented by this diagnostic.

## Boundary interpretation and remaining limits

All three shard starting headers have round **44,063,540** and timestamp **1796207093400 ms**; all three cutoff headers have round **44,351,540** and timestamp **1796379893400 ms**. The interval is exactly 48 elapsed hours. These are corresponding logical proposal boundaries, with execution roots confirmed in linked subsequent blocks. They do not mean every transaction's effects were already globally visible at the cutoff wall-clock instant, nor independently verify consensus signatures or common finalized execution.

The resulting review is consistent across starting holdings, exact proposal-cutoff holdings, transfer API counts and raw indexed topic events. It remains a source review, not verified reward eligibility. Complete trusted history coverage, supported marketplace scope and production cutoff semantics still need to be resolved before the allocation gate opens. Contract-held NFTs remain excluded, including the 44 outside the canonical OOX/XOXNO custody scopes. Wallet-held NFTs do not become globally unlisted merely because these sources show no movements.

No Mainnet transaction, real BONEZ movement, LP change, merge or production deployment occurs here.

Primary references:
- https://docs.multiversx.com/sdk-and-tools/elastic-search/
- https://docs.multiversx.com/sdk-and-tools/indices/es-index-events/
- https://docs.multiversx.com/sdk-and-tools/notifier/

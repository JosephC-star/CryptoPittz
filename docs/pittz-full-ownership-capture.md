# Both-collection ownership and current-listing capture

These read-only tools extend the recent single-NFT experiment. They do not sign, allocate, publish or settle rewards, and do not alter the live website or contract.

## Ownership capture

```sh
python scripts/collect-pittz-ownership.py /absolute/path/fresh-ownership --workers 4
python scripts/collect-pittz-ownership.py /absolute/path/fresh-ownership --verify
python -m unittest discover -s tests -p 'test_*.py'
```

The collector enumerates all 5,310 Original and 1,395 Vice identities with embedded ranks, count checks and empty tail pages. It validates Bech32 checksums and groups candidate addresses by their three-shard mapping. The shard algorithm follows MultiversX's `multiShardCoordinator.ComputeIdFromBytes` for three shards (https://github.com/multiversx/mx-chain-go/blob/master/sharding/multiShardCoordinator.go). Metachain accounts and empty addresses are unsupported and block capture.

After enumeration, it captures a recent block per shard, selected 20 nonces below the lower of the node and highest-final nonces. This is a sampling convention, not a proof of finality or a resolved cutoff execution boundary. It checks Mainnet/three-shard configuration and the returned block's shard, nonce and hash. It then requires the linked next shard block to record an execution result for that exact hash and nonce, and validates wallet state against that execution root. If execution is not recorded in that next block, capture stays incomplete; a later-block search is not silently assumed. Three separate invalid-block controls check that bulk wallet state queries reject nonexistent nonces.

At most four workers read candidate wallets' `/address/{wallet}/esdt?blockNonce=...` maps. Every expected NFT must have unit balance, matching token identity/nonce, and matching embedded rank at the pinned block/root. Failed requests, moved NFTs, missing balances or mismatched metadata leave that wallet unresolved and the overall capture incomplete. There are no automatic retries or missing-as-zero inferences. An explicit targeted recovery command retains failed bulk reads and queries only unresolved NFTs at the same pinned blocks in a separate directory.

Only when every candidate row matches does the result become `ownership-captured-with-coverage-gaps`. Each retained observation still says `evidence: ownership-observation-only` and `listingStatus: unknown`. Contract-held addresses are identified separately. Partial observations remain diagnostic and must not feed the eligibility reviewer as verified data. Current enumeration can miss the old owner after an intervening transfer; a candidate mismatch blocks rather than guessing.

All exact responses, HTTP statuses, URLs, timestamps, checksums and derived observations are retained. The manifest begins incomplete and checkpoints progress. `--verify` checks bytes and file-list integrity, including partial captures; it does not authenticate the provider or certify source completeness. A fresh directory is required for each run. Network reads time out and responses over 10 MB are rejected; exceptionally large wallets may need a separate targeted-NFT fallback. No such fallback is silently assumed.

## Execution-root reconciliation and targeted recovery

The first full live capture exposed a case the earlier single-NFT sample did not exercise: the gateway wallet response identified the requested block but its post-execution root differed from the requested header's earlier root. The linked next block recorded the requested hash/nonce's execution result and matched the wallet root. This is consistent with [Supernova's separation of proposal and execution](https://docs.multiversx.com/sdk-and-tools/notifier/#supernova-events-pushed-based-on-execution-results). Equal roots in the initial empty-block sample were insufficient to exercise this distinction.

The collector now requires the linked execution-result proof. The first run's original root-mismatch diagnostics are preserved; retained responses can be revalidated offline with those proofs. No check is weakened to accept arbitrary roots.

```sh
python scripts/review-pittz-ownership-capture.py CAPTURE_DIRECTORY
python scripts/recover-pittz-ownership-reads.py CAPTURE_DIRECTORY FRESH_RECOVERY_DIRECTORY
python scripts/review-pittz-ownership-capture.py CAPTURE_DIRECTORY --recovery FRESH_RECOVERY_DIRECTORY
```

The offline reviewer checks source byte integrity, identities, rank, execution-root linkage, and the three invalid-selector controls. The explicit recovery is bound to the original capture manifest hash and validates exact request URLs, unit balances and ranks. A separate review can reconcile successful targeted reads while preserving original bulk errors. Altered recovery bytes, duplicate identities, wrong source captures or missing NFT responses block reconciliation. Some wallets reject bulk trie enumeration or hit concurrent-operation limits; these failures must not be interpreted as empty wallets.

Neither successful ownership review nor recovery establishes 48-hour continuity or listing absence. Both keep eligibility and publication false. The capture and review reports can have different statuses: the original capture keeps its original incomplete diagnostics, while the later review records which issues were actually reconciled.

## Current marketplace observations

```sh
python scripts/collect-pittz-listings.py /absolute/path/fresh-listings
```

The marketplace reader saves raw responses including error bodies. OOX is queried via the SDK's documented `api.oox.art/v1/listings` path. XOXNO uses the same NFT query filter pattern as the existing site integration. A current terminal XOXNO page must explicitly say no more results and match its indexed count; any continuation requirement remains unresolved until a validated cursor reader is added. Duplicate/non-matching identities and nonces are rejected. OOX pages require consistent counts and an empty terminal page.

The live check returned OOX HTTP 403. XOXNO returned 79 Original and 21 Vice listing records on complete current terminal pages. These are current index observations, not historical state or proof that all listed NFTs across all venues are covered. Failed access and missing sale records never mean unlisted. Initial XOXNO probing showed skip pagination is rejected in favor of continuation tokens; the failed attempt is retained separately.

## Remaining eligibility gates

- Resolve exact start/cutoff execution boundaries and finalized ordering per shard.
- Establish supported marketplace contract-state and listing/event coverage, including OOX access or a validated on-chain replacement.
- Reconcile starting and ending ownership plus all intervening movements for the full 48 hours.
- Compare to an independent reference inventory and establish historical metadata assumptions.
- Only then produce verified eligibility input and a reviewed weekly allocation.

No new timed 48-hour rehearsal or recurring collector service is started by these commands. Running one ownership capture does not make it a valid complete rehearsal anchor. November archive access remains unresolved. Existing claim/settlement tests remain usable.

## Resumable read batches

The workspace reset during the first full run removed its unsaved raw capture before a final archive was created. Its observed progress (6,520 ownership matches, 185 pending targeted reads) is session history only; it must not be treated as retained verified evidence. The source code and earlier small checkpoints remain available.

The collector now supports bounded batches:

```sh
# Prepare both inventories, shard blocks/execution proofs and negative controls.
python scripts/collect-pittz-ownership.py FRESH_DIRECTORY --wallet-limit 0
# Check and archive this prepared checkpoint before continuing.
python scripts/collect-pittz-ownership.py FRESH_DIRECTORY --verify
# Read the next 100 unprocessed wallets at the same pinned blocks.
python scripts/collect-pittz-ownership.py FRESH_DIRECTORY --resume --wallet-limit 100
```

A batch with pending wallets ends as `capture-paused`, keeping publication and eligibility false. Resume first checks the retained file list and checksums, reconstructs the same inventory and execution proofs, and revalidates previously successful wallet responses. It skips completed wallet attempts, preserving failed reads for explicit targeted recovery. It does not refresh inventory, choose newer blocks or silently repeat a transaction. Archive the entire directory after each finished batch and preserve the prior version until replacement succeeds. An interrupted in-progress batch may need the last complete archive restored; resume does not waive integrity checks to accept missing files. Supported historical state retention still limits how long a pinned capture can be resumed.

Checkpoint archives are separate evidence artifacts; the source stays in Git. A capture is not durably saved merely because its local manifest says paused. The operator must finish the archive save before reporting it as recoverable.

Once every bulk wallet has been attempted, the source capture is frozen for review and targeted recovery, even if some reads failed. The collector rejects another resume at that point so a no-op run cannot change the manifest hash to which recovery evidence is bound.

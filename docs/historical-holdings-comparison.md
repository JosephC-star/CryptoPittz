# Resumable historical holdings comparison

This extends the completed saved ownership capture and 48-hour block-boundary investigation. It compares every one of the 6,705 saved NFT/owner candidates with the state at its shard's historical starting block. All publication, eligibility and continuous-ownership flags remain false.

## Behavior

The checker first replays the complete original ownership capture and targeted recovery, verifies every retained boundary response, and binds its journal to all three source manifest hashes. It runs fresh invalid-block controls on bulk wallet reads for all three shards, then reads at most four wallets concurrently. Raw responses and derived outcomes are checkpointed after each response. Existing responses are hash checked and recomputed during resume; an interruption after writing a response does not require repeating that request.

A valid bulk state response must match the exact block nonce, hash and linked execution root. Every present expected NFT must also match identity, nonce, unit balance and embedded rank. An absent NFT is recorded as `absent-from-candidate-wallet`, not as proof of who owned it instead. Missing token maps, malformed token data, wrong roots and provider errors remain unresolved. Failed bulk reads receive separate targeted NFT reads once all bulk attempts finish, preserving the original errors.

The first 100 real wallets produced 901 matching NFT observations, zero absences. Offline resume rechecked those 100 retained responses without network access. The run then continued across the remaining wallets. Final counts belong to the checkpoint's `holdings.json`, not this initial batch note.

## Run

```sh
python scripts/check-pittz-historical-holdings.py NEW_OUTPUT saved-ownership/capture \
  saved-ownership/recovery saved-window --wallet-limit 100
python scripts/check-pittz-historical-holdings.py NEW_OUTPUT saved-ownership/capture \
  saved-ownership/recovery saved-window --resume
python -m unittest discover -s tests -p 'test_*.py'
```

Keep the completed source ownership archive and window together with the new output. Resume is read-only with respect to source evidence. Completed bulk failures are preserved rather than silently overwritten; targeted responses supplement them. The saved journal and response files should be backed up between long batches.

## Interpretation

Matching holdings at two endpoints cannot rule out a transfer away and back in the middle. Complete transfer history is still required. In addition, the saved ending holdings on shards 0 and 1 precede the common proposed cutoff by up to 20 seconds; their exact cutoff holdings have not been reconciled by this tool. Proposal timestamps have not been established as common finalized execution boundaries. Marketplace coverage remains limited to previously verified canonical contract custody scopes. This output must not become verified eligibility rows or authorized allocations.

The current zero-row transfer index observations are useful supporting evidence, not independent finalized-chain completeness. The next replay stage must keep all candidates blocked until those remaining source requirements are satisfied. No fresh 48-hour timer, signatures, Mainnet writes or production deployment are performed.

## Transfer-index route controls

`check-pittz-transfer-index-routes.py saved-window NEW_CONTROLS` compares the global `token` filter with the dedicated collection transfer route, both across all time and within the buffered window. Each collection must have a positive all-time count, the two all-time counts must agree, and the two window counts must agree. Exact raw counts and URLs are retained through the existing collector. The observed controls agreed at 83,215 lifetime Original transfers and 11,084 lifetime Vice transfers, and zero in the selected window for each collection. This is a filter/route check within the same API, not an independent data provider or chain-completeness certificate.

Resume tests reject changed retained bytes, unbacked derived successes and fabricated continuity flags. They also verify that already retained controls are reused rather than requested again.

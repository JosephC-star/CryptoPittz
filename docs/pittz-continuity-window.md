# Historical 48-hour window: boundary and source capability checkpoint

This is a read-only source investigation, not a completed eligibility replay. It reuses the complete saved 6,705-NFT ownership checkpoint rather than starting a fresh 48-hour timer or repeating the 838-wallet capture.

## Observation window

The candidate interval is December 2–4, 2026, ending at the latest saved shard observation. It is a retrospective technical rehearsal, **not** the Wednesday production cutoff, a launch date, or approval of reward amounts.

`scripts/resolve-pittz-window.py` resolves the last block proposed at or before each exact millisecond boundary and the linked first block after it, separately for all three shards. Search uses actual block timestamps, with bounded interpolation, rather than an assumed block rate or an unverified API time filter. It retains raw public gateway bytes, URLs, hashes and response statuses. It requires Mainnet identity and exact millisecond/second agreement. The next block must link to its predecessor and uniquely confirm that predecessor's execution root through its execution results.

All six boundary brackets were retained and independently replayed from the saved bytes. They remain proposal-time brackets: a linked execution root proves which account state is being queried, but does not itself establish common finalized cross-shard execution at the chosen wall-clock cutoff.

## Historical-state capability

`scripts/probe-pittz-window-state.py` checks one wallet-held Pittz per shard at that shard's starting block and an invalid-block selector. Positive samples require the exact block nonce, hash, execution root, NFT identity, unit balance and embedded rank. The ownership source must match the window's source-manifest hash. Samples establish historical query capability only, not continuous ownership of all NFTs.

The buffered transfer-index investigation retained before/after counts and empty pages for both collections: zero indexed movements during this interval. The one-second buffers cover the exact window's fractional seconds. An empty index is not independent finalized-chain completeness, does not prove an absence of transfers, and must not turn into verified eligibility rows.

## Run

```sh
python scripts/resolve-pittz-window.py NEW_WINDOW_DIRECTORY saved-ownership/capture
python scripts/resolve-pittz-window.py NEW_WINDOW_DIRECTORY --verify
python scripts/probe-pittz-window-state.py NEW_WINDOW_DIRECTORY saved-ownership/capture NEW_SAMPLE_DIRECTORY
python -m unittest discover -s tests -p 'test_*.py'
```

Capture directories are fresh, immutable inputs after completion. The offline verifier checks retained source bytes, block identities, chain links, execution roots, all three shards, both boundaries and the exact 172,800,000 ms interval. It rejects any readiness flags. Interruption retains partial evidence but does not certify a completed window.

## Remaining work

Establish the finalized execution-boundary convention, obtain reliable complete transfer history, reconcile full historical holdings and replay ownership changes. Preserve uncertain cases as blocked. Marketplace coverage still requires supported-venue/noncustodial scope; the prior OOX and XOXNO reviews cover their canonical contract custody only. No Mainnet writes, real rewards, production deployment or new timed rehearsal are performed here.

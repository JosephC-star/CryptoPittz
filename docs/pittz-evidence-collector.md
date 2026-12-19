# Read-only Pittz evidence collector

This first collector stage saves public Mainnet observations for review. It does not build allocations, certify eligibility, publish a cycle, request signatures, or transfer tokens. It uses Python's standard library and existing rank, transfer-log and listing-event readers.

## Run

Choose a completed 48-hour interval. Use a fresh output directory each time:

```sh
python scripts/collect-pittz-evidence.py /absolute/path/fresh-capture \
  --start 2026-11-06T17:23:11Z --cutoff 2026-11-08T17:23:11Z
python scripts/collect-pittz-evidence.py /absolute/path/fresh-capture --verify
python -m unittest discover -s tests -p test_pittz_evidence_collector.py
```

These example dates are a historical rehearsal range, not a launch date. Collection owners are observed at capture time, even when the transfer interval is historical. No 48-hour wait is required to capture an already completed interval.

The directory contains exact response bytes, request URLs and timestamps, available response headers, SHA-256 checksums, current inventory diagnostics and `capture.json`. Inventory capture checks 5,310 Original and 1,395 Vice identities, embedded project ranks, required owner strings, counts before/after pagination, duplicate identifiers and an empty tail page. Address checksums are explicitly not verified at this stage. Collection pages are sequential observations, not an atomic ownership snapshot; unchanged counts cannot detect owners changing between requests.

Transfer capture retains the requested interval with a one-second buffer at each boundary, checks indexed counts and unique row hashes, retrieves distinct parent transactions with results/logs, and records collection nonces found in recognized NFT transfer logs. Raw `timestampMs` values remain available when supplied. It does not certify event ordering, destination-shard deduplication, finality or exhaustive chain coverage. Known listing events in those parents are observations only; no observed listing event does not prove an NFT was unlisted.

## Interpret the result

- `captured-with-coverage-gaps`: configured source reads and index checks completed. Eligibility and publication remain false.
- `capture-incomplete`: a fetch, validation or parent-log check failed. The retained partial evidence and error details remain available. Do not erase it to retry; choose another fresh directory.
- `--verify`: checks that retained files still match manifest checksums and the file list. It does not authenticate the provider, detect a coordinated rewrite of the manifest and all files, or certify source completeness. A partial capture can pass byte-integrity verification while retaining its incomplete status.

Interrupted captures start with an incomplete manifest. There are no automatic retries or overwrite/resume operations. Preserve the whole capture directory together. Network failures need a new capture, not a wallet reconnect.

## Remaining work

Historical ownership and listing anchors, complete marketplace coverage, finalized event ordering and cutoff reconciliation must be established before producing verified 48-hour eligibility evidence. These observations are intentionally not converted into the eligibility reviewer's `evidence: "verified"` input. Weekly allocation policy and the production start date still require final confirmation. This tool is independent of the Devnet claim-window rehearsal and does not alter the hosted claim page.

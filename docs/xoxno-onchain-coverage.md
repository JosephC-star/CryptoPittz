# XOXNO block-pinned collection evidence

This extends the existing saved ownership checkpoint and OOX state reader. It reads public contract views, not purchase/signing endpoints, and does not refresh the full ownership capture.

## Observed result

At saved Mainnet shard 2 block **43,472,508**, XOXNO's collection views reconciled **79 Original and 21 Vice Pittz**, exactly matching all **100 XOXNO-held NFT identities** in the completed ownership checkpoint. Four views per collection agreed on the saved block hash/execution root:

- `getTokenItemsForSale`: unique NFT nonces.
- `getTokenItemsForSaleCount`: number of listed nonces.
- `getAuctionsForTicker`: auction ID vector.
- `getFullAuctionsForTicker`: full stored auction records.

The historical account read confirmed the canonical address and recorded code hash. The invalid-block control returned a missing-header-nonce error rather than successful current state.

Contract: `erd1qqqqqqqqqqqqqpgq6wegs2xkypfpync8mn2sa5cmpqjlvrhwz5nqgepyg8`.
Block hash: `262a8f064ac182454cb2fba7ee5106ff5199f2675a922b0bbbfd2c0e445a8d7a`.
Execution root: `98406588cd733291c4cd798a0dd126ea0ea76adc62b9dfb99434b26df44fa6bf`.
Observed code hash: `J8oqTiLt86rehFG/pwzpd3sqL5McIhqNYnAQ6mvLZgg=`.

Together with the saved OOX result (25 Original, 22 Vice), the two canonical marketplace custody scopes total 147 Pittz at this block. The ownership checkpoint contains 191 contract-held NFTs overall, leaving 44 held by other contracts. These counts do not establish a global unlisted status for wallet-held NFTs or authorize rewards.

## Decoder and source

The published contract schema and view semantics were inspected at upstream commit `8be1eeb29d2fca0d413ef15c08e94ed87c336d49`:

- https://github.com/XOXNO/rs-marketplace/blob/8be1eeb29d2fca0d413ef15c08e94ed87c336d49/src/storage.rs
- https://github.com/XOXNO/rs-marketplace/blob/8be1eeb29d2fca0d413ef15c08e94ed87c336d49/src/views.rs
- https://github.com/XOXNO/rs-marketplace/blob/8be1eeb29d2fca0d413ef15c08e94ed87c336d49/src/auction.rs

The existing site's XOXNO auction decoder independently documents the same field layout. This review uses a separate strict decoder for top-encoded vectors and nested auction fields. NftBid (1) and Nft (2) are accepted for unit NFTs; SFT/unknown variants, malformed options, truncation, trailing bytes, duplicate identities/IDs and count/root mismatches block reconciliation. Prices remain decimal strings. Auction ID sets are retained independently: the reader does not infer an ID-to-NFT mapping from parallel vector positions.

The observed deployed code hash and decoded responses are retained. This does not constitute a reproducible-build proof linking that deployment to the published source commit, or an independent consensus/state proof.

## Run

Extract the completed ownership checkpoint, retaining its `capture/` and `recovery/` folders:

```sh
python scripts/review-xoxno-collection-state.py FRESH_QUERY_DIRECTORY capture \
  --capture --recovery recovery > xoxno-review.json
# Offline replay of retained responses:
python scripts/review-xoxno-collection-state.py FRESH_QUERY_DIRECTORY capture
python -m unittest discover -s tests -p 'test_*.py'
```

The shared read-only capture helper first revalidates the ownership source and recovery, then records ten fixed public requests: eight collection views, one invalid-block control, and one historical account read. It retains exact response bytes, payloads, URLs, statuses, timestamps, hashes and the source manifest hash. It uses a bounded response size and timeout; ordinary HTTP errors stop capture and remain in evidence. Only hardcoded OOX/XOXNO read-only view sets can be selected. The OOX reader's default behavior remains unchanged.

A successful review says `xoxno-custody-auctions-reconciled`. All publication, eligibility, global listing coverage and 48-hour continuity flags remain false. Stored auction records are not classified as currently purchasable: expired or future records still in contract custody remain subject to the existing contract-held exclusion.

## Remaining gates

Define and establish supported-venue coverage, including unsupported/noncustodial listing mechanisms. Resolve finalized common cutoff/execution boundaries and reconcile complete start-to-cutoff transfer/listing events for 48 elapsed hours. No new timed rehearsal, reward publication, Mainnet transaction, LP change or production deployment is started by this milestone.

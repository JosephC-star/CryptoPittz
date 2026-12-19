# OOX block-pinned collection auction evidence

The OOX HTTP index returned 403 in the previous listing capture. This development adds a public read-only contract-view alternative for the saved OOX custody scope. It does not bypass that API's access controls, send a transaction, require an API key/wallet signature, or change the website/contract.

## Observed result

At saved Mainnet shard 2 block **43,472,508**, `getAuctionsByCollection` returned 25 Original and 22 Vice NFT auction records. Their identities exactly matched all **47 OOX-held Pittz** in the completed 6,705-NFT ownership capture. The query responses and the historical contract-account read identified the same block hash and its linked execution root. An invalid future block selector returned HTTP 400 with a missing-header-nonce error.

- Contract: `erd1qqqqqqqqqqqqqpgqwp73w2a9eyzs64eltupuz3y3hv798vlv899qrjnflg`
- Block hash: `262a8f064ac182454cb2fba7ee5106ff5199f2675a922b0bbbfd2c0e445a8d7a`
- Execution root: `98406588cd733291c4cd798a0dd126ea0ea76adc62b9dfb99434b26df44fa6bf`
- Observed code hash: `2HH6A7jMdj4FTQhrySHVgLmGbXWvuDwcOOMs+5mOXp8=`

This establishes reconciled collection-view observations for the canonical OOX custody addresses at that saved block. It does not establish universal listing absence, unknown marketplace coverage, a finalized common cutoff, or continuous 48-hour ownership. Auction deadlines and other fields are retained without classifying each stored record as currently purchasable. Contract-held NFTs remain excluded under the existing policy regardless of purchase availability.

## Source and decoding

The pinned dependency `@oox-marketplace/sdk-core@0.1.1` embeds the OOX ABI, including the readonly `getAuctionsByCollection` view, its `variadic<Auction>` result, and the complete `Auction` field order. Primary source: https://unpkg.com/@oox-marketplace/sdk-core@0.1.1/dist/index.js . The dependency's API also uses `https://api.oox.art/v1/listings`; the public gateway view is a separate source.

The strict decoder consumes nested token/payment identifiers, u64 nonces/IDs/timestamps, BigUint quantities/prices, option/enum discriminants and address bytes. It rejects truncated/trailing bytes, malformed base64, unsupported enum/option values, non-unit NFT balances, duplicate auctions, wrong collections and inventories that fail exact custody reconciliation. Amounts are serialized as decimal strings. Unknown protocol/ABI changes must fail closed rather than generate empty listings.

## Run

Extract the completed ownership checkpoint with its `capture/` and `recovery/` folders. Then:

```sh
# Performs read-only POST VM queries and a public GET account query; output must be fresh.
python scripts/review-oox-collection-state.py NEW_QUERY_DIRECTORY capture \
  --capture --recovery recovery > oox-review.json

# Replay already retained query responses without network requests.
python scripts/review-oox-collection-state.py NEW_QUERY_DIRECTORY capture
python -m unittest discover -s tests -p 'test_*.py'
```

Before capture, the tool revalidates the full saved ownership checkpoint and its targeted recovery. It retains exact responses, request URLs/bodies, timestamps, statuses and checksums, and binds the query capture to the original ownership manifest hash. HTTP errors are retained and stop normal reads. The negative-control error is expected. A VM query POST executes a read-only view; it is not a signed on-chain transaction.

All outputs keep `publicationReady: false` and `eligibilityVerified: false`. A successful scoped result is `oox-custody-auctions-reconciled`. `responses-retained-review-required` in the query manifest only means HTTP capture completed; the separate review must also pass. Existing ownership snapshots are reused, not recaptured. Historical state retention still limits how long an old block can be queried.

## Remaining work

Reconcile XOXNO contract state at pinned execution blocks, define supported-venue coverage and handle unsupported/noncustodial listing mechanisms. Then establish start/cutoff boundaries and complete intervening event coverage before generating verified 48-hour eligibility. This milestone does not start a new timed rehearsal or authorize reward publication. It removes the need for the OOX HTTP index for this specific saved-custody check; it does not certify the entire listing pipeline.

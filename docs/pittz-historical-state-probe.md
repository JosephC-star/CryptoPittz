# Historical state capability probe

The next eligibility stage requires real historical ownership/listing anchors. Current owner observations and transaction availability are insufficient.

## Public gateway result

A read-only probe on December 4, 2026 UTC (December 3 Central) used Vice transaction `88e064a5171b3f05c6bd26693c75c66fb25298459e54fffcc077a777d6c48066`:

- Gateway Mainnet identity was checked.
- The transaction source block was shard 1, nonce 39,766,969, hash `970ad25a13f4dfa76918314316b94b1dda228f6ba176ede94e11c319dfa323a7`.
- A separate block lookup matched that nonce, shard and hash.
- The current sender account returned HTTP 200.
- The same account requested at that historical nonce returned HTTP 500 with an account database key-not-found error.
- An invalid future block control also returned HTTP 500.

This is an observed failed historical-state request, not proof of permanent unavailability across all providers or accounts. It is consistent with the public gateway's documented short retention window. It does not establish an NFT balance, starting owner, listing absence or eligibility. No source failure is converted into a zero balance or an unlisted state.

The [official deep-history documentation](https://docs.multiversx.com/integrators/deep-history-squad/) describes roughly three recent epochs of public historical account state, deeper history via suitably configured observers, and block-based rather than timestamp-based historical queries. [Proxy documentation](https://docs.multiversx.com/sdk-and-tools/proxy/) lists account NFT endpoints; their historical support still needs a separate validation. Documentation checked December 4 UTC.

## Reusable diagnostic

```sh
python scripts/probe-pittz-historical-state.py /absolute/path/new-probe \
  88e064a5171b3f05c6bd26693c75c66fb25298459e54fffcc077a777d6c48066
python -m unittest discover -s tests -p 'test_*.py'
```

The tool captures six raw responses, including HTTP error bodies, with URLs, timestamps and checksums. It checks transaction/block identity, requests current and historical account states, and sends an invalid block selector as a negative control. A provider returning successful current state for the invalid selector cannot pass. A successful historical response must identify the requested nonce and hash, and the negative control must indicate a block-related error. Ambiguous controls remain unconfirmed.

A confirmed account-block sample is only a provider capability result. The command deliberately exits nonzero on unsupported or unconfirmed history. Every result retains `publicationReady: false` and `eligibilityVerified: false`. Output directories cannot be reused. The tool uses fixed public HTTPS GET endpoints and never accesses a wallet or signs a transaction.

## Next evidence gate

To finish the historical November rehearsal, obtain a validated archive source for the needed shards and marketplace state, or recover independently verifiable original anchors with complete subsequent event coverage. Alternatively, a prospective run can capture anchors while they remain within supported history, but it still needs complete listing coverage and finalized event reconciliation. No new timed run, paid infrastructure, or production publication was started by this probe.

Before accepting any anchors, resolve the exact start/cutoff execution blocks per shard, validate historical NFT state query behavior, reconcile identities against the full inventory, and establish venue coverage. The existing collector and draft allocation report remain usable; this source gap does not require rebuilding the contract.

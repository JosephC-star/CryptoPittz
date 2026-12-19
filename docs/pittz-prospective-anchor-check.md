# Prospective ownership source check

## What worked

On December 4, 2026 UTC, a read-only Mainnet sample for Vice `PITTZVICE-c3ec94-02f3` returned unit balance `1` for its observed wallet at shard 1 block 43,415,946. The NFT response's block hash and state root matched the separate gateway block response. An invalid future block selector returned a missing-header-nonce error. This establishes a working recent NFT-state query sample, not a full collection snapshot or continuous ownership proof.

Block hash: `ff96f1ca5cb3f536a9525ed5e2f6ee16af8901127f8527c259bad3f456d98063`.
State root: `f32b21ca951233703d5fc2c47eeb5afcda518950394d539e10f3fd33932c6b23`.
The sample nonce was selected 20 blocks behind the lower of the observed node nonce and highest-final nonce. This sampling rule does not independently verify consensus finality or establish the correct execution boundary for an eligibility cutoff.

The raw request URLs bind the NFT response to wallet `erd1xnw82n5cdpzt3lu9yvu9urhvwfrhkcna9hhl5fc4pap4elc5hkcs85uavh` and the block selector. Response JSON alone does not identify the queried wallet. Retain that provenance with the raw bytes. The sample's initial current-NFT discovery and network status reads were retained, but their individual request-time descriptors were not recorded; they are discovery material, not historical ownership anchors.

## Review a saved sample

```sh
python scripts/review-pittz-nft-anchor.py CAPTURE_DIRECTORY PITTZVICE-c3ec94 755
python -m unittest discover -s tests -p 'test_*.py'
```

The reviewer consumes `recent-block.json`, `recent-nft.json` and `invalid-nft-control.json`. It checks Mainnet block identity, matching state root/hash/nonce, token identity, exact unit balance, and the negative control. It always keeps eligibility/publication false. It does not validate request provenance or certify all collection records; the complete pipeline must do those independently.

## Archive research result

The official [Time Machine resource](https://multiversx.com/builders/builder-tools/time-machine) links to [deep-history observer documentation](https://docs.multiversx.com/integrators/deep-history-squad/) and infrastructure source, not a verified ready-to-use public archive service. The documentation describes recent public state retention and archive reconstruction or archive downloads on request. No suitable November archive service was verified in this research. This does not establish that no such provider exists. No service subscription or infrastructure was provisioned.

## Next implementation gates

1. Resolve start/cutoff execution boundaries per shard and reconcile chain finality/execution semantics.
2. Capture block-pinned ownership for both complete inventories, with request provenance and identity/rank comparison. Current owners are candidate addresses only; transfers during enumeration need reconciliation.
3. Establish supported marketplace contract state and listing/event coverage. A wallet NFT balance alone cannot prove it was unlisted.
4. Retain anchors while recent state remains queryable, then reconcile all movements through cutoff, including same-second events and cross-shard copies.
5. Feed reconciled evidence into the existing eligibility reviewer and draft allocation report. Unknowns continue to block publication.

No new 48-hour rehearsal has started. This was a single recent-state capability sample. November historical account-state recovery remains blocked on an appropriate archive or independently verifiable original anchors. Existing contract tests and prior claim/settlement evidence remain usable.

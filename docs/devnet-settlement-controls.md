# Devnet settlement controls

The local publisher now includes **Settle unclaimed rewards** for the same configured cycle. This is a separate owner-initiated transaction, not another allocation batch. There is no contract upgrade, Mainnet path, real BONEZ transfer, unattended signing or automatic retry.

## Owner workflow

1. Start the updated local publisher using the existing manifest, publication journal and independently verified deployment hash. Keep the private session URL private. Connect the configured owner through xPortal.
2. After claims, select **Review settlement**. The software checks Devnet, deployed code, owner, reward token, fixed team, cycle commitment, accounting, pause state and the contract distribution clock twice. Before the deadline, while paused, or for an already closed cycle, it offers no transaction. A pending publication attempt must be reconciled first.
3. Review the actual unclaimed amount (`budget - successful claims`), fixed team, nonce, exact `expireCycle` call and maximum test-EGLD fee. Approve the one settlement transaction explicitly in xPortal. If the remainder is zero, the call closes the cycle without a token payout.
4. Select **Reconcile settlement**. Completion requires the exact successful transaction receipt, closed cycle, matching expired amount, unchanged reserve, and the finalized test-token payment to the fixed team. An emitted but pending cross-shard payment remains unresolved.

The transfer verifier currently supports the direct fungible ESDT transfer-result format used by this deployed Devnet contract and fixed team. Missing, malformed, unsupported, duplicate or mismatched payment evidence blocks completion for investigation; it does not infer a payout from a wallet balance change. A cycle already closed by another caller is displayed as closed on chain, not automatically marked as a verified local settlement.

## Durable recovery

The existing publication journal is preserved. Settlement uses a separate sibling file: `PUBLICATION_JOURNAL.settlement.jsonl`, plus its temporary exclusive `.lock` file. Both journals must be outside served assets and backed up. Settlement preparation is flushed to disk before the wallet opens. The browser retains a separate settlement stop marker.

If a response is lost, reconcile first. A submitted hash can be recovered from wallet history and attached with **Record settlement hash**. A canceled signing request may be reviewed explicitly as an exact same-nonce retry after dismissing old wallet prompts. Both nonce sources, the unchanged call/amount/reserve, simulation and fresh chain checks remain required. A consumed nonce, conflicting receipt, failed execution, wrong payment, stale lock or incomplete journal stays blocked for investigation. Do not delete the journal or advance the nonce to bypass it.

The authenticated loopback HTTP bridge retains the existing host/origin/session checks, request-size limit, operation lock and one-time send grant. The wallet adapter accepts `expireCycle` only in its explicit settlement mode; publication mode retains its original endpoint allowlist. The browser sends no private keys or signatures to the local server.

## Running the existing rehearsal

From the operator checkout, use the existing Cycle 3 manifest and publication journal:

```sh
npm ci --no-audit --no-fund
npx vite build --config vite.publisher.config.js
node scripts/publication-bridge-server.mjs examples/claim-publication/manifest.json \
  publisher-runtime/cycle-3.jsonl 'o577Ah49DBb/zVB6D3H/IGVwB6loRTg9egNJrjBuiI8=' \
  dist-publisher 4317
```

Keep the original `publisher-runtime` journal directory. Stop an older bridge process before starting the updated one on port 4317. Do not replace a running server by deleting its journal. Open the fresh private session URL printed by the server in Chrome. If the owner checkout does not yet have the development branch updates, update that checkout before rebuilding; this change has not been merged into production.

Cycle 3's existing claim window is December 10, 2026, **10:59:21–11:19:21 AM America/Chicago**, subject to the contract's distribution clock. The software uses that clock, not a device countdown, to authorize expiration. This is a Devnet rehearsal window, not the production launch date.

## Validation and limits

Focused tests exercise the deadline boundary, pause, cycle/manifest/accounting mismatch, Mainnet/real-token rejection, fresh double reads, zero remainder, exact cross-shard payment proof, journal-before-signing, changed amount while signing, pending recipient execution, missing proof, reserve mismatch, lost preparation acknowledgement, same-nonce retry, one-time send grants, receipt mismatch, failed execution and restart recovery. The Devnet publisher build is checked. Wallet interaction and the rendered controls still need the planned browser/xPortal rehearsal; automated tests inject wallet responses.

A read-only check on December 8, 2026 at 08:23 AM Central found Cycle 3 sealed, not closed, unpaused, 50 PITTZTEST allocated, zero claimed, zero expired and zero free reserve. It correctly returned `waiting-for-deadline`. The transfer verifier also accepted the historical successful Cycle 2 team payment of 40 PITTZTEST, parent transaction `8352c313d0c3ad3afdaebd20c95a378708e1d0dd5bb7599e8e3ee4b176a6651e`, recipient result `d97aceb1d5e750a1a502c2c749f0a202c5bdb1e2b18a7d68b9e16a4c2a24cc41`. This validates compatibility with that observed receipt format; it is not a new settlement or proof of future execution. Every real attempt still rechecks its own current state and receipt.

No wallet was connected, transaction signed or sent, contract changed, or site deployed while implementing these controls. Production policy, Mainnet release and the larger publishing rehearsal remain separate work.

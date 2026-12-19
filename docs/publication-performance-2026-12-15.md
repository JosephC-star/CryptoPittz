# Publishing wait-time investigation — December 15, 2026

## Findings from source and the observed rehearsal

The retained rehearsal has 833 recipients and 19 publication transactions. Each `checkPublication` reads every wallet twice: 1,666 wallet queries, plus identity and contract queries. Reviews, preparation, pre-send checks and receipt reconciliation repeat that full verification. This is a substantial application-side source of waiting; the investigation does not establish that all delays are caused by the network or xPortal.

Two additional application problems made the experience worse:

- The browser aborted publication API requests after 120 seconds. The Node server could continue and record preparation after the browser stopped waiting. The subsequent wallet prompt would not open, and recovery would be required.
- A wallet review expired after 180 seconds from its creation, including time spent waiting for the server's preparation scans. The wallet could reject it before opening xPortal. A same-nonce pre-send recovery also performed an unnecessary second full scan immediately after the recovery check had already verified nonce and contract state.

## Changes

- Run independent reads with at most eight workers instead of four. Preserve manifest order, both complete wallet passes, the final identity check, state comparison and failure draining. There is no allocation cache, skipped wallet, or increased batch size.
- Reuse the fresh state returned by the same-nonce recovery check for the immediately following call comparison. The original nonce checks remain. This removes one full scan from that recovery's pre-send stage.
- Add authenticated read-only progress and timing information while exclusive operations run. The page shows elapsed time, wallet pass, completed wallet reads and distinct preparation/signing stages. Progress reads never authorize signing or sending.
- Show the review expiration countdown and disable expired approval cards.
- After the server durably records preparation, refresh the wallet review with fresh account/protection/fee and gas checks. The exact prepared nonce and transaction specification must match. The signing lease starts after this refresh; this does not renew an already signed transaction or release an uncertain attempt.
- Allow up to ten minutes for the browser to await publication operations instead of prematurely aborting at two minutes. Individual network reads retain their existing timeouts. A timeout remains an uncertain outcome, not permission to retry.
- Repeat wallet and signed-payload checks after the server's pre-send scan, immediately before the single send.

No contract, token allocation, eligibility rule, cycle date, journal format, wallet approval requirement, or production configuration changed. No transaction was signed or submitted during this investigation.

## Verification and practical limits

All 573 local tests pass and the publisher production build passes. Added checks cover expiration before preparation, preparation taking longer than the initial lease, durable preparation before wallet renewal, changed nonce rejection, one scan per recovery send check, read-only progress during a mutation lock, and complete bounded wallet reads with ordered output and drained failures. The adapter is compiled by the build; a fresh live xPortal rehearsal is still needed to measure end-to-end latency.

Reproducible synthetic benchmark:

```bash
node scripts/benchmark-publication-reads.mjs
```

An 833-wallet fixture with a synthetic 4 ms delay per read used 1,700 total queries and 1,666 wallet queries in both runs. Four workers took 1,897 ms; eight took 993 ms, approximately 48% less time. This is a local synthetic comparison, not a measured Devnet speedup or a weekly completion-time promise. The benchmark generates fake wallet addresses and does not access the network, wallet or journals.

Full scans remain expensive. There are still 19 separate publication approvals. Network throttling, gas simulation, xPortal session delivery and human approval latency can still affect completion. If the updated flow is still slow, use the displayed stage timings to choose the next optimization rather than bypassing checks or assuming this is a Devnet-only problem.

## Resume safely

Stop the existing parent server only after any old phone approval prompts have been dismissed and no submission is in progress. Preserve all journals and the saved cycle package. Pull the development branch, rebuild, restart the same deployment bridge with the same setup folder, and reopen the saved publishing operator. Reconnect/acknowledge the package as required for the new session. Check the journal before resuming; unresolved attempts require receipt recovery or explicit same-nonce review. Do not archive or reset a cycle package once publication has begun.

## Follow-up: intermittent network reads

After loading the performance update, the publisher's recovery and dashboard both reported `fetch failed` before a transaction review appeared. A direct terminal probe timed out against the Devnet API, while the gateway returned HTTP 200. A subsequent API owner-account probe returned HTTP 200, but the operator's next recovery still failed. This does not establish a persistent API outage, an xPortal fault, or a specific networking cause.

The server's publication/recovery/dashboard read transport now identifies the failed host and path, read-only VM view name when applicable, HTTP status, timeout, or nested transport codes (for example `ENETUNREACH` or `ETIMEDOUT`). It omits response bodies, request arguments, query strings and credentials from displayed errors. It does not introduce automatic retries, alternate trust sources, or signing/submission behavior. The next stopped review should therefore provide evidence for diagnosing the actual failing endpoint rather than a generic fetch message.

This follow-up is server-only: pull the branch and restart the same server; the existing publisher build does not need rebuilding for these diagnostics. Keep the pending journal and cycle package unchanged.

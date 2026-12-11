# Guided first rehearsal cycle setup

The localhost deployment page now includes **Prepare the first rehearsal cycle**. It uses the retained operator-review package already loaded by the existing server. No additional upload, timestamp conversion command, binder command, or publisher launch command is needed for this first-cycle handoff.

This version is deliberately limited to the first cycle of the retained larger Devnet rehearsal. It does not capture new eligibility, reuse the historical dataset as a fresh weekly entitlement list, choose a production start date, or configure later weeks automatically. A future weekly workflow still needs a newly reviewed source package for each applicable cycle.

## Owner flow

1. Review the saved source cutoff, positive recipients, test budget and source limits. Expand the allocation table to search wallets and page through 25 rows at a time. This preview is available even while deployment is blocked.
2. Complete and verify deployment, schedule and reserve funding. Until then, date review is disabled.
3. Enter an explicit opening and deadline in **America/Chicago**. The browser converts Central time independently of the device timezone. Nonexistent spring-forward times, duplicated fall-back times, invalid dates and incomplete inputs are rejected.
4. Select **Review cycle configuration**. The backend independently verifies the exact saved source/WASM, new deployment identity, unused first cycle, reviewed schedule and full reserve. At least three hours of publication lead time must remain on the contract distribution clock; the maximum claim window remains six days and one hour.
5. Review the final Central/UTC dates, contract, test budget, recipients, publication transaction count and manifest digest. Check the acknowledgement and save. The backend repeats the setup and lead-time checks before committing the exact reviewed package.
6. Select **Prepare publishing operator**, then open its private link. The operator starts on another automatically selected localhost port, with the configured manifest and operator-review package already bound. Review/acknowledge its allocations before signing individual publishing transactions in xPortal. Saving dates or opening the operator never signs or broadcasts anything.

## Durable handoff and recovery

The configuration record is `DEPLOYMENT_JOURNAL.cycle.json`, outside served assets. It stores the exact reviewed settings and digests; the full configured package is regenerated from the already validated retained source. The file is written with mode 0600 and committed through an exclusive atomic link after file synchronization. An existing package is never overwritten. A lost confirmation response can be recovered by reloading status; it does not require saving again.

Publishing uses `DEPLOYMENT_JOURNAL.cycle-publication.jsonl` and its separate settlement journal. Preserve the deployment, setup, cycle configuration and publishing journals together with the retained source bundle. On a server restart, the saved package can reopen its publishing operator without resetting dates or pending attempts. Current contract checks still run in the publisher's normal review/reconcile flow; reopening a saved package is not fresh signing authorization.

The publishing session URL is private and returned only over the authenticated localhost API. The child server binds 127.0.0.1, gets its own session token and uses the existing operator transport protections. Repeated open requests in the same server session reuse the same publisher. Stopping the parent process stops its local child servers; no background wallet automation is installed.

Unknown request fields, keys/signatures, malformed source searches, changed settings, stale review tickets, incorrect acknowledgement digests, insufficient reserve, pauses, expired lead time and corrupt saved records all stop progress. Read-only status/source routes may run concurrently; mutation/signing gates remain serialized.

Local verification covers time conversion, review/save/restart, exclusive saves, contract/clock/reserve changes, HTTP authorization and the complete authenticated handoff into the publishing operator. Live date binding and publication still require the new Devnet deployment and available contract query services.

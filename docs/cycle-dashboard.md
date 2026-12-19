# Local Devnet cycle dashboard

The existing deployment/setup page and configured publishing operator each include a read-only dashboard. They use the current private localhost session; no separate service or wallet approval is needed to view the overview.

## What it shows

- **Publishing:** verified local journal steps and allocation batches, total planned steps/batches, and planned recipient count. A pending attempt is shown separately and does not count as verified. Aggregate allocation amounts alone do not certify wallet eligibility or batch correctness.
- **Rewards:** allocated atoms, claimed contract total, remaining unclaimed allocations (`allocated - claimed - expired`), and expired team amount. Before settlement reconciliation, the team amount is labeled as an on-chain contract total; only a completed settlement journal permits the “Team transfer verified” label. These totals are test tokens, not real BONEZ.
- **Timing:** opening, deadline and current distribution clock in America/Chicago. The contract clock determines the phase; the computer's wall clock does not open or close claims. Pauses can delay the window.
- **Next action:** unresolved publishing or settlement attempts take precedence over new steps. Otherwise the dashboard points to allocation review, cycle creation, the next allocation batch, sealing, waiting/open claims, settlement, or next-cycle configuration as appropriate. Links only scroll to the existing controls; they never sign, submit, acknowledge a package, or retry a transaction.

On the fresh deployment page, the dashboard instead tracks deployment and the two setup steps and shows the retained planned publishing count. Claim totals remain unavailable until a configured cycle is opened in the publishing operator. It does not silently display the old Cycle 3 as the new rehearsal.

## Refresh and verification

The cycle endpoint checks network, address, owner, immutable deployment metadata, code hash, token metadata and constructor views before and after aggregate snapshots. It binds the cycle commitment and window to the configured manifest and rejects inconsistent accounting or changing snapshots. It reads no per-wallet allocation views. Existing transaction review still performs its full required wallet checks and signing-time validations.

The dashboard refreshes on initial load and after operator state changes; **Refresh dashboard** requests a fresh snapshot manually. Each successful read shows its check time. A failed refresh clears previous live totals and reports unavailability; it does not replace missing data with zero or keep old totals labeled as current. Read-only dashboard requests do not acquire the transaction-operation mutex, so a slow dashboard read does not block transaction reconciliation. Journal writes and signing gates retain their existing serialization.

`POST /api/dashboard` is authenticated with the same localhost host/origin/session requirements as the other operator routes. It writes no journal entries and accepts no keys or signatures. Corrupt journals or contradictory journal/on-chain progress stop the view rather than inventing a completion state.

Local tests cover phase boundaries, partial publishing, exact atomic arithmetic, recovery priorities, unavailable reads, deployment mismatches, no wallet scans, bootstrap stages and authenticated HTTP access. Live viewing on the new contract remains dependent on the new deployment and Devnet query availability.

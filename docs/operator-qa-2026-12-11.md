# Operator QA — December 11, 2026

## Observed in the owner's Chrome session

The deployment/setup application was loaded at localhost port 4319 with the retained larger rehearsal package. The owner wallet was disconnected; no wallet connection, signature, deployment or token transfer was requested in this pass.

- Dashboard correctly showed deployment needed, 19 planned approvals, 17 allocation batches, 833 planned wallets and unavailable live reward totals.
- Next-action link scrolled to the deployment settings heading.
- Dashboard refresh retained the correct pending phase and unavailable totals.
- Page reload recovered private-session access and displayed an idle deployment journal without resetting saved journal progress. Wallet connection persistence was not tested because no wallet was connected.
- Allocation page 2 displayed 25 different rows; the page indicator advanced from 1/34 to 2/34.
- Searching the exact first displayed wallet returned one matching row and one page.
- An unmatched search returned zero rows. This exposed a missing empty-state explanation.
- Cycle date labels explicitly used Central time, and the cycle review button remained disabled while deployment, schedule and funding were unverified.

## Fix from this pass

Added an explicit “No matching wallets” message, matching-row count/range, and clearing of old results when the search text changes. Search input is disabled during its pending request so old responses cannot be mistaken for a new query. The updated build passed. This small UI fix still needs to be loaded and rechecked in the owner's browser after the next pull/build/restart; the browser observations above were made on the previous build.

## Full retained dataset check

Read all 34 source pages through the configuration controller without network calls or signing. Confirmed 833 distinct wallets, eight rows on the last page, 6,514 qualifying Pittz and 50,000,000 six-decimal atoms (50 PITTZTEST) in total. No duplicate or omitted positive-allocation wallets were found. This confirms pagination and totals for the saved historical dataset, not fresh eligibility for a production cycle.

## Updated gas-estimation diagnosis

The deployment estimate still returned API HTTP 400 carrying an upstream nginx HTTP 500; direct gateway estimation also returned HTTP 500. However, two unsigned control estimates succeeded:

- Zero-value self-transfer: HTTP 201, 50,000 estimated gas units.
- Existing contract `getDistributionTime` call: HTTP 201, 2,435,384 estimated gas units.

A similarly sized 24,000-character memo estimate failed with the same upstream error as deployment. This narrows investigation toward large estimation payloads; it does not establish the precise cause or prove a platform-wide outage. Earlier broad service-outage wording should be read with this qualification.

The original successful deployment receipt is `f108d0eb025f89a86107bbe1597fe5e928e04304e21640d596345828a2fb611a`. Its data length is 23,958 bytes, gas limit 45,000,000 and recorded gas used 40,541,140. The current deployment sender, receiver, zero value and full payload match that successful receipt exactly. The current reviewed cap remains 60,000,000. Historical success is useful diagnostic evidence; it does not replace the required fresh estimate or authorize another deployment.

All probes were unsigned cost/simulation requests or public reads. No send/broadcast endpoint was called. The live larger rehearsal remains blocked at deployment estimation.

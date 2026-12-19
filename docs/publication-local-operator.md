# Local Devnet publishing operator

The browser-to-journal connection is implemented as a dedicated loopback HTTP
server plus a separately built operator page. The normal website build and
Netlify previews do not include this entry. No hosting settings, production
contracts or wallets are changed by building it.

## Start on the operator's computer

Use Node 22+ and the development branch. Retain the journal outside the build
folder, back it up durably, and keep a single operator/server for that cycle.

```sh
npm ci
npx vite build --config vite.publisher.config.js
mkdir -p publisher-runtime
node scripts/publication-bridge-server.mjs \
  /absolute/path/to/reviewed-manifest.json \
  /absolute/path/to/publisher-runtime/cycle.jsonl \
  VERIFIED_DEPLOYED_ACCOUNT_CODE_HASH
```

On Windows, create the folder normally and use absolute Windows paths quoted
when they contain spaces. The Node server itself uses portable filesystem paths;
the journal fsync behavior must be checked on the operator's filesystem.
The terminal prints a private session URL on `http://127.0.0.1:4317`. Open it in
a browser **on that same computer**. A server running in ChatGPT's execution
workspace is not automatically reachable at localhost on Joe's computer.
The printed capability is a secret for that local session; do not share it,
commit it or put it in screenshots. It goes into session storage and is removed
from the address bar. Restarting the server generates a new capability.

The code hash is the independently verified deployed account codeHash, not the
WASM SHA256. No real/private signing keys belong in the server, journal, manifest
or command line. The repository mock example is not an approved publication:
confirm its future times, source evidence, owner/team and cycle before any
controlled live Devnet test. Production eligibility and policy remain unfinished.

## One reviewed transaction

1. Open the private local URL and connect the configured owner using xPortal.
2. Review the next step. The wallet checks its nonce, guardian and test-EGLD fee,
   builds the exact zero-value call and checks cost simulation. Inspect the
   displayed endpoint, nonce, maximum fee and full payload.
3. Click **Approve this step in xPortal**. The server rechecks live state and
   durably records the attempt before the browser requests a signature.
4. After signing, the wallet and server recheck state. The server grants a single
   send. The browser sends once, retains the hash, and attaches it to the journal.
5. Click **Reconcile submitted step**. The server reads the gateway receipt,
   verifies call/nonce correspondence, then checks contract-state progress. Only
   then may the next step be reviewed. No timed polling sends another transaction.

If signing was canceled or the outcome is unknown, do not clear the journal or
browser storage to retry. A submitted hash can be recovered from wallet history
using **Record recovered hash**, then reconciled. A captured hash is retained in
local storage if its journal acknowledgement is lost. Restart/reload cannot erase
a recorded attempt from disk. An attempt with no known submitted hash deliberately
requires operator investigation. See [Canceled signing retry](publication-canceled-signing-retry.md) for an explicit exact-call, same-nonce review; there is no automatic abandon/reset.

## Boundary and verification

The server binds only 127.0.0.1, checks Host and exact browser Origin, requires a
random bearer capability, rejects non-JSON/unknown request fields, serializes API
operations, and provides no CORS access. It serves only its HTML and assets,
resolving paths against the asset directory; it does not serve journals or source
files. It accepts neither signed transaction bytes nor wallet secrets. The page
uses a separate SDK storage namespace. This is a local single-operator tool,
not a remotely hosted multiuser administration service. Do not expose its port
through a tunnel or bind it to a public interface.

The build and automated checks passed in the development environment. The HTTP
integration tests exercise the actual server, browser controller, local journal
and receipt reconciliation with a **simulated wallet**, including lost prepare
and hash-attachment acknowledgements and state changes while signing. The SDK
adapter is compiled into the operator build. Live xPortal signing, the rendered
operator screen, local CSP/WalletConnect compatibility and receipt finality still
need a controlled acceptance check on the operator's computer. No live transaction
or new waiting-period rehearsal was performed for this change.

```sh
node --test tests/publication-bridge.test.mjs \
  tests/publication-submission.test.mjs tests/publication-receipt-journal.test.mjs \
  tests/reserve-publication-check.test.mjs tests/reserve-publication-plan.test.mjs \
  tests/pittz-claims-page.test.mjs scripts/test-devnet-claim.mjs
```

The existing ownership collector/evidence, final schedule, zero-eligible policy,
active claimant-page cycle selection, production token variant and settlement
operation are separate remaining work. This wiring does not mark them complete.

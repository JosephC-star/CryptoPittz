# Claim-only completion assessment — December 3, 2026

## Decision summary

The payout mechanism and the website's connected, already-claimed display work
on Devnet. The weekly ownership-data-to-publication process is not a finished
operational system. Remaining work is implementation and a small number of
targeted acceptance checks, not repeated runs of the same claim deadline.

Scope: weekly BONEZ claims for qualifying Pittz, with unclaimed cycle rewards
settled to the fixed team wallet. No LP, games, staking deposits or new features.
Preserve the owner-confirmed weekly/6.3-year correction; the older biweekly and
6.9-year notes are superseded. Launch date remains unconfirmed.

Reviewed repository: development commit `22eb74e9aa10e54c5d5d680bc58461c2d4b720e1`.
The hosted page is isolated in unmerged PR73, commit
`aef94cf22ced9ad2eb77b23d55f5088b44a412a1`, based on current main.

## Reuse inventory

| Piece | Evidence / source | Actual limit |
| --- | --- | --- |
| Reserve, claims and team settlement | `contracts/pittz-claims-weekly-devnet/src/lib.rs`; December 3 cycle 2: 60 claimed, 40 settled, 50 reserve | Test-token-only build; no Mainnet release |
| Same-wallet 48-hour replay, custody/listing exclusions, snapshot entitlement | `scripts/practice-staking-payout.mjs:replayHolding` | Consumes normalized evidence; does not collect or independently verify it |
| Inventory identity/rank review | `scripts/claim-only-eligibility.mjs` | Always `publicationReady:false`; `verified` flags are supplied inputs |
| Integer allocation, Vice 6/5 weighting, deterministic rounding | `public/staking-preview/model.js:allocate` | Tier weights and eligible-only denominator belong to a draft model |
| Nine-calendar-month halving schedule | `public/staking-preview/model.js:schedule` | Default historical date, 2,301-day convention and six-decimal units need final reconciliation |
| Transfer/listing evidence readers | `scripts/audit-staking-transfer-range.py`, `scripts/replay-staking-listings.py` | Read captured files; not a complete scheduled collector |
| Website claim integration | PR73 `/claims-devnet.html` | Desktop xPortal pairing, real closed/claimed reads, refresh and responsive width verified; page-origin signing still unverified |

Historical evidence archives remain useful development inputs. They are not a
current weekly snapshot. This assessment did not download or recertify every
archive; it traced the current source and previously recorded rehearsal results.

## Concrete unfinished work

### 1. Make ownership and listing collection repeatable

Provide complete ownership/listing anchors and finalized movements for both
collections over the elapsed 48-hour window. Handle page boundaries, retries,
duplicates, escrow returns, failed-parent result movements and supported market
events. Retain raw responses and a cutoff reconciliation so a reviewer can check
the resulting normalized evidence. Missing/conflicting data must stop publication.

The inspected website branch has the replay/readers but no complete scheduled
collector producing those inputs. Render's existing service is
`bonez-flip-devnet-worker`, configured to run `prototype/render_entrypoint.py`.
The entrypoint starts the reveal supervisor for the BZTEST coin-flip pilot; it is
not the weekly claim publisher. No worker settings, secrets or running process
were changed. Other unpublished source may be reusable, but was not established
by this inspection.

### 2. Replace practice bridges with a reserve-aware publisher

The current practice fixture builder is hardcoded to November 8–10 evidence and
Week 1. It is not a general weekly publisher. The older
`scripts/build-devnet-claim-plan.mjs` funds a payable `createCycle` directly; that
is incompatible with this reserve contract. Preserve it as historical prototype
code, and do not use its funding step for the weekly deployment.

The required order is:

1. Once: append the approved schedule in batches of at most 50; fund the full
   schedule through `fundReserve`.
2. Each week: review an evidence-bound allocation manifest; call zero-value
   `createCycle`; publish allocations in batches of at most 50 wallets; verify
   per-wallet and aggregate on-chain values; seal only the matching complete set.
3. After the deadline: call `expireCycle`; verify the actual team-wallet transfer,
   closed status and reserve reconciliation.

The adapter needs saved progress and on-chain reconciliation before retrying a
batch after an uncertain submission. An example historical 823-wallet allocation
requires 17 allocation transactions plus create/seal (19 owner transactions), then
one permissionless expiry transaction. This is a historical sizing example, not
a forecast of next week's holders. Multiple transactions may be grouped for
wallet review, but an implemented/reviewed batching flow is still needed.

### 3. Finalize and configure the real-token release

The deployed source deliberately rejects tickers other than PITTZTEST. It cannot
pay real BONEZ as-is, and the deployed weekly contract is nonupgradeable. A
production-configured variant and a separate deployment are required, preserving
the tested payout logic rather than redesigning it.

Reconcile the real token identifier/decimals, fixed team recipient, approved
33m budget table, tier weights/denominator and exact end-date convention before
funding. The draft schedule sums to 33m across 329 cycles under its present
2,301-day assumption. That calculation does not approve the assumption or
replace the owner's confirmed rates. Recover the original rate decisions before
asking for any genuinely missing decision; do not silently normalize new rates.

### 4. Finish page acceptance and weekly cycle selection

The preview recognizes Joe's wallet and displays 60 already claimed, team 40 and a
disabled claim button. A successful transfer was tested through the official
wallet, not through this new page. One positive page-origin signing/receipt check
remains; another full contract rehearsal is not needed merely to repeat expiry.

The page currently selects cycle 2 at build time. It needs an approved active-cycle
publication mechanism so operators do not edit code/redeploy each week. Bind that
selection to the fixed contract and verified cycle; never accept arbitrary token,
recipient or contract substitutions from a URL.

If pause/resume remains supported, calendar labels also need checking: contract
distribution time subtracts cumulative pauses, while the current page formats
stored opening/deadline integers directly as wall-clock dates. The current
unpaused rehearsal is correct; paused calendar displays are not established.

### 5. Define who performs the weekly operations

The blockchain does not initiate transactions by itself. Expiry is permissionless
and always transfers to the fixed team wallet, so a separately funded low-value
sender could settle cycles without the owner's publishing key. Creating and
publishing allocations currently require the contract owner.

An owner-reviewed weekly run is a possible smaller first release; it still needs
the collector and safe publisher. Fully automatic publication additionally needs
an authorized signer, funding, scheduling, monitoring and recovery ownership.
This is a client operating-responsibility decision, not an obligation for Clemons
Web Co. to hold or maintain the client's signing key. Do not change the agreed
automation level without discussing it with the owners.

## Two workflow cases to resolve before release

- Snapshot versus opening: the Wednesday midnight snapshot must be collected and
  processed before allocations can be published. The contract requires creation,
  allocation and sealing before opening. The publisher therefore needs a defined
  opening after snapshot processing; it cannot use the same instant for both
  while also waiting for snapshot finality.
- Zero eligible wallets: the model returns the budget as unallocated, but sealing
  currently requires allocations to equal the full budget, and expiry requires
  a sealed cycle. A zero-eligible-week policy and compatible handling are needed.
  Silently assigning a fake holder or redistributing an unapproved amount is not
  a solution. A nonzero cycle 2 rehearsal does not cover this case.

## Focus for the rest of today's assessment

First implement an unsigned, reserve-aware publication plan from an explicit
allocation manifest. It can be developed offline using existing examples, without
another 48-hour wait, deploying a new contract or moving tokens. Then assess which
collector pieces can supply that manifest and identify the remaining owner
decisions. Keep optional admin dashboards, LP and additional live rehearsals out
of this work block.

Timebox the publisher assessment/implementation to one focused 2–4-hour block;
this is a work budget, not a promise of production completion. If data collection
or signer operations remain substantial afterward, preserve the working source
and hand it to a MultiversX specialist rather than accepting unlimited support.
Do not quote the earlier 1–2-week estimate as a validated launch commitment.

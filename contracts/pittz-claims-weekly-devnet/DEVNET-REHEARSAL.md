# CryptoPittz claim-only Devnet rehearsal

Status: prepared for signing. No Devnet transactions have been submitted for this build.

## Inputs

- Devnet chain ID `D` and gateway `https://devnet-gateway.multiversx.com`.
- A fresh, gas-funded Devnet owner wallet with 150 fungible test tokens.
- Separate Devnet wallets for holder A, holder B, an unallocated caller, and the fixed team recipient. Fund wallets that submit transactions with Devnet EGLD for gas. Use an ordinary account for the team and verify the address independently.
- Devnet reports `PITTZTEST-db8f43` as a six-decimal fungible token. Verify the owner has the required balance. If using a freshly issued replacement, use the PITTZTEST ticker and six decimals and update all references consistently.
- Confirm the package checksums. Use the new WASM and ABI from `output/`.

## Deploy and fund

Use the current mxpy CLI. Keep signing credentials local. Substitute only public rehearsal inputs and locally held test credential paths. Example deploy command:

```sh
mxpy contract deploy --bytecode=output/pittz-claims.wasm \
  --pem="$PITTZ_DEVNET_OWNER_PEM" \
  --arguments str:PITTZTEST-db8f43 "$PITTZ_DEVNET_TEAM_ADDRESS" \
  --metadata-not-upgradeable --gas-limit=45000000 \
  --proxy=https://devnet-gateway.multiversx.com --chain=D --send
```

Wait for a successful receipt, record the newly deployed address and transaction hash, then verify `getTeamWallet`, `getRewardToken`, and the non-upgradeable metadata. Use the fresh contract address for all following steps. Inspect the final execution result, including smart-contract results, before continuing to the next operation.

| Caller | Endpoint | Arguments or payment | Expected result |
| --- | --- | --- | --- |
| Owner | appendSchedule | 100000000, 50000000 atoms | Schedule total 150000000 |
| Owner | fundReserve | A single nonce-zero PITTZTEST payment of 150000000 atoms | Schedule locked, reserve and balance both 150000000 |
| Owner | createCycle | ID 1, future opening, deadline, manifest SHA-256 as 32 raw bytes | Cycle budget 100000000, uncommitted reserve 50000000 |
| Owner | addAllocations | ID 1, A and 60000000, B and 40000000 | Allocated total 100000000 |
| Owner | sealCycle | ID 1, before opening | Cycle sealed |

For `fundReserve`, use a fungible ESDT transfer-and-call to the new contract. With raw transaction data, encode it as `ESDTTransfer@<token ID as UTF-8 hex>@<150000000 as unsigned big-endian hex>@<fundReserve as UTF-8 hex>`. Send zero native value. For `createCycle`, store the exact test manifest bytes containing the cycle ID, token, timestamps, public addresses and allocations, then hash those bytes. Record the digest and verify `getManifest` and both allocations before opening. Leave enough time for finality and all signers. A short Devnet-only window, such as 15 minutes, will exercise the endpoint boundaries.

## Claim and settle

1. Before opening, verify a claim fails. During the window, A claims cycle 1. Verify the balance delta is 60 tokens and `getClaimedTotal(1)` is 60000000. A duplicate claim and an unallocated wallet claim should fail without changing balances.
2. Try expiration before the deadline. It should fail. Pause during the claim window, check both claims and expiration are blocked, then resume and record the new wall-clock deadline. Use `getDistributionTime` to locate the boundary.
3. B leaves the 40-token allocation unclaimed. Once the distribution time reaches the deadline, B's claim should fail. The unallocated caller calls `expireCycle(1)`. Verify 40 tokens reach the fixed team wallet, the caller receives zero test tokens and `isClosed(1)` and `getExpired(1)` report true and 40000000. Repeat expiration and verify no second payout. Record addresses' starting balances so reconciliation uses balance deltas.
4. Reconcile 150 funded = 60 to A + 40 to team + 50 in reserve. Verify the contract balance and `getReserve` both equal 50000000 atoms. Save final receipts, transfer results, gas use and state-query outputs.
5. Stage cycle 2 with the remaining 50-token budget and an opening at least `getNextPittzOpens`. For a shorter smoke rehearsal of the fully claimed case, use a separate fresh deployment and a single-cycle schedule. Allocate and claim every atom, then expire after the deadline. Team balance should stay flat. The local scenarios already exercise settlement with another cycle's budget committed.

Use separate Devnet shard accounts where practical to check settlement and final transfer results across shards. This rehearsal uses mock allocations. A separate eligibility rehearsal with historical NFT evidence is needed before treating the 48-hour rule or listing exclusions as validated.

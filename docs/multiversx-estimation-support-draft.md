# Support draft: larger Devnet cost-estimation requests return nginx HTTP 500

Prepared December 11, 2026. This is a draft for review, not a submitted issue or support message.

## Ready-to-copy report

We are testing a Devnet-only contract deployment and cannot obtain a fresh gas estimate for the full request. Small estimation requests succeed, but a same-sized plain memo fails in the same way as deployment. The official JavaScript SDK (installed `@multiversx/sdk-core` 15.4.1) also reproduces the deployment failure.

At `2026-12-11T22:05:45.740Z` we compared three documented/public routes with the same current sender nonce:

| Route | 390-byte small request | 32,344-byte plain memo request | 32,344-byte deployment request |
| --- | --- | --- | --- |
| `https://devnet-api.multiversx.com/transaction/cost` | HTTP 201, 50,000 gas | HTTP 400 wrapping nginx HTTP 500 | HTTP 400 wrapping nginx HTTP 500 |
| `https://devnet-gateway.multiversx.com/transaction/cost` | HTTP 200, 50,000 gas | nginx HTTP 500 | nginx HTTP 500 |
| `https://devnet-gateway.multiversx.com/v1.0/transaction/cost` | HTTP 200, 50,000 gas | nginx HTTP 500 | nginx HTTP 500 |

The memo and deployment data are both 23,958 decoded bytes. The memo is just repeated ASCII `x`, so the failure does not require our WASM or its constructor. All requests use chain `D`, zero value, `gasLimit: 0` for estimation and zero placeholder signatures. No broadcast/send endpoint was called and no real signatures, credentials or eligibility files are needed.

Could you check the public Devnet request/ingress path for larger `/transaction/cost` bodies and confirm the supported deployment-estimation route and body-size limits? The default body limit in the proxy reference configuration is 10 MB, and the reference Go body-limit middleware returns JSON HTTP 413 for oversized input. We understand the deployed configuration may differ; the observed response is instead HTML identifying nginx/1.30.7. The precise cause is unconfirmed.

The full observations, response hashes and excerpts are in [the diagnostic JSON](diagnostics/devnet-estimation-2026-12-11.json). We have not increased the signing gas cap or bypassed live estimation to proceed.

## Minimal unsigned reproduction (Node 22+)

This intentionally calls only the cost endpoint. It reads the public Devnet nonce for the test sender and compares a zero-value self-transfer with the same transfer carrying a 23,958-byte memo. It does not require keys or the contract artifact.

```js
const sender = 'erd1j5afnnskrvrme5j44u2drddw7tq9masxm0p3spt7dj4d8xac30aqsqh66n';
const accountResponse = await fetch(`https://devnet-api.multiversx.com/accounts/${sender}`, {signal: AbortSignal.timeout(20000)});
if (!accountResponse.ok) throw Error('Account lookup failed');
const account = await accountResponse.json();
if (account.address !== sender || !Number.isSafeInteger(account.nonce)) throw Error('Invalid account response');
for (const text of ['', 'x'.repeat(23958)]) {
  const payload = {
    nonce: account.nonce, value: '0', receiver: sender, sender,
    gasPrice: 1000000000, gasLimit: 0,
    ...(text ? {data: Buffer.from(text).toString('base64')} : {}),
    chainID: 'D', version: 1, options: 0, signature: '0'.repeat(128)
  };
  const body = JSON.stringify(payload);
  const response = await fetch('https://devnet-api.multiversx.com/transaction/cost', {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body, signal: AbortSignal.timeout(20000)
  });
  console.log({dataBytes: text.length, requestBytes: Buffer.byteLength(body), status: response.status, response: await response.text()});
}
```

## Project diagnostic tool

The repository also includes a fixed-route diagnostic that checks the exact pinned deployment plus both controls against all three routes:

```sh
node scripts/diagnose-devnet-estimation.mjs PINNED_WASM NEW_REPORT_JSON
```

It verifies the WASM hash before network access, checks Devnet and nonce agreement, never accepts arbitrary endpoints or credentials, and refuses to overwrite an existing report. The report does not include the WASM payload, wallet balance, private session tokens or allocation dataset.

## Primary references inspected

- [Official transaction endpoints](https://docs.multiversx.com/sdk-and-tools/rest-api/transactions/).
- [Official gateway overview and response format](https://docs.multiversx.com/sdk-and-tools/rest-api/gateway-overview/).
- [Versioned cost route in official proxy README](https://github.com/multiversx/mx-chain-proxy-go/blob/2a83ecba53596e073ea6d1f6e81a0ad1254fdeba/README.md).
- [Reference request-body limit](https://github.com/multiversx/mx-chain-proxy-go/blob/2a83ecba53596e073ea6d1f6e81a0ad1254fdeba/cmd/proxy/config/config.toml).
- [Reference body-limit middleware](https://github.com/multiversx/mx-chain-proxy-go/blob/2a83ecba53596e073ea6d1f6e81a0ad1254fdeba/api/api.go).

## Separate compatibility fix

The versioned small response legitimately returned `smartContractResults: null`. Our validator had treated that empty result as malformed. It now accepts nullable empty logs/results while continuing to reject VM signal errors, failed results, malformed nonempty structures, zero/missing gas and estimates over the fee cap. This fixes our handling of that valid control response; it does not fix the larger-request HTTP failure.

# Standard Webhooks signature verifier

Status: reusable cryptographic component with automated tests. This is not a live provider integration or deployed webhook endpoint.

## Supported signing format

The verifier in `lib/standard-webhooks-verifier.js` accepts only the Standard Webhooks HMAC-SHA256 format:

- `webhook-id`: event delivery identifier.
- `webhook-timestamp`: Unix timestamp in seconds.
- `webhook-signature`: one or more space-separated `v1,<base64>` signatures.
- Secret: server-side `whsec_<base64>` value.

The signed bytes are exactly:

```text
webhook-id.webhook-timestamp.<exact raw request body bytes>
```

The verifier uses Web Crypto HMAC verification, enforces the specification's 24–64-byte decoded secret length, and accepts timestamps within a configurable window (five minutes by default, maximum one hour). Multiple v1 signatures are supported so a provider can rotate secrets with an overlap period.

## Integration requirements

1. Use this verifier only if the selected provider explicitly documents compatibility with the Standard Webhooks signing specification. A provider-specific signing format needs its own adapter based on the provider's official documentation.
2. Keep the `whsec_` secret in server-side secret storage. Never put it in browser code, a checked-in environment file, or a public build variable.
3. Pass the exact unmodified request bytes and original webhook headers to the verifier before parsing JSON.
4. Keep provider-specific event parsing, account verification, placement mapping, event-type allowlisting, campaign funding/lifecycle checks, and persistent idempotency in the server adapter.
5. Continue to enqueue evidence for authorized review only. A valid signature is not proof that an event is billable, policy-compliant, or eligible for a reward.
6. Confirm the provider's current terms permit incentivized traffic before any live use.

## Test coverage

`tests/standard-webhooks-verifier.test.js` uses real Web Crypto HMAC signatures to cover valid signatures, raw-body tampering, event-ID tampering, invalid signatures, stale/future timestamps, rotation overlap, invalid configuration, and the end-to-end review-candidate boundary.

## Explicit limitations

- No ad provider has been selected or connected by this component.
- No production secret, endpoint, provider account, or campaign placement is configured.
- This component does not persist events, create campaign views, approve reviews, or write reward-ledger entries.
- The default five-minute timestamp tolerance must be checked against the selected provider's retry and delivery behavior before deployment.

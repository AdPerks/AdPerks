# Provider event ingestion contract (design only)

Status: design contract; no provider adapter or production endpoint is implemented by this document.

## Trust boundary

A browser, campaign page, client SDK, or authenticated user is never an authority for a billable view. Client-submitted view IDs, provider event IDs, campaign IDs, placement IDs, amounts, verification flags, and callback URLs are untrusted input. The browser must not write directly to the verified-view or reward-ledger tables.

Only a server-side adapter may convert an authentic provider callback into a candidate event. Provider credentials and signing secrets belong in server-side secret storage, never in `app.js`, HTML, local storage, or public configuration.

## Required processing sequence

1. Accept the provider's callback over HTTPS at a server-side endpoint. Preserve the exact raw request bytes needed by that provider's signature algorithm.
2. Enforce a small request-size limit, supported content type, method, and strict parsing. Reject malformed or ambiguous payloads.
3. Verify the provider signature using the provider's documented algorithm and secret. Compare signatures in constant time where applicable. Do not invent a signature header, canonicalization scheme, or timestamp rule.
4. Apply the provider's documented timestamp/replay window and reject stale or future-dated events. If the provider offers a delivery/event identifier, require it and persist it as a unique idempotency key.
5. Validate the event type and provider account, then map the provider's authenticated placement/campaign reference to a campaign configured server-side. Never accept a reward amount or campaign ownership assertion from the callback body.
6. Check that the campaign is active, within its configured dates, funded, and eligible under the provider's current policy. Confirm in writing that the provider permits incentivized traffic before enabling this flow.
7. Persist a normalized event with provider name, provider event ID, verification source/reference, received timestamp, and review state. Store only the minimum payload needed for audit; redact personal data and secrets.
8. Treat ingestion as evidence for review, not as an automatic reward. A separate authorized review transition must verify the evidence and enforce the existing ledger idempotency constraints before any credit is created.
9. Return only the provider-required acknowledgement. Do not disclose account, campaign, or review details in the response.

## Failure behavior

- Invalid signature, unsupported event, invalid mapping, stale event, or malformed payload: reject without inserting a verified view or ledger credit.
- Duplicate provider event ID: acknowledge safely according to the provider's retry contract, but do not create another view or credit.
- Database failure: return a retryable failure only when consistent with the provider's delivery semantics; rely on idempotency for safe retries.
- Unknown provider configuration: fail closed. Never fall back to trusting client-supplied evidence.

## Operational safeguards

- Keep provider secrets in server-side secret storage and rotate them according to provider guidance.
- Restrict endpoint invocation and database privileges to the minimum required roles.
- Rate-limit and monitor callbacks; log correlation IDs and decision outcomes without logging secrets or full sensitive payloads.
- Maintain an audit trail for verification, rejection, manual review, and reversal.
- Add tests for valid/invalid signatures, replay, duplicate delivery, wrong campaign mapping, inactive/unfunded campaigns, malformed input, and database failures before enabling a provider.
- Re-check provider terms and incentivized-traffic policy before launch and whenever terms change.

## Explicit non-goals

This contract does not select an ad provider, define a provider-specific webhook schema, claim to authenticate callbacks, create a public endpoint, change database permissions, or enable rewards. Those steps require the selected provider's official technical documentation and policy review.

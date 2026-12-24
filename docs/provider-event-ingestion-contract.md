# Provider event ingestion contract (design only)

Status: database persistence and Supabase RPC adapters are implemented in the development branch; no provider is selected, no provider is enabled, and no production endpoint is deployed.

## Trust boundary

A browser, campaign page, client SDK, or authenticated user is never an authority for a billable view. Client-submitted view IDs, provider event IDs, campaign IDs, placement IDs, amounts, verification flags, and callback URLs are untrusted input. The browser must not write directly to the verified-view or reward-ledger tables.

Only a server-side adapter may convert an authentic provider callback into a candidate event. The development migration adds a private provider registry and private placement map; both are inaccessible to browser roles and every provider/placement is disabled by default. The persistence RPC rechecks provider approval, event allowlisting, placement mapping, campaign status, budget, reward configuration, and campaign dates atomically before inserting a pending campaign view. Provider credentials and signing secrets belong in server-side secret storage, never in `app.js`, HTML, local storage, or public configuration.

## Required processing sequence

1. Accept the provider's callback over HTTPS at a server-side endpoint. Preserve the exact raw request bytes needed by that provider's signature algorithm.
2. Enforce a small request-size limit, supported content type, method, and strict parsing. Reject malformed or ambiguous payloads.
3. Verify the provider signature using the provider's documented algorithm and secret. Compare signatures in constant time where applicable. Do not invent a signature header, canonicalization scheme, or timestamp rule.
4. Apply the provider's documented timestamp/replay window and reject stale or future-dated events. If the provider offers a delivery/event identifier, require it and persist it as a unique idempotency key.
5. Validate the event type and provider account, then map the provider's authenticated placement/campaign reference to a campaign configured server-side. Never accept a reward amount or campaign ownership assertion from the callback body.
6. Check that the campaign is active, within its configured dates, funded, and eligible under the provider's current policy. Confirm in writing that the provider permits incentivized traffic before enabling this flow.
7. Persist a normalized event with provider name, provider event ID, provider placement reference, event type, provider event time, verification source/reference, received timestamp, and pending review state. The private registry and mapping are server-managed; the RPC derives campaign and member IDs from the placement map, not from the callback. Store only normalized evidence; do not retain raw payloads, personal data, or secrets.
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

## Provider configuration administration and audit trail

The development branch adds admin-only configuration RPCs for recording a provider policy decision and mapping an opaque placement reference to a campaign/member. These operations require an authenticated administrator claim in `app_metadata.role`, a non-empty audit reason, and a valid actor identity. They append before/after state to a private audit table. Audit rows are immutable, and the audit table is inaccessible to browser and service roles.

The configuration RPCs deliberately do not accept an enablement parameter. Every provider and placement write forces `enabled=false`; policy approval is recorded separately from operational enablement. Revoking policy clears the event allowlist and approval metadata. Provider enablement remains unavailable pending a separate reviewed launch decision.

Every incoming event rechecks campaign state, funding, member-pool availability, reward configuration, and start/end dates while holding row locks on the mapped placement and campaign. Tests cover paused and draft campaigns, depleted sponsor budget, empty member pool, zero reward, future start dates, and expired campaigns. These checks persist evidence only as pending review and never create reward credits.

## Configuration audit integrity and concurrency

Provider configuration audit entries now form a per-provider SHA-256 chain. Each entry commits to its actor, provider, placement, action, reason, before/after state, timestamp, and previous hash. The admin-only verifier detects broken links and modified payloads. The chain is tamper-evident; a database owner capable of rewriting the entire history could still recompute it, so independent external anchoring would be needed for stronger assurance.

Administrative changes serialize per provider before capturing their before-state. Provider and placement row locks coordinate those changes with the ingestion transaction's shared locks. Disposable PostgreSQL tests race policy revocation and placement remapping against event ingestion and require the incoming event to be rejected after the admin change commits. The tests finish with all fixture providers and placements disabled.

Database-role tests verify that anonymous and service roles cannot read the audit table or execute admin configuration functions, and that audit verification requires the admin claim. The test suite checks actual PostgreSQL role grants as well as JWT claims.

## Explicit non-goals

This contract does not select an ad provider, define a provider-specific webhook schema, create or deploy a public endpoint, populate provider configuration, or enable rewards. The new database migration and RPC adapters are not applied to production. Provider-specific authentication and event parsing still require the selected provider's official technical documentation and policy review.

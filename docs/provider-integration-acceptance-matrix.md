# Provider integration acceptance matrix

Status: partially implemented development test plan. Isolated PostgreSQL tests now cover disabled-by-default provider configuration, server-side placement mapping, pending evidence persistence, provider-scoped duplicate IDs, payload-conflict rejection, and concurrent delivery. These tests do not mean a provider is connected or production events are authenticated.

## Required test cases

| Scenario | Expected result | Must never happen |
|---|---|---|
| Valid provider signature and supported event | Normalize event and place it in the review queue | Immediate reward credit |
| Missing or invalid signature | Reject request | Create a campaign view or ledger entry |
| Replayed or expired event | Reject as stale/replayed | Treat it as a new billable view |
| Duplicate provider delivery | Return the provider-documented safe acknowledgement | Create a second view or reward |
| Unknown provider account or placement | Reject and log a redacted decision | Trust a client-supplied campaign ID |
| Inactive, expired, or unfunded campaign | Reject or quarantine for review according to policy | Create a reward credit |
| Callback includes a reward amount | Ignore/reject the untrusted amount | Use callback amount to calculate reward |
| Malformed, oversized, or wrong-content-type request | Reject before business processing | Partially write records |
| Database unavailable during ingestion | Return retryable failure only if provider retry semantics allow it | Acknowledge success while losing the event |
| Authorized reviewer approves valid evidence | Create at most one ledger credit under existing constraints | Duplicate credit on repeated approval |
| Reviewer rejects evidence | Preserve an auditable rejection | Credit the member |
| Reversal is authorized | Record a linked reversal under ledger rules | Delete or silently rewrite accounting history |

## Launch gates

A provider integration is not ready for launch until all of the following are true:

- A provider has been selected and its current written policy explicitly permits the intended incentivized traffic.
- The provider's official webhook documentation is reviewed for signature bytes, headers, timestamp rules, retry behavior, event identifiers, and event semantics.
- Secrets are stored only in server-side secret storage and are not exposed to browser code.
- Automated tests cover every applicable scenario above using provider-documented fixtures.
- The isolated database migration and RPC adapters are reviewed and applied only through an approved deployment process; no production migration has been run in this development batch.
- An end-to-end test proves signature verification, replay protection, event idempotency, campaign mapping, review authorization, and single-credit ledger behavior.
- Monitoring, redacted audit logs, rate limits, secret rotation, and incident response are configured.
- A qualified adult project owner and deployment reviewer approve production configuration and any database migration.

## Safe current state

Until the launch gates pass, keep provider ingestion unavailable, campaigns paused/unfunded, and real reward/payout operations disabled. A demo or client-side event must never be represented as a verified billable view.

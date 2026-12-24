# Reward-ledger audit hash chain

## Design

The audit table keeps its existing append-only before/after snapshots. The
`20261224235930_add_reward_ledger_audit_hash_chain.sql` migration adds
two fields per audit row:

- `previous_hash`: the prior row SHA-256 hash for the same ledger, or
  64 zeroes for the first row.
- `entry_hash`: SHA-256 over the audit row identity, ledger ID, operation,
  actor metadata, before/after JSON snapshots, transaction ID, creation
  timestamp (as epoch seconds), and previous hash.

The hash input is built as a JSONB object so field names and values are
explicit. PostgreSQL JSONB supplies stable key ordering for the serialized
payload. PostgreSQL built-in `sha256(bytea)` is used; no `pgcrypto` extension,
extension installation, or external service is required.

Existing audit rows are backfilled in `audit_id` order independently per
ledger before the hash columns become `NOT NULL`. New audit rows receive their
previous and current hashes in a `BEFORE INSERT` trigger. The existing
admin-only verifier now reports missing/malformed hashes, broken links, and
hashes that do not match their row contents, alongside snapshot continuity
issues.

## Verification

Run the normal free repository test suite:

```sh
node --test tests/*.test.js
```

The hash-chain tests exercise the chain model and tamper cases, and assert
that the SQL migration installs the expected database-side safeguards.
Reservation stress tests exercise the campaign-lock serialization model with
many simultaneous attempts.

These are code-level and model-level regression tests. They do **not** replace
running the migration against an isolated PostgreSQL instance and testing
multiple real database sessions. No production database migration is
authorized by this change.

## Security boundary

A SHA-256 chain makes edits, missing rows, and reordered rows detectable when
the verifier compares the stored chain. It is **tamper-evident, not
tamper-proof**: a database owner or sufficiently privileged attacker who can
rewrite the entire audit table and recompute every hash can forge a new
internally consistent history.

For independent assurance, an operator should periodically export each
ledger's latest `(ledger_id, audit_id, entry_hash)` to a separately controlled,
append-only system. No external anchor is configured by this migration. Do not
treat a green application test suite as proof that a database owner could not
rewrite history.
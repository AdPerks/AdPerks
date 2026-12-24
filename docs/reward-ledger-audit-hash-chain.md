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

## Real PostgreSQL integration tests

The GitHub Actions workflow `.github/workflows/postgres-integration.yml` starts a
disposable PostgreSQL 17 service container for each run. It applies the actual
reward-ledger audit, reservation, and SHA-256 hash-chain migrations to a small
fixture schema; it does not connect to Supabase or any production database.

The integration script verifies:

- Backfilling a real pre-existing audit row and appending a subsequent row
  through the database trigger.
- PostgreSQL-side SHA-256 recomputation and clean verifier output.
- Detection of a modified audit snapshot and a broken hash-chain link.
- Two independent PostgreSQL sessions racing to reserve the same campaign
  budget; only one transaction may commit when both requests would exceed it.

Run locally against a disposable PostgreSQL database with `psql` available:

```sh
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres PGPASSWORD=postgres \
  PGDATABASE=adperks_test bash tests/postgres/run-integration.sh
```

The GitHub-hosted standard runner and service container are ephemeral. Public
repository standard runners are free under GitHub's current Actions policy;
no paid Supabase branch, hosted database, or additional external service is
created. For a private repository, Actions usage can consume the account's
included compute allowance, so check the repository visibility and billing
settings before enabling paid usage. This workflow itself does not configure
a larger runner or any paid resource.


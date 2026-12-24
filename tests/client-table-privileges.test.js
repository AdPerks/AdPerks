import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(
  new URL('../supabase/migrations/20261224200000_revoke_client_ddl_table_privileges.sql', import.meta.url),
  'utf8'
);

test('revokes RLS-bypassing table privileges from public API roles', () => {
  assert.match(migration, /revoke truncate, references, trigger, maintain on table %s from public, anon, authenticated/i);
  assert.match(migration, /where n\.nspname = 'public'[\s\S]*?c\.relkind in \\('r', 'p'\\)/);
});

test('future public tables do not inherit unsafe client table privileges', () => {
  assert.match(migration, /alter default privileges for role postgres in schema public/i);
  assert.match(migration, /revoke truncate, references, trigger, maintain on tables from public, anon, authenticated/i);
});

test('does not revoke ordinary application data access or modify stored data', () => {
  assert.doesNotMatch(migration, /revoke\s+(all|select|insert|update|delete)\b/i);
  assert.doesNotMatch(migration, /drop\s+(table|column)|delete\s+from|truncate\s+table|update\s+public\./i);
  assert.doesNotMatch(migration, /from\s+service_role/i);
});

test('revokes the PostgreSQL 17 MAINTAIN privilege from current and future client tables', () => {
  assert.match(migration, /revoke truncate, references, trigger, maintain on table %s/i);
  assert.match(migration, /revoke truncate, references, trigger, maintain on tables/i);
});

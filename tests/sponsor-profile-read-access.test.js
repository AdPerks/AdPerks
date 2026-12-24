import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(
  new URL('../supabase/migrations/20261224170000_sponsor_profile_read_access.sql', import.meta.url),
  'utf8'
);

test('sponsor profile reads are limited to the owner or an authorized admin', () => {
  assert.match(migration, /alter table public\.sponsors enable row level security/);
  assert.match(migration, /drop policy %I on public\.sponsors/);
  assert.match(migration, /revoke all on table public\.sponsors from public, anon, authenticated/);
  assert.match(migration, /grant select on table public\.sponsors to authenticated/);
  assert.match(migration, /owner_id = \(select auth\.uid\(\)\)/);
  assert.match(migration, /auth\.jwt\(\).*?app_metadata.*?role.*?admin/s);
});

test('sponsor ownership remains assigned through the secure claim RPC, not client writes', () => {
  assert.match(migration, /Ownership is assigned through the approved-application claim RPC/);
  assert.doesNotMatch(migration, /grant (insert|update|delete) on table public\.sponsors to authenticated/i);
});

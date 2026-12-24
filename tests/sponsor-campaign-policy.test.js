import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(
  new URL('../supabase/migrations/20261224160000_sponsor_draft_only_campaign_policies.sql', import.meta.url),
  'utf8'
);

test('sponsor campaign inserts are restricted to owned draft campaigns', () => {
  assert.match(migration, /create policy "Admins or sponsors can create draft campaigns"/);
  assert.match(migration, /status = 'draft'[\s\S]*?s\.owner_id = \(select auth\.uid\(\)\)/);
});

test('sponsors can update only their existing drafts and must keep them as drafts', () => {
  assert.match(migration, /using \([\s\S]*?status = 'draft'[\s\S]*?s\.owner_id = \(select auth\.uid\(\)\)/);
  assert.match(migration, /with check \([\s\S]*?status = 'draft'[\s\S]*?s\.owner_id = \(select auth\.uid\(\)\)/);
});

test('admins retain campaign lifecycle control through app metadata role', () => {
  assert.equal((migration.match(/\(select auth\.jwt\(\)\) -> 'app_metadata' ->> 'role'\) = 'admin'/g) || []).length, 3);
  assert.match(migration, /status = any \(array\['draft','pending','active','paused','completed','cancelled'\]\)/);
});

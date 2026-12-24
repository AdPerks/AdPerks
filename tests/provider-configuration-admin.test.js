import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(
  new URL('../supabase/migrations/20261225020000_audit_provider_configuration.sql', import.meta.url),
  'utf8'
);

test('provider configuration RPCs require an app-metadata admin and a durable audit reason', () => {
  assert.equal((migration.match(/auth\.jwt\(\) -> 'app_metadata' ->> 'role'/g) || []).length, 2);
  assert.equal((migration.match(/v_actor uuid := auth\.uid\(\)/g) || []).length, 2);
  assert.equal((migration.match(/length\(btrim\(p_reason\)\) not between 10 and 500/g) || []).length, 2);
});

test('provider and placement administration cannot enable ingestion', () => {
  assert.match(migration, /insert into private\.provider_ingestion_providers[\s\S]*?values \([\s\S]*?false, p_policy_approved/);
  assert.match(migration, /on conflict \(provider_name\) do update set[\s\S]*?enabled = false/);
  assert.match(migration, /insert into private\.provider_placements[\s\S]*?p_user_id, false/);
  assert.match(migration, /on conflict \(provider_name, placement_ref\) do update set[\s\S]*?enabled = false/);
  assert.doesNotMatch(migration, /p_enabled|p_enable_provider|p_enable_placement/);
});

test('configuration audit is private, indexed, and append-only', () => {
  assert.match(migration, /create table if not exists private\.provider_ingestion_audit/);
  assert.match(migration, /revoke all on private\.provider_ingestion_audit from public, anon, authenticated, service_role/);
  assert.match(migration, /before update or delete on private\.provider_ingestion_audit/);
  assert.match(migration, /Provider configuration audit records are append-only/);
  assert.match(migration, /before_state jsonb/);
  assert.match(migration, /after_state jsonb not null/);
});

test('only authenticated callers can invoke the public admin wrappers', () => {
  assert.match(migration, /revoke all on function public\.admin_configure_provider_ingestion[\s\S]*?from public, anon/);
  assert.match(migration, /revoke all on function public\.admin_configure_provider_placement[\s\S]*?from public, anon/);
  assert.match(migration, /grant execute on function public\.admin_configure_provider_ingestion[\s\S]*?to authenticated/);
  assert.match(migration, /grant execute on function public\.admin_configure_provider_placement[\s\S]*?to authenticated/);
});

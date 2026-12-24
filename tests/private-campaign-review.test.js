import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(
  new URL('../supabase/migrations/20261224140000_unify_reward_ledger.sql', import.meta.url),
  'utf8'
);

test('privileged campaign review implementation is created in the private schema immediately', () => {
  assert.match(migration, /create schema if not exists private/i);
  assert.match(migration, /create or replace function private\\.review_campaign_view\\(uuid, text, text\\)/i);
  assert.match(migration, /revoke all on schema private from public, anon/i);
  assert.match(migration, /grant usage on schema private to authenticated/i);
  assert.doesNotMatch(migration, /create or replace function public\\.review_campaign_view[\\s\\S]*?security definer/i);
});

test('private review function keeps admin authorization and audit validation', () => {
  assert.match(migration, /private\\.review_campaign_view[\\s\\S]*?auth\\.jwt\\(\\).*?app_metadata.*?role.*?admin/s);
  assert.match(migration, /Provide an audit note of at least 10 characters/);
  assert.match(migration, /set search_path = ''/);
  assert.match(migration, /grant execute on function private\\.review_campaign_view\\(uuid, text, text\\) to authenticated/i);
});

test('public review RPC is security invoker and delegates to private implementation', () => {
  assert.match(migration, /create or replace function public\\.review_campaign_view/i);
  assert.match(migration, /security invoker/i);
  assert.match(migration, /select private\\.review_campaign_view\\(p_view_id, p_decision, p_review_note\\)/i);
  assert.match(migration, /revoke all on function public\\.review_campaign_view\\(uuid, text, text\\) from public, anon/i);
});

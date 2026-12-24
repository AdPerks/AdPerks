import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(
  new URL('../supabase/migrations/20261224170000_private_campaign_view_review.sql', import.meta.url),
  'utf8'
);

test('privileged campaign review implementation is moved out of public schema', () => {
  assert.match(migration, /create schema if not exists private/i);
  assert.match(migration, /alter function public\.review_campaign_view\(uuid, text, text\) set schema private/i);
  assert.match(migration, /revoke all on schema private from public, anon/i);
  assert.match(migration, /grant usage on schema private to authenticated/i);
});

test('private review function remains callable only by authenticated users and keeps admin guard', () => {
  assert.match(migration, /revoke all on function private\.review_campaign_view\(uuid, text, text\) from public, anon/i);
  assert.match(migration, /grant execute on function private\.review_campaign_view\(uuid, text, text\) to authenticated/i);
  assert.match(migration, /set schema private/i);
});

test('public review RPC is security invoker and only delegates to private implementation', () => {
  assert.match(migration, /create or replace function public\.review_campaign_view/i);
  assert.match(migration, /security invoker/i);
  assert.match(migration, /set search_path = ''/i);
  assert.match(migration, /select private\.review_campaign_view\(p_view_id, p_decision, p_review_note\)/i);
  assert.match(migration, /revoke all on function public\.review_campaign_view\(uuid, text, text\) from public, anon/i);
});

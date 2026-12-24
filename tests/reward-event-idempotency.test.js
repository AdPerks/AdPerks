import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(
  new URL('../supabase/migrations/20261224210000_enforce_reward_event_idempotency.sql', import.meta.url),
  'utf8'
);

test('provider event IDs are unique and duplicate ledger credits per view are blocked', () => {
  assert.match(
    migration,
    /create unique index if not exists campaign_views_provider_event_id_key\s+on public\.campaign_views\s*\(provider_event_id\)/i
  );
  assert.match(
    migration,
    /create unique index if not exists reward_ledger_view_id_key\s+on public\.reward_ledger\s*\(view_id\)/i
  );
});

test('idempotency migration documents nullable event IDs and is safe to rerun', () => {
  assert.match(migration, /if not exists/i);
  assert.match(migration, /multiple NULL values/i);
});

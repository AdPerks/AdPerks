import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(
  new URL('../supabase/migrations/20261224180000_add_missing_foreign_key_indexes.sql', import.meta.url),
  'utf8'
);

const expectedIndexes = [
  ['campaign_views_reviewed_by_idx', 'campaign_views', 'reviewed_by'],
  ['campaigns_sponsor_id_idx', 'campaigns', 'sponsor_id'],
  ['reward_ledger_campaign_id_idx', 'reward_ledger', 'campaign_id'],
  ['sponsor_funding_confirmed_by_idx', 'sponsor_funding', 'confirmed_by'],
  ['sponsor_funding_sponsor_application_id_idx', 'sponsor_funding', 'sponsor_application_id'],
  ['sponsors_owner_id_idx', 'sponsors', 'owner_id']
];

test('every previously unindexed foreign-key column receives a matching index', () => {
  for (const [indexName, tableName, columnName] of expectedIndexes) {
    assert.match(
      migration,
      new RegExp('create index if not exists ' + indexName + '\\s+on public\\.' + tableName + '\\s*\\(' + columnName + '\\)')
    );
  }
});

test('foreign-key index migration is additive and safe to rerun', () => {
  assert.equal((migration.match(/create index if not exists/g) || []).length, 6);
  assert.doesNotMatch(migration, /drop\s+(table|index)|truncate\s+|delete\s+from/i);
});

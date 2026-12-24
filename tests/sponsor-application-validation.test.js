import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const migration = readFileSync(
  new URL('../supabase/migrations/20261224190000_validate_sponsor_applications.sql', import.meta.url),
  'utf8'
);

test('sponsor application database limits match the public form limits', () => {
  const expected = [
    ['business_name', '120'],
    ['contact_name', '100'],
    ['email', '254'],
    ['website', '300'],
    ['campaign_goal', '160'],
    ['campaign_description', '2000']
  ];
  for (const [field, maxLength] of expected) {
    assert.match(html, new RegExp('name="' + field + '"[^>]*maxlength="' + maxLength + '"|name="' + field + '"[\\s\\S]{0,160}?maxlength="' + maxLength + '"'));
  }
  assert.match(migration, /business_name_length_check/);
  assert.match(migration, /contact_name_length_check/);
  assert.match(migration, /email_format_check/);
  assert.match(migration, /website_check/);
  assert.match(migration, /campaign_goal_length_check/);
  assert.match(migration, /description_length_check/);
});

test('sponsor proposal budget is bounded and finite at the database boundary', () => {
  assert.match(html, /name="proposed_budget"[^>]*min="0"[^>]*max="100000000"/);
  assert.match(migration, /proposed_budget >= 0/);
  assert.match(migration, /proposed_budget <= 100000000/);
  assert.match(migration, /'NaN', 'Infinity', '-Infinity'/);
});

test('sponsor proposal constraints are validated and do not alter application status', () => {
  assert.equal((migration.match(/add constraint/g) || []).length, 7);
  assert.equal((migration.match(/validate constraint/g) || []).length, 7);
  assert.doesNotMatch(migration, /drop\s+(table|column)|delete\s+from|truncate\s+/i);
  assert.doesNotMatch(migration, /update public\.sponsor_applications[\s\S]*?set status/i);
});

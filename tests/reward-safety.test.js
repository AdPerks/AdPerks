import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const migration = readFileSync(
  new URL('../supabase/migrations/20261224140000_unify_reward_ledger.sql', import.meta.url),
  'utf8'
);

test('campaign form enforces the 40/60 allocation and valid per-view reward', () => {
  assert.match(app, /sponsorBudget\s*\*\s*40/);
  assert.match(app, /sponsorBudget\s*-\s*expectedMemberPool/);
  assert.match(app, /rewardPerView\s*>\s*0\s*&&\s*rewardPerView\s*>\s*memberPool/);
  assert.match(app, /rewardPerView\s*<\s*0/);
  assert.match(app, /status:\s*'draft'/);
  assert.match(app, /reward_per_view:\s*rewardPerView/);
  assert.doesNotMatch(app, /reward_per_view:\s*0\s*,/);
});

test('funding confirmation is admin-only, pending-first, and immutable after confirmation', () => {
  assert.match(migration, /auth\.jwt\(\).*?app_metadata.*?role.*?admin/s);
  assert.match(migration, /new\.status\s*=\s*'confirmed'[\s\S]*?Funding must be created as pending/);
  assert.match(migration, /old\.status\s*=\s*'confirmed'[\s\S]*?Confirmed funding records are immutable/);
  assert.match(migration, /verification_method[\s\S]*?verification_note/);
  assert.match(migration, /reward_pool\s*=\s*round\(confirmed_total\s*\*\s*0\.40,\s*2\)/);
});

test('campaign activation requires real confirmed funding and complete campaign terms', () => {
  assert.match(migration, /new\.status\s*=\s*'active'/);
  assert.match(migration, /confirmed_total\s*<\s*new\.sponsor_budget/);
  assert.match(migration, /new\.reward_per_view\s*<=\s*0/);
  assert.match(migration, /new\.ends_at\s*<=\s*new\.starts_at/);
  assert.match(migration, /round\(new\.sponsor_budget\s*\*\s*0\.40,\s*2\)/);
});

test('view verification requires provider evidence, active campaign, and available member funds', () => {
  assert.match(migration, /provider_event_id/);
  assert.match(migration, /provider_name/);
  assert.match(migration, /verification_source/);
  assert.match(migration, /verification_reference/);
  assert.match(migration, /where id = v_view\.campaign_id[\s\S]*?and status = 'active'/);
  assert.match(migration, /v_reserved\s*\+\s*v_reward_per_view\s*>\s*v_member_pool/);
  assert.match(migration, /'credit',\s*v_reward_per_view,\s*v_currency,\s*'pending'/);
});

test('legacy reward pool is reconciled only when no ledger history exists', () => {
  assert.match(migration, /update public[.]campaigns as c[\s\S]*?set reward_pool = c[.]member_pool/);
  assert.match(migration, /where c[.]reward_pool is distinct from c[.]member_pool[\s\S]*?not exists [(][\s\S]*?from public[.]reward_ledger as rl[\s\S]*?where rl[.]campaign_id = c[.]id/);
});

test('legacy reward-writing RPC is not executable by client or service roles', () => {
  assert.match(
    migration,
    /revoke execute on function public\.record_verified_ad_view\(uuid, uuid, text\)[\s\S]*?from public, anon, authenticated, service_role/
  );
});

test('confirmed funding is immutable and synchronizes campaign totals after confirmation', () => {
  assert.match(migration, /new\.currency is distinct from campaign_currency/);
  assert.match(migration, /new\.received_at is distinct from old\.received_at/);
  assert.match(migration, /new\.confirmed_by is distinct from old\.confirmed_by/);
  assert.match(migration, /new\.id is distinct from old\.id/);
  assert.match(migration, /new\.created_at is distinct from old\.created_at/);
  assert.match(migration, /create or replace function public\.sync_confirmed_sponsor_funding_to_campaign/);
  assert.match(migration, /after update of status on public\.sponsor_funding/);
  assert.match(migration, /when \(old\.status = 'pending' and new\.status = 'confirmed'\)/);
  assert.match(migration, /sponsor_budget = confirmed_total/);
  assert.match(migration, /perform 1[\s\S]*?from public\.campaigns[\s\S]*?for update[\s\S]*?select coalesce\(sum\(sf\.amount\)/);
  assert.match(migration, /reward_pool = round\(confirmed_total \* 0\.40, 2\)/);
});

test('privileged trigger functions are not directly executable by API roles', () => {
  assert.match(migration, /revoke all on function public\.apply_confirmed_sponsor_funding\(\) from public, anon, authenticated, service_role/);
  assert.match(migration, /revoke all on function public\.sync_confirmed_sponsor_funding_to_campaign\(\) from public, anon, authenticated, service_role/);
  assert.match(migration, /revoke all on function public\.guard_campaign_activation\(\) from public, anon, authenticated, service_role/);
});

test('every write to an active campaign rechecks funding and allocation invariants', () => {
  assert.match(migration, /if new\.status = 'active' then/);
  assert.match(migration, /Only an authorized AdPerks administrator can activate a campaign/);
  assert.doesNotMatch(migration, /new\.status = 'active' and \(tg_op = 'INSERT'/);
});

test('preview mode database guard blocks all sponsor funding writes', () => {
  assert.match(migration, /raise exception 'Sponsor funding writes are disabled in preview mode'/);
});

test('preview mode database guard blocks campaign activation and verified reward credits', () => {
  assert.match(migration, /raise exception 'Campaign activation is disabled in preview mode'/);
  assert.match(migration, /raise exception 'Campaign view verification and reward credits are disabled in preview mode'/);
});


test('campaign reward reservations include pending, available, and paid credits but release reversed credits', () => {
  assert.match(migration, /select coalesce\(sum\(amount\), 0\)[\s\S]*?from public\.reward_ledger[\s\S]*?entry_type = 'credit'[\s\S]*?status <> 'reversed'/);
  assert.match(migration, /perform 1[\s\S]*?from public\.campaigns[\s\S]*?where id = v_view\.campaign_id[\s\S]*?for update/);
  assert.match(migration, /v_reserved \+ v_reward_per_view > v_member_pool/);
});

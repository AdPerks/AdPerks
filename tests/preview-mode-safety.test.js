import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const migration = readFileSync(
  new URL('../supabase/migrations/20261224140000_unify_reward_ledger.sql', import.meta.url),
  'utf8'
);

test('real funding writes are disabled in the preview build', () => {
  assert.match(app, /const REAL_FUNDING_ENABLED = false/);
  assert.match(app, /fundingForm\\.querySelectorAll\\('input, select, button\\[type="submit"\\]'\\)/);
  assert.match(app, /if \\(!REAL_FUNDING_ENABLED\\)[\\s\\S]*?real sponsor funding records cannot be created or confirmed/);
  assert.match(html, /Funding disabled in preview/);
  assert.match(html, /Preview mode: this form is intentionally disabled/);
});

test('pending funding records are read-only and cannot be confirmed from the UI', () => {
  const pendingBlock = app.slice(
    app.indexOf("if (record.status === 'pending')"),
    app.indexOf('\\n    fragment.append(card);', app.indexOf("if (record.status === 'pending')"))
  );
  assert.match(pendingBlock, /read-only in preview mode/);
  assert.doesNotMatch(pendingBlock, /Confirm settled funds|Delete pending record|\\.update\\(|\\.delete\\(/);
});

test('campaign activation is disabled while draft review remains available', () => {
  assert.match(app, /const CAMPAIGN_ACTIVATION_ENABLED = false/);
  assert.match(app, /if \\(nextStatus === 'active' && !CAMPAIGN_ACTIVATION_ENABLED\\)/);
  assert.match(html, /Activation remains disabled in this preview build/);
});

test('database preview guards fail closed for funding, activation, and reward credits', () => {
  const fundingGuard = migration.slice(
    migration.indexOf('create or replace function public.apply_confirmed_sponsor_funding'),
    migration.indexOf('create or replace function public.sync_confirmed_sponsor_funding_to_campaign')
  );
  const activationGuard = migration.slice(
    migration.indexOf('create or replace function public.guard_campaign_activation'),
    migration.indexOf('-- Keep the privileged review implementation')
  );
  const reviewGuard = migration.slice(
    migration.indexOf('create or replace function private.review_campaign_view'),
    migration.indexOf('-- Preserve the existing browser RPC')
  );

  assert.match(fundingGuard, /begin\\s+raise exception 'Sponsor funding writes are disabled in preview mode'/);
  assert.match(activationGuard, /begin[\\s\\S]*?raise exception 'Campaign activation is disabled in preview mode'/);
  assert.match(reviewGuard, /if p_decision = 'verified' then\\s+raise exception 'Campaign view verification and reward credits are disabled in preview mode'/);
});

test('public campaign review RPC is invoker-only and delegates to the private function', () => {
  const publicWrapper = migration.slice(
    migration.indexOf('create or replace function public.review_campaign_view'),
    migration.indexOf('-- Keep the old tables intact')
  );
  assert.match(migration, /create schema if not exists private/);
  assert.match(migration, /revoke all on schema private from public, anon/);
  assert.match(migration, /grant usage on schema private to authenticated/);
  assert.match(migration, /revoke all on function private\\.review_campaign_view\\(uuid, text, text\\) from public, anon/);
  assert.match(publicWrapper, /language sql\\s+security invoker/);
  assert.match(publicWrapper, /select private\\.review_campaign_view\\(p_view_id, p_decision, p_review_note\\)/);
});

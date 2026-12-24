import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const migration = readFileSync(
  new URL('../supabase/migrations/20261224140000_unify_reward_ledger.sql', import.meta.url),
  'utf8'
);

test('admin campaign form explicitly selects a real sponsor profile', () => {
  assert.match(html, /id="campaign-sponsor"/);
  assert.match(app, /from\('sponsors'\)\.select\('id,business_name'\)/);
  assert.match(app, /Choose a valid sponsor profile before saving the campaign draft/);
  assert.match(app, /sponsor_id: selectedSponsorId/);
  assert.doesNotMatch(app, /\.eq\('owner_id', authData\.user\.id\)[\s\S]{0,180}No sponsor profile is linked to this account/);
});

test('admin campaign creation and editing keep campaigns in draft state', () => {
  assert.match(app, /status: 'draft'/);
  assert.match(app, /\.eq\('status', 'draft'\)\.select\('id'\)\.maybeSingle\(\)/);
  assert.match(html, /Draft only — use lifecycle controls below/);
  assert.doesNotMatch(html, /id="campaign-status"/);
});

test('campaign lifecycle actions use explicit forward transitions and stale-state protection', () => {
  assert.match(app, /draft: \['cancelled'\]/);
  assert.match(app, /active: \['paused', 'completed'\]/);
  assert.match(app, /paused: \['completed', 'cancelled'\]/);
  assert.match(app, /\.eq\('id', campaign\.id\)[\s\S]*?\.eq\('status', campaign\.status\)[\s\S]*?\.select\('id'\)/);
  assert.match(app, /isAdPerksAdmin\(authData\?\.user\)/);
  assert.match(app, /const CAMPAIGN_ACTIVATION_ENABLED = false/);
  assert.match(app, /Campaign activation is disabled in this preview build/);
});

test('database still requires confirmed funding and admin authorization before activation', () => {
  assert.match(migration, /Only an authorized AdPerks administrator can activate a campaign/);
  assert.match(migration, /Confirmed sponsor funding \(%\) does not cover campaign budget/);
  assert.match(migration, /Valid campaign start and end dates are required before activation/);
  assert.match(migration, /Campaign pools must match confirmed funding/);
});

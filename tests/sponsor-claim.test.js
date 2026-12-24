import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const migration = readFileSync(
  new URL('../supabase/migrations/20261224153000_claim_approved_sponsor_applications.sql', import.meta.url),
  'utf8'
);

test('sponsor claims require a verified matching account email and approved application', () => {
  assert.match(migration, /auth\.uid\(\)/);
  assert.match(migration, /email_confirmed_at is null/);
  assert.match(migration, /a\.status = 'approved'/);
  assert.match(migration, /lower\(btrim\(a\.email\)\) = lower\(btrim\(v_email\)\)/);
});

test('sponsor ownership cannot be created directly by public client roles', () => {
  assert.match(migration, /drop policy if exists "Sponsors create own records"/);
  assert.match(migration, /revoke insert on table public\.sponsors from anon, authenticated/);
  assert.match(migration, /grant execute on function public\.claim_my_approved_sponsor_applications\(\) to authenticated/);
  assert.match(migration, /set search_path = ''/);
  assert.match(migration, /create or replace function private\\.claim_my_approved_sponsor_applications/);
  assert.match(migration, /security invoker/);
  assert.match(migration, /create schema if not exists private/);
});

test('account UI offers the explicit sponsor claim action without auto-claiming', () => {
  assert.match(html, /id="sponsor-claim-button"/);
  assert.match(app, /supabase\.rpc\('claim_my_approved_sponsor_applications'\)/);
  assert.match(app, /sponsorClaimButton\?\.addEventListener\('click'/);
});

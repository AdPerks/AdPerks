import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const profileMigration = readFileSync(
  new URL('../supabase/migrations/20261225050000_create_member_profiles.sql', import.meta.url),
  'utf8'
);

test('member journey connects account creation, profile persistence, campaign discovery, and joining', () => {
  assert.match(html, /id="auth-form"/);
  assert.match(html, /id="member-profile-form"/);
  assert.match(html, /id="campaign-list"/);
  assert.match(html, /id="my-campaign-list"/);
  assert.match(app, /supabase\.auth\.signUp\(/);
  assert.match(app, /\.from\('member_profiles'\)[\s\S]*?\.upsert\(\{ user_id: signedInMember\.id, display_name: displayName \}, \{ onConflict: 'user_id' \}\)/);
  assert.match(app, /\.from\('campaigns'\)[\s\S]*?\.eq\('status', 'active'\)/);
  assert.match(app, /\.from\('campaign_participants'\)\.insert\(\{[\s\S]*?user_id: signedInMember\.id/);
  assert.match(app, /This records participation only; no ad views or rewards are activated/);
});

test('member profile database policy supports first save and confines access to the owner', () => {
  assert.match(profileMigration, /user_id uuid primary key references auth\.users\(id\) on delete cascade/i);
  assert.match(profileMigration, /for insert to authenticated[\s\S]*?with check \(auth\.uid\(\) = user_id\)/i);
  assert.match(profileMigration, /for update to authenticated[\s\S]*?using \(auth\.uid\(\) = user_id\)[\s\S]*?with check \(auth\.uid\(\) = user_id\)/i);
  assert.match(profileMigration, /grant select, insert, update on public\.member_profiles to authenticated/i);
  assert.match(profileMigration, /revoke all on public\.member_profiles from public, anon/i);
});

test('sponsor journey connects public proposal, approved-application claim, and owner-only draft workspace', () => {
  assert.match(html, /id="sponsor-form"/);
  assert.match(html, /id="sponsor-claim-button"/);
  assert.match(html, /id="sponsor-campaign-form"/);
  assert.match(app, /\.from\('sponsor_applications'\)\.insert\(proposal\)/);
  assert.match(app, /supabase\.rpc\('claim_my_approved_sponsor_applications'\)/);
  assert.match(app, /\.from\('sponsors'\)[\s\S]*?\.eq\('owner_id', user\.id\)/);
  assert.match(app, /\.in\('sponsor_id', ownedSponsorProfiles\.map\(profile => profile\.id\)\)/);
  assert.match(app, /status: 'draft'/);
  assert.match(app, /Draft created\. It is not active, funded, or visible to members\./);
});

test('admin journey enforces role checks and stale-state-safe sponsor and campaign review', () => {
  assert.match(html, /id="admin-dashboard"/);
  assert.match(html, /id="sponsor-applications-list"/);
  assert.match(html, /id="admin-campaign-list"/);
  assert.match(app, /function isAdPerksAdmin\(user\)[\s\S]*?user\?\.app_metadata\?\.role === 'admin'/);
  assert.match(app, /\.from\('sponsor_applications'\)[\s\S]*?\.eq\('id', application\.id\)[\s\S]*?\.eq\('status', currentStatus\)/);
  assert.match(app, /\.from\('campaigns'\)[\s\S]*?\.eq\('id', campaign\.id\)[\s\S]*?\.eq\('status', campaign\.status\)/);
});

test('preview user journeys cannot activate campaigns, verify rewards, or confirm funding', () => {
  assert.match(app, /const REAL_FUNDING_ENABLED = false/);
  assert.match(app, /const CAMPAIGN_ACTIVATION_ENABLED = false/);
  assert.match(app, /const REWARD_VERIFICATION_ENABLED = false/);
  assert.match(app, /if \(!REAL_FUNDING_ENABLED && fundingForm\)/);
  assert.match(app, /if \(nextStatus === 'active' && !CAMPAIGN_ACTIVATION_ENABLED\)/);
});

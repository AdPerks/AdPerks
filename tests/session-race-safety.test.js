import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');

test('sign-out invalidates pending dashboard requests and clears member session state', () => {
  assert.match(app, /dashboardRequestVersion\s*\+=\s*1;\s*signedInMember\s*=\s*null;/);
  assert.match(app, /if \(sponsorWorkspace\) sponsorWorkspace\.hidden = true;/);
});

test('member dashboard ignores stale responses after logout or account switching', () => {
  assert.match(app, /const requestVersion = \+\+dashboardRequestVersion;/);
  assert.match(app, /requestVersion !== dashboardRequestVersion \|\| signedInMember\?\.id !== user\.id/);
  assert.match(app, /const participationResult = await supabase[\s\S]*?requestVersion !== dashboardRequestVersion \|\| signedInMember\?\.id !== user\.id/);
});

test('sponsor workspace checks session freshness after each database request', () => {
  assert.match(app, /async function loadSponsorWorkspace\(user, requestVersion(?: = dashboardRequestVersion)?\)/);
  assert.match(app, /profileError[\s\S]*?requestVersion !== dashboardRequestVersion \|\| signedInMember\?\.id !== user\.id/);
  assert.match(app, /campaignError[\s\S]*?requestVersion !== dashboardRequestVersion \|\| signedInMember\?\.id !== user\.id/);
});

test('manual sponsor workspace refreshes reuse the current session version', () => {
  assert.match(app, /async function loadSponsorWorkspace\(user, requestVersion = dashboardRequestVersion\)/);
});


test('campaign joining ignores responses after the signed-in account changes', () => {
  const handler = app.slice(
    app.indexOf("campaignList?.addEventListener('click'"),
    app.indexOf("memberProfileForm?.addEventListener('submit'")
  );
  assert.match(handler, /const requestUser = signedInMember/);
  assert.match(handler, /const requestVersion = dashboardRequestVersion/);
  assert.match(handler, /requestVersion !== dashboardRequestVersion \|\| signedInMember\?\.id !== requestUser\.id/);
});

test('member profile saves ignore stale account responses and cleanup', () => {
  const handler = app.slice(
    app.indexOf("memberProfileForm?.addEventListener('submit'"),
    app.indexOf("const adminNavLink")
  );
  assert.match(handler, /const requestUser = signedInMember/);
  assert.match(handler, /const requestVersion = dashboardRequestVersion/);
  assert.match(handler, /requestVersion !== dashboardRequestVersion \|\| signedInMember\?\.id !== requestUser\.id/);
  assert.match(handler, /requestVersion === dashboardRequestVersion && signedInMember\?\.id === requestUser\.id/);
});

test('sponsor campaign draft saves remain bound to the account that submitted them', () => {
  const start = app.indexOf("sponsorCampaignForm?.addEventListener('submit'");
  const end = app.indexOf("sponsorCampaignCancel?.addEventListener", start);
  const handler = app.slice(start, end);
  assert.match(handler, /const requestUser = signedInMember/);
  assert.match(handler, /const requestVersion = dashboardRequestVersion/);
  assert.match(handler, /await loadSponsorWorkspace\(requestUser, requestVersion\)/);
  assert.match(handler, /requestVersion !== dashboardRequestVersion \|\| signedInMember\?\.id !== requestUser\.id/);
});

test('admin campaign draft saves stop stale UI updates after auth changes', () => {
  const start = app.indexOf("campaignAdminForm?.addEventListener('submit'");
  const end = app.indexOf("campaignCancelEdit?.addEventListener", start);
  const handler = app.slice(start, end);
  assert.match(handler, /const requestVersion = adminRequestVersion/);
  assert.match(handler, /requestVersion !== adminRequestVersion/);
  assert.match(handler, /requestVersion === adminRequestVersion/);
});

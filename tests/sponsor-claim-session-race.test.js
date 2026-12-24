import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');

test('sponsor claim results are bound to the account and request that started them', () => {
  const start = app.indexOf('async function claimApprovedSponsorApplications()');
  const end = app.indexOf('\nsponsorClaimButton?.addEventListener', start);
  assert.ok(start >= 0 && end > start, 'sponsor claim handler should exist');
  const claim = app.slice(start, end);
  assert.match(claim, /const user = signedInMember;/);
  assert.match(claim, /const requestVersion = dashboardRequestVersion;/);
  assert.match(claim, /requestVersion !== dashboardRequestVersion \|\| signedInMember\?\.id !== user\.id/);
  assert.match(claim, /await loadSponsorWorkspace\(user, requestVersion\)/);
  assert.match(claim, /if \(requestVersion === dashboardRequestVersion && signedInMember\?\.id === user\.id\)/);
});

test('sign-out invalidates any in-flight sponsor claim response', () => {
  assert.match(app, /dashboardRequestVersion \+= 1;\s*signedInMember = null;/);
});
test('account changes release a sponsor claim button held by a stale request', () => {
  assert.match(app, /if \(sponsorClaimButton && \(!signedIn \|\| signedInMember\?\.id !== user\?\.id\)\)\s*\{\s*sponsorClaimButton\.disabled = false;/);
});

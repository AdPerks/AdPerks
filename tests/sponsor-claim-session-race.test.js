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
test('account changes release controls held by stale member and admin requests', () => {
  assert.match(app, /const accountChanged = !signedIn \|\| signedInMember\?\.id !== user\?\.id/);
  const start = app.indexOf('function setSignedIn(user)');
  const end = app.indexOf('\nfunction setAuthMode', start);
  const handler = app.slice(start, end);
  for (const control of ['sponsorClaimButton', 'sponsorCampaignSave', 'memberProfileSave', 'campaignSaveButton']) {
    assert.match(handler, new RegExp('if \\(' + control + '\\)'));
    assert.match(handler, new RegExp(control + '\\.disabled = false'));
  }
});

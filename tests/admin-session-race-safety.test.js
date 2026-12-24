import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');

test('admin dashboard requests are invalidated when account or administrator access changes', () => {
  assert.match(app, /let adminRequestVersion = 0/);
  const start = app.indexOf('function setSignedIn(user)');
  const end = app.indexOf('\nfunction setAuthMode', start);
  const handler = app.slice(start, end);
  assert.match(handler, /const accountChanged = !signedIn \|\| signedInMember\?\.id !== user\?\.id;[\s\S]*?const adminAccessChanged = signedIn && isAdPerksAdmin\(signedInMember\) !== isAdPerksAdmin\(user\);[\s\S]*?if \(accountChanged \|\| adminAccessChanged\) adminRequestVersion \+= 1/);
});
test('admin campaign-view and sponsor-application reads ignore stale responses', () => {
  for (const name of ['loadCampaignViews', 'loadSponsorApplications']) {
    const start = app.indexOf('async function ' + name + '(');
    assert.ok(start >= 0, name + ' exists');
    const end = app.indexOf('\n}\n', start);
    const body = app.slice(start, end);
    assert.match(body, /const requestVersion = adminRequestVersion/);
    assert.match(body, /requestVersion !== adminRequestVersion/);
  }
});

test('admin funding and campaign reads ignore stale responses after auth changes', () => {
  for (const name of ['loadFundingOptions', 'loadSponsorFunding', 'loadAdminCampaigns']) {
    const start = app.indexOf('async function ' + name + '(');
    assert.ok(start >= 0, name + ' exists');
    const end = app.indexOf('\n}\n', start);
    const body = app.slice(start, end);
    assert.match(body, /const requestVersion = adminRequestVersion/);
    assert.match(body, /requestVersion !== adminRequestVersion/);
  }
});

test('admin review and lifecycle mutations stop updating the UI after auth changes', () => {
  for (const name of ['reviewCampaignView', 'updateSponsorStatus', 'updateCampaignStatus']) {
    const start = app.indexOf('async function ' + name + '(');
    assert.ok(start >= 0, name + ' exists');
    const end = app.indexOf('\n}\n', start);
    const body = app.slice(start, end);
    assert.match(body, /const requestVersion = adminRequestVersion/);
    assert.match(body, /requestVersion !== adminRequestVersion/);
  }
});

test('account changes release submit buttons held by stale in-flight requests', () => {
  const start = app.indexOf('function setSignedIn(user)');
  const end = app.indexOf('\nfunction setAuthMode', start);
  const handler = app.slice(start, end);
  assert.match(handler, /const accountChanged = !signedIn \|\| signedInMember\?\.id !== user\?\.id/);
  for (const selector of ['sponsorCampaignSave', 'memberProfileSave', 'campaignSaveButton']) {
    assert.match(handler, new RegExp(selector + '\\.disabled = false'));
  }
});

test('losing admin access clears privileged dashboard records and cached selections', () => {
  const start = app.indexOf('function setAdminVisibility(user, clearCachedData = false)');
  const end = app.indexOf('\nasync function loadSponsorApplications', start);
  const body = app.slice(start, end);
  assert.match(body, /if \(!allowed \|\| clearCachedData\)/);
  for (const panel of ['sponsorApplicationsList', 'campaignViewsList', 'campaignAdminList', 'fundingList']) {
    assert.match(body, new RegExp(panel + '\\?\\.replaceChildren'));
  }
  assert.match(body, /adminCampaignRows = \[\]/);
  assert.match(body, /adminSponsorProfiles = \[\]/);
});

test('same-account auth refreshes do not invalidate in-flight admin or member requests', () => {
  const start = app.indexOf('function setSignedIn(user)');
  const end = app.indexOf('\nfunction setAuthMode', start);
  const handler = app.slice(start, end);
  assert.match(handler, /if \(!accountChanged && !adminAccessChanged\) return/);
  const sameAccountReturn = handler.indexOf('if (!accountChanged && !adminAccessChanged) return;');
  assert.ok(sameAccountReturn >= 0, 'same-account auth events should skip a full dashboard reload');
  assert.ok(sameAccountReturn < handler.indexOf('void loadMemberDashboard(user)'), 'same-account return must precede dashboard reload');
});


test('administrator role changes invalidate stale admin requests and reload newly granted access', () => {
  const start = app.indexOf('function setSignedIn(user)');
  const end = app.indexOf('\nfunction setAuthMode', start);
  const handler = app.slice(start, end);
  assert.match(handler, /const adminAccessChanged = signedIn && isAdPerksAdmin\(signedInMember\) !== isAdPerksAdmin\(user\)/);
  assert.match(handler, /if \(accountChanged \|\| adminAccessChanged\) adminRequestVersion \+= 1/);
  assert.match(handler, /signedInMember = user/);
  assert.match(handler, /if \(isAdPerksAdmin\(user\)\) \{/);
});

test('switching between administrator accounts clears the previous account cached records before reload', () => {
  const visibilityStart = app.indexOf('function setAdminVisibility(user, clearCachedData = false)');
  const visibilityEnd = app.indexOf('\nasync function loadSponsorApplications', visibilityStart);
  const visibility = app.slice(visibilityStart, visibilityEnd);
  assert.match(visibility, /if \(!allowed \|\| clearCachedData\)/);
  for (const element of ['sponsorApplicationsList', 'campaignViewsList', 'campaignAdminList', 'fundingList']) {
    assert.match(visibility, new RegExp(element + '\\?\\.replaceChildren\\(\\)'));
  }
  assert.match(visibility, /adminCampaignRows = \[\]/);
  assert.match(visibility, /adminSponsorProfiles = \[\]/);
  const signInStart = app.indexOf('function setSignedIn(user)');
  const signInEnd = app.indexOf('\nfunction setAuthMode', signInStart);
  const signIn = app.slice(signInStart, signInEnd);
  assert.match(signIn, /setAdminVisibility\\(user, accountChanged \\|\\| adminAccessChanged\\)/);
});

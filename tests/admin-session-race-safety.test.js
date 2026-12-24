import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');

test('admin dashboard requests are invalidated whenever auth state changes', () => {
  assert.match(app, /let adminRequestVersion = 0/);
  assert.match(app, /function setSignedIn\(user\)[\s\S]{0,160}adminRequestVersion \+= 1/);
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

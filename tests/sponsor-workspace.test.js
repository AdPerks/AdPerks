import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('sponsor workspace loads only sponsor profiles owned by the signed-in user', () => {
  assert.match(app, /\.from\('sponsors'\)[\s\S]{0,180}\.eq\('owner_id', user\.id\)/);
  assert.match(app, /\.in\('sponsor_id', ownedSponsorProfiles\.map\(profile => profile\.id\)\)/);
});

test('sponsors can create draft campaigns but cannot activate them from the sponsor workspace', () => {
  assert.match(app, /status: 'draft'/);
  assert.match(app, /\.eq\('status', 'draft'\)/);
  assert.match(app, /Draft created\. It is not active, funded, or visible to members\./);
  assert.match(html, /id="sponsor-campaign-form"/);
  assert.match(html, /id="sponsor-campaign-save" type="submit">Save draft/);
});

test('sponsor workspace presents proposed budget allocation as unconfirmed', () => {
  assert.match(html, /Proposed campaign budget/);
  assert.match(html, /Funding must be independently confirmed/);
  assert.match(app, /Proposed budget:/);
  assert.match(app, /Draft only\. No funding has been confirmed/);
});

test('only draft campaigns expose the edit action in sponsor workspace', () => {
  assert.match(app, /if \(campaign\.status === 'draft'\)/);
  assert.match(app, /if \(!campaign \|\| campaign\.status !== 'draft'/);
});

test('sponsor draft budget uses the same PHP 100,000,000 ceiling as sponsor proposals', () => {
  assert.match(html, /id="sponsor-campaign-budget"[^>]*max="100000000"/);
  assert.match(app, /budget < 0 \|\| budget > 100000000/);
  assert.match(app, /proposed budget from PHP 0 to PHP 100,000,000/);
});

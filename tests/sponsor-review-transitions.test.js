import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');

test('sponsor application review exposes only forward status transitions', () => {
  assert.match(app, /pending:\s*\[\['under_review', 'Mark under review'\], \['approved', 'Approve'\], \['rejected', 'Reject'\]\]/);
  assert.match(app, /under_review:\s*\[\['approved', 'Approve'\], \['rejected', 'Reject'\]\]/);
  assert.match(app, /allowedTransitions\[application\.status\] \|\| \[\]/);
  assert.doesNotMatch(app, /\['approved', 'Approve'\], \['rejected', 'Reject'\]\]\]\)\.forEach/);
});

test('sponsor application updates recheck admin role and current database status', () => {
  assert.match(app, /async function updateSponsorStatus\(application, nextStatus, button\)/);
  assert.match(app, /!isAdPerksAdmin\(data\?\.user\)/);
  assert.match(app, /\.eq\('id', application\.id\)\s*\.eq\('status', currentStatus\)\s*\.select\('id'\)/);
  assert.match(app, /if \(error \|\| !updatedRows\?\.length\)/);
});

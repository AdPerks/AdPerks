import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');

test('client rendering avoids HTML-string injection sinks', () => {
  assert.doesNotMatch(app, /\\.innerHTML\\s*=/i);
  assert.doesNotMatch(app, /insertAdjacentHTML\\s*\\(/i);
  assert.doesNotMatch(app, /document\\.write\\s*\\(/i);
  assert.doesNotMatch(app, /\\beval\\s*\\(/i);
  assert.doesNotMatch(app, /new\\s+Function\\s*\\(/i);
});

test('user-controlled sponsor and campaign fields are rendered as text nodes', () => {
  assert.match(app, /business_name[\\s\\S]{0,240}?textContent/);
  assert.match(app, /campaign\\.title[\\s\\S]{0,240}?textContent/);
  assert.match(app, /campaign_description[\\s\\S]{0,320}?textContent/);
});

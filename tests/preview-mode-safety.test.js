import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('real funding writes are disabled in the preview build', () => {
  assert.match(app, /const REAL_FUNDING_ENABLED = false/);
  assert.match(app, /fundingForm\.querySelectorAll\('input, select, button\[type="submit"\]'\)/);
  assert.match(app, /if \(!REAL_FUNDING_ENABLED\)[\s\S]*?real sponsor funding records cannot be created or confirmed/);
  assert.match(html, /Funding disabled in preview/);
  assert.match(html, /Preview mode: this form is intentionally disabled/);
});

test('pending funding records are read-only and cannot be confirmed from the UI', () => {
  const pendingBlock = app.slice(
    app.indexOf("if (record.status === 'pending')"),
    app.indexOf('\n    fragment.append(card);', app.indexOf("if (record.status === 'pending')"))
  );
  assert.match(pendingBlock, /read-only in preview mode/);
  assert.doesNotMatch(pendingBlock, /Confirm settled funds|Delete pending record|\.update\(|\.delete\(/);
});

test('campaign activation is disabled while draft review remains available', () => {
  assert.match(app, /const CAMPAIGN_ACTIVATION_ENABLED = false/);
  assert.match(app, /if \(nextStatus === 'active' && !CAMPAIGN_ACTIVATION_ENABLED\)/);
  assert.match(html, /Activation remains disabled in this preview build/);
});

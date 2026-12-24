import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');

test('pending signup keeps the email address available for resend', () => {
  assert.match(app, /authForm\.reset\(\);\s*if \(emailInput\) emailInput\.value = email/);
  assert.match(app, /Keep this email address here so you can request a fresh link/);
});

test('expired or already-consumed confirmation links explain the safe recovery path', () => {
  assert.match(app, /one-time token not found/);
  assert.match(app, /may have expired or already been opened/);
  assert.match(app, /checked automatically before you click them/);
  assert.match(app, /if \(resendButton\) resendButton\.hidden = false/);
});

test('resend uses the signup confirmation flow and preserves the user-entered address', () => {
  assert.match(app, /supabase\.auth\.resend\(\{\s*type: 'signup',\s*email,/);
  assert.match(app, /emailRedirectTo: 'https:\/\/adperks\.github\.io\/AdPerks\//);
});

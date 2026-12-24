import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');

test('Supabase signup confirmation callbacks verify token_hash with the signup OTP type', () => {
  assert.match(app, /const confirmationType = callbackParams\.get\('type'\)/);
  assert.match(app, /confirmationToken && confirmationType === 'signup'/);
  assert.match(app, /supabase\.auth\.verifyOtp\(\{\s*token_hash: confirmationToken,\s*type: 'signup'/);
  assert.doesNotMatch(app, /confirmationToken && confirmationType === 'email'/);
});

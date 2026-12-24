import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('account UI exposes accessible password recovery controls', () => {
  assert.match(html, /id="forgot-password"[^>]*type="button"[^>]*hidden/);
  assert.match(html, /id="auth-recovery-form"[^>]*hidden/);
  assert.match(html, /id="recovery-password"[^>]*type="password"[^>]*minlength="8"/);
  assert.match(html, /id="recovery-submit"[^>]*type="submit"/);
});

test('password reset requests require an email and use a fixed trusted redirect', () => {
  assert.match(app, /forgotPasswordButton\?\.addEventListener\('click'/);
  assert.match(app, /if \(!email\)[\s\S]*?emailInput\?\.focus\(\)/);
  assert.match(app, /supabase\.auth\.resetPasswordForEmail\(email,\s*\{\s*redirectTo: 'https:\/\/adperks\.github\.io\/AdPerks\/'\s*\}\)/);
  assert.match(app, /If an account exists for that email, a password reset link has been sent/);
});

test('password recovery accepts only a minimum-length password and updates the signed-in recovery session', () => {
  assert.match(app, /recoveryForm\?\.addEventListener\('submit'/);
  assert.match(app, /password\.length < 8/);
  assert.match(app, /supabase\.auth\.updateUser\(\{ password \}\)/);
  assert.match(app, /recoveryForm\.reset\(\);\s*recoveryForm\.hidden = true/);
  assert.match(app, /event === 'PASSWORD_RECOVERY'[\s\S]*?recoveryForm\.hidden = false/);
});

test('password recovery controls are revealed only in sign-in mode or after a verified recovery event', () => {
  assert.match(app, /forgotPasswordButton\) forgotPasswordButton\.hidden = !signIn/);
  assert.match(app, /if \(recoveryForm\) recoveryForm\.hidden = true/);
  assert.match(app, /event === 'PASSWORD_RECOVERY'[\s\S]*?Password reset link verified/);
});

test('signing out clears and hides any active password recovery state', () => {
  const signedOutBranch = app.split('  } else {\n    dashboardRequestVersion += 1;')[1]?.split('\n  }\n}')[0] || '';
  assert.match(signedOutBranch, /recoveryForm\) recoveryForm\.hidden = true/);
  assert.match(signedOutBranch, /recoveryPasswordInput\) recoveryPasswordInput\.value = ''/);
});

test('password recovery UI requires a verified Supabase user session', () => {
  assert.match(app, /event === 'PASSWORD_RECOVERY' && session\?\.user/);
  const start = app.indexOf("supabase.auth.onAuthStateChange((event, session) =>");
  const end = app.indexOf("\n});", start);
  assert.ok(start >= 0 && end > start, 'auth state listener should exist');
  const listener = app.slice(start, end);
  assert.match(listener, /if \(event === 'PASSWORD_RECOVERY' && session\?\.user\)/);
  assert.match(listener, /recoveryForm\) recoveryForm\.hidden = false/);
});

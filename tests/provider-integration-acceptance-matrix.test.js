import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const matrix = readFileSync(
  new URL('../docs/provider-integration-acceptance-matrix.md', import.meta.url),
  'utf8'
);

test('provider acceptance matrix covers authentication, replay, and duplicate delivery', () => {
  assert.match(matrix, /Valid provider signature and supported event/);
  assert.match(matrix, /Missing or invalid signature/);
  assert.match(matrix, /Replayed or expired event/);
  assert.match(matrix, /Duplicate provider delivery/);
});

test('provider acceptance matrix blocks untrusted campaign and reward data', () => {
  assert.match(matrix, /Unknown provider account or placement/);
  assert.match(matrix, /Callback includes a reward amount/);
  assert.match(matrix, /Inactive, expired, or unfunded campaign/);
});

test('provider acceptance matrix requires review and ledger-safe outcomes', () => {
  assert.match(matrix, /Authorized reviewer approves valid evidence/);
  assert.match(matrix, /Reviewer rejects evidence/);
  assert.match(matrix, /Reversal is authorized/);
  assert.match(matrix, /at most one ledger credit/);
});

test('production launch remains gated on provider policy, documented verification, and security review', () => {
  assert.match(matrix, /written policy explicitly permits/);
  assert.match(matrix, /official webhook documentation is reviewed/);
  assert.match(matrix, /server-side secret storage/);
  assert.match(matrix, /qualified adult project owner and deployment reviewer/);
  assert.match(matrix, /real reward\/payout operations disabled/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const contract = readFileSync(
  new URL('../docs/provider-event-ingestion-contract.md', import.meta.url),
  'utf8'
);

test('provider callbacks are authenticated server-side and client evidence is untrusted', () => {
  assert.match(contract, /browser.*never.*authority for a billable view/i);
  assert.match(contract, /Only a server-side adapter/i);
  assert.match(contract, /Verify the provider signature/i);
  assert.match(contract, /exact raw request bytes/i);
  assert.match(contract, /Do not invent a signature header/i);
});

test('ingestion requires replay protection, event idempotency, and server-side campaign mapping', () => {
  assert.match(contract, /timestamp\/replay window/i);
  assert.match(contract, /unique idempotency key/i);
  assert.match(contract, /map the provider's authenticated placement\/campaign reference/i);
  assert.match(contract, /Never accept a reward amount/i);
});

test('provider evidence cannot directly create a reward without separate review', () => {
  assert.match(contract, /evidence for review, not as an automatic reward/i);
  assert.match(contract, /separate authorized review transition/i);
  assert.match(contract, /ledger idempotency constraints/i);
  assert.match(contract, /Unknown provider configuration: fail closed/i);
});

test('provider selection and production activation are explicitly out of scope', () => {
  assert.match(contract, /does not select an ad provider/i);
  assert.match(contract, /does not.*enable rewards/i);
  assert.match(contract, /Confirm in writing that the provider permits incentivized traffic/i);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { splitCampaignBudget } from '../lib/campaign-allocation.js';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');

test('campaign allocation uses exact centavos and conserves every cent', () => {
  for (const budget of ['0', '0.01', '0.05', '0.07', '1.23', '99.99', '100000000']) {
    const allocation = splitCampaignBudget(budget);
    const totalCents = Math.round(Number(budget) * 100);
    assert.equal(Math.round(allocation.member * 100) + Math.round(allocation.platform * 100), totalCents);
    assert.equal(allocation.total, totalCents / 100);
  }
});

test('campaign allocation rounds the 40 percent member share to the nearest cent', () => {
  assert.deepEqual(splitCampaignBudget('0.05'), { total: 0.05, member: 0.02, platform: 0.03 });
  assert.deepEqual(splitCampaignBudget('0.07'), { total: 0.07, member: 0.03, platform: 0.04 });
  assert.deepEqual(splitCampaignBudget('100'), { total: 100, member: 40, platform: 60 });
});

test('decimal input is exact and unsupported precision is rejected instead of silently rounded', () => {
  assert.deepEqual(splitCampaignBudget('1.01'), { total: 1.01, member: 0.40, platform: 0.61 });
  assert.deepEqual(splitCampaignBudget('1.05'), { total: 1.05, member: 0.42, platform: 0.63 });
  for (const value of ['1.005', '0.001', '1e3', '1,000.00', '']) {
    assert.equal(splitCampaignBudget(value), null);
  }
  assert.equal(splitCampaignBudget(1.005), null);
});

test('campaign budget limit matches PostgreSQL NUMERIC(14,2)', () => {
  const maximum = splitCampaignBudget('999999999999.99');
  assert.ok(maximum);
  assert.equal(maximum.total, 999999999999.99);
  assert.equal(
    Math.round(maximum.member * 100) + Math.round(maximum.platform * 100),
    99999999999999
  );
  for (const value of ['1000000000000', '999999999999.999', '90071992547409.92']) {
    assert.equal(splitCampaignBudget(value), null);
  }
});

test('invalid, negative, and unsafe campaign budgets fail closed', () => {
  for (const value of [-0.01, '-1', 'not-a-number', Infinity, Number.MAX_SAFE_INTEGER, '90071992547409.92']) {
    assert.equal(splitCampaignBudget(value), null);
  }
});

test('sponsor and administrator campaign forms share the centavo-safe allocation helper', () => {
  assert.match(app, /import \{ splitCampaignBudget \} from '\.\/lib\/campaign-allocation\.js'/);
  assert.match(app, /function syncSponsorCampaignAllocation\(\)[\s\S]*?splitCampaignBudget\(budget\)/);
  assert.match(app, /function syncCampaignAllocation\(\)[\s\S]*?splitCampaignBudget\(budgetInput\.value \|\| 0\)/);
});

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { chromium } from 'playwright';

const root = process.cwd(), port = 4173;
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
    const relative = normalize(pathname === '/' ? 'index.html' : pathname.slice(1));
    if (relative.startsWith('..')) throw new Error('Invalid path');
    response.writeHead(200, { 'content-type': mime[extname(relative)] || 'application/octet-stream' });
    response.end(await readFile(join(root, relative)));
  } catch { response.writeHead(404); response.end('Not found'); }
});

const supabaseBrowserStub = String.raw`
const seed = () => ({
  member_profiles: [], campaign_participants: [], campaign_views: [], reward_ledger: [],
  campaigns: [{ id: 'campaign-active-1', sponsor_id: 'sponsor-1', title: 'Community Reading Drive',
    description: 'A preview campaign for testing member participation safely.', status: 'active',
    sponsor_budget: 1000, reward_per_view: 0, member_pool: 400, platform_pool: 600,
    currency: 'PHP', starts_at: null, ends_at: null, created_at: '2026-12-20T00:00:00.000Z' }],
  sponsors: [{ id: 'sponsor-1', owner_id: 'sponsor-user', business_name: 'Seed Sponsor', created_at: '2026-12-20T00:00:00.000Z' }],
  sponsor_applications: [{ id: 'application-1', business_name: 'Sample Sponsor Co.', contact_name: 'Taylor Test',
    email: 'sponsor@adperks.test', website: null, campaign_goal: 'Community awareness',
    campaign_description: 'A seeded application used only by isolated browser tests.',
    proposed_budget: 1000, status: 'pending', created_at: '2026-12-20T00:00:00.000Z' }],
  sponsor_application_activity: [], sponsor_funding: []
});
const clone = value => JSON.parse(JSON.stringify(value));
function makeClient() {
  const state = { tables: seed(), user: null, listeners: [], writes: [] };
  const users = {
    'member@adperks.test': { id: 'member-user', email: 'member@adperks.test', user_metadata: { display_name: 'Member Tester' }, app_metadata: {} },
    'sponsor@adperks.test': { id: 'sponsor-user', email: 'sponsor@adperks.test', user_metadata: { display_name: 'Sponsor Tester' }, app_metadata: {} },
    'admin@adperks.test': { id: 'admin-user', email: 'admin@adperks.test', user_metadata: { display_name: 'Admin Tester' }, app_metadata: { role: 'admin' } }
  };
  const notify = event => state.listeners.forEach(callback => callback(event, state.user ? { user: state.user } : null));
  class Query {
    constructor(table) { this.table = table; this.op = 'select'; this.payload = null; this.filters = []; this.returning = false; this.singleMode = ''; }
    select() { if (this.op !== 'select') this.returning = true; return this; }
    insert(payload) { this.op = 'insert'; this.payload = payload; return this; }
    upsert(payload) { this.op = 'upsert'; this.payload = payload; return this; }
    update(payload) { this.op = 'update'; this.payload = payload; return this; }
    eq(key, value) { this.filters.push(row => row[key] === value); return this; }
    in(key, values) { this.filters.push(row => values.includes(row[key])); return this; }
    order() { return this; } limit() { return this; } range() { return this; }
    maybeSingle() { this.singleMode = 'maybe'; return this.execute(); }
    single() { this.singleMode = 'single'; return this.execute(); }
    matches(row) { return this.filters.every(filter => filter(row)); }
    async execute() {
      const rows = state.tables[this.table] ||= [];
      let data = null;
      if (this.op === 'select') data = rows.filter(row => this.matches(row)).map(clone);
      if (this.op === 'insert' || this.op === 'upsert') {
        const values = (Array.isArray(this.payload) ? this.payload : [this.payload]).map(item => Object.assign({ id: this.table + '-' + (rows.length + 1), created_at: new Date().toISOString() }, clone(item)));
        for (const value of values) {
          if (this.op === 'upsert' && this.table === 'member_profiles') {
            const existing = rows.find(row => row.user_id === value.user_id);
            if (existing) Object.assign(existing, value); else rows.push(value);
          } else if (this.table === 'campaign_participants' && rows.some(row => row.user_id === value.user_id && row.campaign_id === value.campaign_id)) {
            return { data: null, error: { code: '23505', message: 'Already joined' } };
          } else rows.push(value);
          state.writes.push({ table: this.table, operation: this.op, value: clone(value) });
        }
        data = this.returning ? values.map(clone) : null;
      }
      if (this.op === 'update') {
        const changed = [];
        rows.forEach(row => { if (this.matches(row)) { Object.assign(row, clone(this.payload)); changed.push(clone(row)); } });
        data = this.returning ? changed : null;
      }
      if (this.singleMode) {
        const one = Array.isArray(data) ? data[0] || null : data;
        return { data: one, error: this.singleMode === 'single' && !one ? { message: 'No row' } : null };
      }
      return { data, error: null, count: this.op === 'select' ? data.length : null };
    }
    then(resolve, reject) { return this.execute().then(resolve, reject); }
  }
  return {
    __state: state,
    auth: {
      onAuthStateChange(callback) { state.listeners.push(callback); return { data: { subscription: { unsubscribe() {} } } }; },
      async getSession() { return { data: { session: state.user ? { user: state.user } : null }, error: null }; },
      async getUser() { return { data: { user: state.user }, error: null }; },
      async signInWithPassword({ email }) {
        if (!users[email]) return { data: {}, error: { message: 'Invalid login credentials' } };
        state.user = clone(users[email]); notify('SIGNED_IN');
        return { data: { user: state.user, session: { user: state.user } }, error: null };
      },
      async signUp({ email, options }) {
        const user = { id: 'new-member', email, user_metadata: options?.data || {}, app_metadata: {} };
        state.user = user; notify('SIGNED_IN'); return { data: { user, session: { user } }, error: null };
      },
      async signOut() { state.user = null; notify('SIGNED_OUT'); return { error: null }; },
      async resend() { return { error: null }; }, async resetPasswordForEmail() { return { error: null }; },
      async updateUser() { return { error: null }; }, async verifyOtp() { return { data: { user: state.user }, error: null }; }
    },
    from(table) { return new Query(table); },
    async rpc(name) {
      if (name === 'claim_my_approved_sponsor_applications') {
        const application = state.tables.sponsor_applications.find(item => item.email === state.user?.email && item.status === 'approved');
        if (!application) return { data: [], error: null };
        let profile = state.tables.sponsors.find(item => item.owner_id === state.user.id);
        if (!profile) {
          profile = { id: 'claimed-sponsor-1', owner_id: state.user.id, business_name: application.business_name, created_at: new Date().toISOString() };
          state.tables.sponsors.push(profile);
        }
        return { data: [{ id: profile.id, business_name: profile.business_name }], error: null };
      }
      return { data: [], error: null };
    }
  };
}
const client = makeClient();
window.__adperksTestClient = client;
export function createClient() { return client; }
`;

const browser = await chromium.launch({ headless: true });
const report = [], pageErrors = [];
async function newPage() {
  const page = await browser.newPage();
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.route('https://esm.sh/@supabase/supabase-js@2', route =>
    route.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: supabaseBrowserStub }));
  await page.goto('http://127.0.0.1:' + port + '/', { waitUntil: 'networkidle' });
  return page;
}
async function signIn(page, email) {
  await page.locator('[data-app-view="account"]').first().click();
  await page.locator('#auth-mode').click();
  await page.locator('#auth-email').fill(email);
  await page.locator('#auth-password').fill('PreviewOnly123!');
  await page.locator('#auth-submit').click();
  await page.locator('#account-view').waitFor({ state: 'visible' });
}

try {
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
  {
    const page = await newPage();
    await page.locator('[data-app-view="sponsors"]').first().click();
    await page.locator('#sponsor-form [name="business_name"]').fill('Browser Test Sponsor');
    await page.locator('#sponsor-form [name="contact_name"]').fill('Casey Tester');
    await page.locator('#sponsor-form [name="email"]').fill('casey@example.test');
    await page.locator('#sponsor-form [name="campaign_goal"]').fill('Introduce a community reading program');
    await page.locator('#sponsor-form [name="campaign_description"]').fill('A browser-only test proposal with no funding request or external contact.');
    await page.locator('#sponsor-form [name="consent"]').check();
    await page.locator('#sponsor-submit').click();
    await page.getByText(/Thank you\. Your sponsor proposal has been submitted/).waitFor();
    report.push('PASS public sponsor proposal submission');
    await page.close();
  }
  {
    const page = await newPage();
    await signIn(page, 'member@adperks.test');
    await page.locator('#member-display-name').fill('Member E2E');
    await page.locator('#member-profile-save').click();
    await page.getByText('Profile saved successfully.').waitFor();
    assert.equal(await page.locator('#admin-dashboard').isVisible(), false);
    assert.equal(await page.locator('#admin-nav-link').isVisible(), false);
    await page.getByText('Community Reading Drive').first().waitFor();
    await page.locator('[data-campaign-join="campaign-active-1"]').click();
    await page.getByText(/This records participation only/).waitFor();
    const state = await page.evaluate(() => window.__adperksTestClient.__state);
    assert.equal(state.tables.member_profiles[0].display_name, 'Member E2E');
    assert.equal(state.tables.campaign_participants.length, 1);
    assert.equal(state.tables.reward_ledger.length, 0);
    report.push('PASS member sign-in, profile save, campaign discovery, and participation-only join');
    await page.close();
  }
  {
    const page = await newPage();
    await signIn(page, 'sponsor@adperks.test');
    await page.evaluate(() => { window.__adperksTestClient.__state.tables.sponsor_applications[0].status = 'approved'; });
    await page.locator('#sponsor-claim-button').click();
    await page.getByText(/approved sponsor profile\(s\) linked/).waitFor();
    await page.locator('#sponsor-campaign-form').waitFor({ state: 'visible' });
    await page.locator('#sponsor-campaign-title').fill('Sponsor Draft E2E');
    await page.locator('#sponsor-campaign-description').fill('A draft campaign created only in the isolated browser test fixture.');
    await page.locator('#sponsor-campaign-budget').fill('2500');
    await page.locator('#sponsor-campaign-reward-rate').fill('1');
    await page.locator('#sponsor-campaign-save').click();
    await page.getByText('Draft created. It is not active, funded, or visible to members.').waitFor();
    const state = await page.evaluate(() => window.__adperksTestClient.__state);
    const draft = state.tables.campaigns.find(item => item.title === 'Sponsor Draft E2E');
    assert.ok(draft);
    assert.equal(draft.status, 'draft');
    assert.equal(draft.sponsor_budget, 2500);
    report.push('PASS sponsor approved-profile claim and draft-only campaign creation');
    await page.close();
  }
  {
    const page = await newPage();
    await signIn(page, 'admin@adperks.test');
    await page.locator('#admin-dashboard').waitFor({ state: 'visible' });
    await page.getByText('Sample Sponsor Co.').waitFor();
    await page.getByRole('button', { name: 'Approve' }).click();
    await page.getByText(/1 application\(s\) loaded/).waitFor();
    await page.getByText('approved', { exact: true }).waitFor();
    assert.equal(await page.locator('#funding-save').isDisabled(), true);
    assert.equal(await page.locator('#funding-amount').isDisabled(), true);
    assert.equal(await page.locator('#admin-nav-link').isVisible(), true);
    const state = await page.evaluate(() => window.__adperksTestClient.__state);
    assert.equal(state.tables.sponsor_applications[0].status, 'approved');
    assert.equal(state.tables.sponsor_funding.length, 0);
    report.push('PASS admin role gate, sponsor approval, and disabled funding controls');
    await page.close();
  }
  assert.equal(pageErrors.length, 0, pageErrors.join('\n'));
  console.log(report.join('\n'));
  console.log('Browser E2E: ' + report.length + ' journeys passed; ' + pageErrors.length + ' page errors.');
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}

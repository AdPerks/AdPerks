import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = 'https://nxtyyicerkxejrotnrnc.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_sfCJ2cOLaq2X9z49MoRRQA_wr5lsUNf';
const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { flowType: 'implicit', detectSessionInUrl: true, persistSession: true, autoRefreshToken: true }
});

const appViews = [...document.querySelectorAll('.app-view')];
const appNavLinks = [...document.querySelectorAll('[data-app-view]')];
const pageTitle = document.querySelector('#app-page-title');
const legacyViewMap = {
  home: 'overview', how: 'overview',
  sponsors: 'sponsors', 'sponsor-application': 'sponsors',
  allocation: 'transparency', safety: 'transparency',
  account: 'account', 'admin-dashboard': 'account', updates: 'account'
};

function showAppView(viewName, updateAddress = true) {
  const view = document.querySelector('#view-' + viewName);
  if (!view) return;
  appViews.forEach((panel) => {
    const active = panel === view;
    panel.hidden = !active;
    panel.classList.toggle('is-active', active);
    if (active) panel.scrollTop = 0;
  });
  appNavLinks.forEach((link) => {
    const active = link.dataset.appView === viewName;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  if (pageTitle) pageTitle.textContent = view.dataset.viewTitle || 'AdPerks';
  if (updateAddress && window.location.hash !== '#view-' + viewName) {
    window.history.pushState({ appView: viewName }, '', '#view-' + viewName);
  }
}

function resolveAppView(hash) {
  const key = String(hash || '').replace(/^#/, '');
  if (key.startsWith('view-')) return key.slice(5);
  return legacyViewMap[key] || 'overview';
}

document.addEventListener('click', (event) => {
  const link = event.target.closest('a[href^="#"]');
  if (!link) return;
  const explicitView = link.dataset.appView;
  const hash = link.getAttribute('href');
  const viewName = explicitView || resolveAppView(hash);
  if (!document.querySelector('#view-' + viewName)) return;
  event.preventDefault();
  showAppView(viewName);
  const anchorId = hash.replace(/^#/, '');
  if (!explicitView && !anchorId.startsWith('view-')) {
    const target = document.getElementById(anchorId);
    if (target && target.closest('.app-view')?.id === 'view-' + viewName) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }
});

window.addEventListener('popstate', () => showAppView(resolveAppView(window.location.hash), false));
showAppView(resolveAppView(window.location.hash), false);

const authForm = document.querySelector('#auth-form');
const authStatus = document.querySelector('#auth-status');
const authModeButton = document.querySelector('#auth-mode');
const authSubmit = document.querySelector('#auth-submit');
const resendButton = document.querySelector('#resend-confirmation');
const forgotPasswordButton = document.querySelector('#forgot-password');
const recoveryForm = document.querySelector('#auth-recovery-form');
const recoveryPasswordInput = document.querySelector('#recovery-password');
const recoverySubmit = document.querySelector('#recovery-submit');
const accountView = document.querySelector('#account-view');
const accountEmail = document.querySelector('#account-email');
const memberName = document.querySelector('#member-name');
const signOutButton = document.querySelector('#sign-out');
const displayNameInput = document.querySelector('#display-name');
const displayNameLabel = document.querySelector('label[for="display-name"]');
const emailInput = document.querySelector('#auth-email');
const passwordInput = document.querySelector('#auth-password');
let isSignIn = false;

function showMessage(message, isError = false) {
  if (!authStatus) return;
  authStatus.textContent = message;
  authStatus.classList.toggle('is-error', isError);
}


const rewardBalance = document.querySelector('#available-rewards');
const verifiedViews = document.querySelector('#verified-views');
const campaignCount = document.querySelector('#campaign-count');
const campaignCountLabel = document.querySelector('#campaign-count-label');
const campaignList = document.querySelector('#campaign-list');
const activityList = document.querySelector('#activity-list');
const dashboardError = document.querySelector('#dashboard-error');
const memberProfileForm = document.querySelector('#member-profile-form');
const memberDisplayNameInput = document.querySelector('#member-display-name');
const memberProfileSave = document.querySelector('#member-profile-save');
const memberProfileStatus = document.querySelector('#member-profile-status');
const sponsorClaimButton = document.querySelector('#sponsor-claim-button');
const sponsorClaimStatus = document.querySelector('#sponsor-claim-status');
const sponsorClaimList = document.querySelector('#sponsor-claim-list');
const sponsorWorkspace = document.querySelector('#sponsor-workspace');
const sponsorCampaignForm = document.querySelector('#sponsor-campaign-form');
const sponsorCampaignList = document.querySelector('#sponsor-campaign-list');
const sponsorCampaignStatus = document.querySelector('#sponsor-campaign-status');
const sponsorCampaignProfile = document.querySelector('#sponsor-campaign-profile');
const sponsorCampaignId = document.querySelector('#sponsor-campaign-id');
const sponsorCampaignSave = document.querySelector('#sponsor-campaign-save');
const sponsorCampaignCancel = document.querySelector('#sponsor-campaign-cancel');
let ownedSponsorProfiles = [];
let signedInMember = null;
let dashboardRequestVersion = 0;
let adminRequestVersion = 0;

function addEmptyMessage(container, message) {
  if (!container) return;
  const p = document.createElement('p');
  p.className = 'empty-state';
  p.textContent = message;
  container.replaceChildren(p);
}

function formatPeso(amount) {
  return new Intl.NumberFormat('en-PH', {
    style: 'currency', currency: 'PHP'
  }).format(Number(amount) || 0);
}

async function loadAllMemberRewardRows(userId) {
  const rows = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase.from('reward_ledger')
      .select('id,campaign_id,view_id,amount,currency,status,entry_type,created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (error) return { data: null, error };
    rows.push(...(data || []));
    if (!data || data.length < pageSize) break;
  }
  return { data: rows, error: null };
}

async function claimApprovedSponsorApplications() {
  const user = signedInMember;
  const requestVersion = dashboardRequestVersion;
  if (!user || !sponsorClaimButton || !sponsorClaimStatus || !sponsorClaimList) return;
  sponsorClaimButton.disabled = true;
  sponsorClaimStatus.textContent = 'Checking your verified email and approved sponsor applications…';
  sponsorClaimStatus.classList.remove('is-error');
  sponsorClaimList.replaceChildren();
  try {
    const { data, error } = await supabase.rpc('claim_my_approved_sponsor_applications');
    if (error) throw error;
    // A claim response belongs only to the account that initiated it.
    // Ignore it if the user signed out or another account became active.
    if (requestVersion !== dashboardRequestVersion || signedInMember?.id !== user.id) return;
    const profiles = data || [];
    if (!profiles.length) {
      sponsorClaimStatus.textContent = 'No claimable approved application was found for your verified account email.';
      return;
    }
    const fragment = document.createDocumentFragment();
    profiles.forEach((profile) => {
      const item = document.createElement('p');
      item.className = 'application-meta';
      item.textContent = String(profile.business_name || 'Sponsor') + ' · Sponsor profile linked';
      fragment.append(item);
    });
    sponsorClaimList.replaceChildren(fragment);
    sponsorClaimStatus.textContent = profiles.length + ' approved sponsor profile(s) linked to this account. This does not approve or fund a campaign.';
    await loadSponsorWorkspace(user, requestVersion);
  } catch (error) {
    if (requestVersion !== dashboardRequestVersion || signedInMember?.id !== user.id) return;
    console.error('Sponsor claim failed:', error);
    sponsorClaimStatus.textContent = error.message || 'Could not claim the approved sponsor application.';
    sponsorClaimStatus.classList.add('is-error');
  } finally {
    if (requestVersion === dashboardRequestVersion && signedInMember?.id === user.id) {
      sponsorClaimButton.disabled = false;
    }
  }
}
sponsorClaimButton?.addEventListener('click', () => void claimApprovedSponsorApplications());

function setSponsorCampaignStatus(message, isError = false) {
  if (!sponsorCampaignStatus) return;
  sponsorCampaignStatus.textContent = message;
  sponsorCampaignStatus.classList.toggle('is-error', isError);
}

function resetSponsorCampaignForm() {
  sponsorCampaignForm?.reset();
  if (sponsorCampaignId) sponsorCampaignId.value = '';
  if (sponsorCampaignSave) sponsorCampaignSave.textContent = 'Save draft';
  if (sponsorCampaignCancel) sponsorCampaignCancel.hidden = true;
  const budget = document.querySelector('#sponsor-campaign-budget');
  const memberPool = document.querySelector('#sponsor-campaign-member-pool');
  const platformPool = document.querySelector('#sponsor-campaign-platform-pool');
  if (budget) budget.value = '0.00';
  if (memberPool) memberPool.value = '0.00';
  if (platformPool) platformPool.value = '0.00';
}

function syncSponsorCampaignAllocation() {
  const budget = Number(document.querySelector('#sponsor-campaign-budget')?.value || 0);
  const memberPool = document.querySelector('#sponsor-campaign-member-pool');
  const platformPool = document.querySelector('#sponsor-campaign-platform-pool');
  if (!memberPool || !platformPool) return;
  if (!Number.isFinite(budget) || budget < 0) {
    memberPool.value = '0.00';
    platformPool.value = '0.00';
    return;
  }
  const member = Math.round((budget * 40) + Number.EPSILON) / 100;
  memberPool.value = member.toFixed(2);
  platformPool.value = (Math.round((budget - member) * 100) / 100).toFixed(2);
}

document.querySelector('#sponsor-campaign-budget')?.addEventListener('input', syncSponsorCampaignAllocation);

function editSponsorCampaign(campaign) {
  if (!campaign || campaign.status !== 'draft' || !ownedSponsorProfiles.some(profile => profile.id === campaign.sponsor_id)) return;
  sponsorCampaignId.value = campaign.id;
  sponsorCampaignProfile.value = campaign.sponsor_id;
  document.querySelector('#sponsor-campaign-title').value = campaign.title || '';
  document.querySelector('#sponsor-campaign-description').value = campaign.description || '';
  document.querySelector('#sponsor-campaign-budget').value = campaign.sponsor_budget ?? 0;
  document.querySelector('#sponsor-campaign-reward-rate').value = campaign.reward_per_view ?? 0;
  document.querySelector('#sponsor-campaign-starts').value = campaign.starts_at ? new Date(campaign.starts_at).toISOString().slice(0, 16) : '';
  document.querySelector('#sponsor-campaign-ends').value = campaign.ends_at ? new Date(campaign.ends_at).toISOString().slice(0, 16) : '';
  syncSponsorCampaignAllocation();
  sponsorCampaignSave.textContent = 'Update draft';
  sponsorCampaignCancel.hidden = false;
  setSponsorCampaignStatus('Editing draft: ' + campaign.title);
  sponsorCampaignForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function loadSponsorWorkspace(user, requestVersion = dashboardRequestVersion) {
  if (!user || !sponsorWorkspace || requestVersion !== dashboardRequestVersion) return;
  sponsorWorkspace.hidden = false;
  if (sponsorCampaignList) addEmptyMessage(sponsorCampaignList, 'Loading your sponsor profiles…');
  const { data: profiles, error: profileError } = await supabase
    .from('sponsors')
    .select('id,business_name,created_at')
    .eq('owner_id', user.id)
    .order('created_at', { ascending: true });
  if (requestVersion !== dashboardRequestVersion || signedInMember?.id !== user.id) return;
  if (profileError) {
    console.error('Sponsor profile load failed:', profileError);
    addEmptyMessage(sponsorCampaignList, 'Could not load sponsor profiles: ' + profileError.message);
    return;
  }
  ownedSponsorProfiles = profiles || [];
  if (sponsorCampaignProfile) {
    sponsorCampaignProfile.replaceChildren();
    ownedSponsorProfiles.forEach(profile => {
      const option = document.createElement('option');
      option.value = profile.id;
      option.textContent = profile.business_name;
      sponsorCampaignProfile.append(option);
    });
  }
  if (!ownedSponsorProfiles.length) {
    addEmptyMessage(sponsorCampaignList, 'No sponsor profile is linked yet. Submit a sponsor application and wait for approval, then claim it above with your verified email.');
    setSponsorCampaignCampaignAvailability(false);
    return;
  }
  setSponsorCampaignCampaignAvailability(true);
  const { data: campaigns, error: campaignError } = await supabase
    .from('campaigns')
    .select('id,sponsor_id,title,description,status,sponsor_budget,reward_per_view,member_pool,platform_pool,starts_at,ends_at,created_at')
    .in('sponsor_id', ownedSponsorProfiles.map(profile => profile.id))
    .order('created_at', { ascending: false })
    .limit(100);
  if (requestVersion !== dashboardRequestVersion || signedInMember?.id !== user.id) return;
  if (campaignError) {
    console.error('Sponsor campaign load failed:', campaignError);
    addEmptyMessage(sponsorCampaignList, 'Could not load your campaigns: ' + campaignError.message);
    return;
  }
  if (!campaigns?.length) {
    addEmptyMessage(sponsorCampaignList, 'No campaigns yet. Create your first draft above.');
    return;
  }
  const fragment = document.createDocumentFragment();
  campaigns.forEach(campaign => {
    const card = document.createElement('article');
    card.className = 'sponsor-application-card';
    const heading = document.createElement('div');
    heading.className = 'sponsor-application-heading';
    const title = document.createElement('h4');
    title.textContent = campaign.title;
    const status = document.createElement('span');
    status.className = 'application-status';
    status.textContent = campaign.status;
    heading.append(title, status);
    const profile = ownedSponsorProfiles.find(item => item.id === campaign.sponsor_id);
    const meta = document.createElement('p');
    meta.className = 'application-meta';
    meta.textContent = (profile?.business_name || 'Sponsor') +
      ' · Proposed budget: ' + formatPeso(campaign.sponsor_budget) +
      ' · Member allocation (40%): ' + formatPeso(campaign.member_pool) +
      ' · AdPerks allocation (60%): ' + formatPeso(campaign.platform_pool);
    const note = document.createElement('p');
    note.className = 'application-meta';
    note.textContent = campaign.status === 'draft'
      ? 'Draft only. No funding has been confirmed and this campaign is not visible to members.'
      : 'Campaign status: ' + campaign.status + '. Only draft campaigns can be edited here.';
    card.append(heading, meta, note);
    if (campaign.status === 'draft') {
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'admin-action';
      edit.textContent = 'Edit draft';
      edit.addEventListener('click', () => editSponsorCampaign(campaign));
      card.append(edit);
    }
    fragment.append(card);
  });
  sponsorCampaignList.replaceChildren(fragment);
}

function setSponsorCampaignCampaignAvailability(enabled) {
  if (sponsorCampaignForm) sponsorCampaignForm.hidden = !enabled;
}

sponsorCampaignForm?.addEventListener('submit', async event => {
  event.preventDefault();
  if (!signedInMember || !ownedSponsorProfiles.length) {
    setSponsorCampaignStatus('A verified sponsor profile is required before creating a campaign.', true);
    return;
  }
  const requestUser = signedInMember;
  const requestVersion = dashboardRequestVersion;
  const sponsorId = sponsorCampaignProfile?.value || '';
  if (!ownedSponsorProfiles.some(profile => profile.id === sponsorId)) {
    setSponsorCampaignStatus('Choose a sponsor profile linked to your account.', true);
    return;
  }
  const budget = Number(document.querySelector('#sponsor-campaign-budget')?.value || 0);
  const rewardRate = Number(document.querySelector('#sponsor-campaign-reward-rate')?.value || 0);
  const expectedMember = Math.round((budget * 40) + Number.EPSILON) / 100;
  const expectedPlatform = Math.round((budget - expectedMember) * 100) / 100;
  const title = document.querySelector('#sponsor-campaign-title')?.value.trim() || '';
  const description = document.querySelector('#sponsor-campaign-description')?.value.trim() || '';
  if (!title || description.length < 20 || !Number.isFinite(budget) ||
      budget < 0 || budget > 100000000 ||
      !Number.isFinite(rewardRate) || rewardRate < 0 ||
      rewardRate > expectedMember) {
    setSponsorCampaignStatus('Enter a title, a description of at least 20 characters, a proposed budget from PHP 0 to PHP 100,000,000, and a reward rate within the 40% member allocation.', true);
    return;
  }
  const startsText = document.querySelector('#sponsor-campaign-starts')?.value || '';
  const endsText = document.querySelector('#sponsor-campaign-ends')?.value || '';
  const startsAt = startsText ? new Date(startsText).toISOString() : null;
  const endsAt = endsText ? new Date(endsText).toISOString() : null;
  if (startsAt && endsAt && new Date(endsAt) <= new Date(startsAt)) {
    setSponsorCampaignStatus('End date must be later than start date.', true);
    return;
  }
  const campaignId = sponsorCampaignId?.value || '';
  const payload = {
    sponsor_id: sponsorId,
    title,
    description,
    sponsor_budget: budget,
    reward_pool: expectedMember,
    reward_per_view: rewardRate,
    member_pool: expectedMember,
    platform_pool: expectedPlatform,
    status: 'draft',
    starts_at: startsAt,
    ends_at: endsAt,
    currency: 'PHP'
  };
  sponsorCampaignSave.disabled = true;
  sponsorCampaignSave.textContent = campaignId ? 'Updating…' : 'Saving…';
  setSponsorCampaignStatus('Saving draft. This does not request or confirm payment.');
  try {
    let query = campaignId
      ? supabase.from('campaigns').update(payload).eq('id', campaignId).eq('status', 'draft')
      : supabase.from('campaigns').insert(payload);
    if (campaignId) query = query.select('id');
    const { data, error } = await query;
    if (error) throw error;
    if (requestVersion !== dashboardRequestVersion || signedInMember?.id !== requestUser.id) return;
    if (campaignId && !data?.length) throw new Error('This campaign is no longer a draft or is not accessible to this sponsor.');
    resetSponsorCampaignForm();
    setSponsorCampaignStatus(campaignId ? 'Draft updated. It still requires funding verification and admin activation.' : 'Draft created. It is not active, funded, or visible to members.');
    await loadSponsorWorkspace(requestUser, requestVersion);
  } catch (error) {
    if (requestVersion !== dashboardRequestVersion || signedInMember?.id !== requestUser.id) return;
    console.error('Sponsor campaign save failed:', error);
    setSponsorCampaignStatus(error.message || 'Could not save campaign draft.', true);
  } finally {
    if (requestVersion === dashboardRequestVersion && signedInMember?.id === requestUser.id) {
      sponsorCampaignSave.disabled = false;
      sponsorCampaignSave.textContent = sponsorCampaignId?.value ? 'Update draft' : 'Save draft';
    }
  }
});
sponsorCampaignCancel?.addEventListener('click', resetSponsorCampaignForm);

async function loadMemberDashboard(user) {
  if (!user) return;
  signedInMember = user;
  const requestVersion = ++dashboardRequestVersion;
  if (sponsorClaimStatus) sponsorClaimStatus.textContent = 'Use the button to check for approved applications submitted with your verified account email.';
  void loadSponsorWorkspace(user, requestVersion);
  if (memberDisplayNameInput) memberDisplayNameInput.value = user.user_metadata?.display_name || user.email?.split('@')[0] || '';
  addEmptyMessage(campaignList, 'Loading active campaigns…');
  addEmptyMessage(activityList, 'Loading your activity…');
  if (dashboardError) { dashboardError.hidden = true; dashboardError.textContent = ''; }

  const [profileResult, campaignsResult, viewsResult, rewardsResult] = await Promise.all([
    supabase.from('member_profiles').select('display_name').eq('user_id', user.id).maybeSingle(),
    supabase.from('campaigns').select('id,title,description,starts_at,ends_at').eq('status', 'active').order('created_at', { ascending: false }),
    supabase.from('campaign_views').select('id', { count: 'exact', head: true }).eq('user_id', user.id).eq('status', 'verified'),
    loadAllMemberRewardRows(user.id)
  ]);

  if (requestVersion !== dashboardRequestVersion || signedInMember?.id !== user.id) return;

  // Load each dashboard area independently. A missing profile, views, or
  // reward permission must not prevent active campaigns from appearing.
  const dashboardIssues = [];
  for (const [tableName, result] of [
    ['member_profiles', profileResult],
    ['campaigns', campaignsResult],
    ['campaign_views', viewsResult],
    ['reward_ledger', rewardsResult]
  ]) {
    if (result.error) {
      console.error('AdPerks dashboard data error in ' + tableName + ':', result.error);
      dashboardIssues.push(tableName + ': ' + (result.error.message || 'data unavailable'));
    }
  }
  if (campaignsResult.error) {
    const visibleError = 'Could not load campaigns: ' + (campaignsResult.error.message || 'Unknown database error');
    addEmptyMessage(campaignList, visibleError);
  }

  if (profileResult.data?.display_name) {
    if (memberName) memberName.textContent = profileResult.data.display_name;
    if (memberDisplayNameInput) memberDisplayNameInput.value = profileResult.data.display_name;
  }

  const campaigns = campaignsResult.data || [];
  const views = viewsResult.count || 0;
  const rewards = rewardsResult.data || [];
  const ledgerTotal = (status, type) => rewards
    .filter(entry => entry.status === status && entry.entry_type === type)
    .reduce((sum, entry) => sum + Number(entry.amount || 0), 0);
  const available = ledgerTotal('available', 'credit') - ledgerTotal('available', 'debit');
  const pending = ledgerTotal('pending', 'credit');
  const paid = ledgerTotal('paid', 'credit') - ledgerTotal('paid', 'debit');
  const reversed = rewards
    .filter(entry => entry.status === 'reversed' || entry.entry_type === 'reversal')
    .reduce((sum, entry) => sum + Number(entry.amount || 0), 0);

  const rewardDisplay = rewardsResult.error ? '—' : formatPeso(Math.max(0, available));
  if (rewardBalance) rewardBalance.textContent = rewardDisplay;
  const pendingRewards = document.querySelector('#pending-rewards');
  const paidRewards = document.querySelector('#paid-rewards');
  const reversedRewards = document.querySelector('#reversed-rewards');
  if (pendingRewards) pendingRewards.textContent = rewardsResult.error ? '—' : formatPeso(pending);
  if (paidRewards) paidRewards.textContent = rewardsResult.error ? '—' : formatPeso(Math.max(0, paid));
  if (reversedRewards) reversedRewards.textContent = rewardsResult.error ? '—' : formatPeso(reversed);
  if (verifiedViews) verifiedViews.textContent = viewsResult.error ? '—' : String(views);
  if (campaignCount) campaignCount.textContent = String(campaigns.length);
  if (campaignCountLabel) campaignCountLabel.textContent = campaigns.length + (campaigns.length === 1 ? ' available' : ' available');

  const participationResult = await supabase.from('campaign_participants')
    .select('campaign_id,joined_at').eq('user_id', user.id)
    .order('joined_at', { ascending: false });
  if (requestVersion !== dashboardRequestVersion || signedInMember?.id !== user.id) return;
  const joinedCampaignIds = new Set((participationResult.data || []).map(row => row.campaign_id));
  const myCampaignList = document.querySelector('#my-campaign-list');
  if (participationResult.error) {
    addEmptyMessage(myCampaignList, 'Could not load your joined campaigns: ' + participationResult.error.message);
  } else {
    const joinedCampaigns = campaigns.filter(campaign => joinedCampaignIds.has(campaign.id));
    if (!joinedCampaigns.length) {
      addEmptyMessage(myCampaignList, 'You have not joined any active campaigns yet.');
    } else {
      const myFragment = document.createDocumentFragment();
      joinedCampaigns.forEach(campaign => {
        const card = document.createElement('article');
        card.className = 'dashboard-entry';
        const heading = document.createElement('strong');
        heading.textContent = campaign.title;
        const detail = document.createElement('p');
        detail.className = 'empty-state';
        detail.textContent = campaign.description || 'You are participating in this campaign.';
        const joined = document.createElement('p');
        joined.className = 'application-meta';
        const record = participationResult.data.find(row => row.campaign_id === campaign.id);
        joined.textContent = 'Joined: ' + (record?.joined_at ? new Date(record.joined_at).toLocaleString('en-PH') : 'Recorded');
        card.append(heading, detail, joined);
        myFragment.append(card);
      });
      myCampaignList.replaceChildren(myFragment);
    }
  }

  if (campaignList) {
    if (!campaigns.length) {
      addEmptyMessage(campaignList, 'There are no active campaigns yet. Check back when AdPerks opens sponsor participation.');
    } else {
      const fragment = document.createDocumentFragment();
      campaigns.forEach(campaign => {
        const item = document.createElement('article');
        item.className = 'dashboard-entry';
        const title = document.createElement('strong');
        title.textContent = campaign.title;
        const description = document.createElement('p');
        description.className = 'empty-state';
        description.textContent = campaign.description || 'See campaign terms before participating.';
        const actions = document.createElement('div');
        actions.className = 'application-actions';
        const joinButton = document.createElement('button');
        joinButton.type = 'button';
        joinButton.className = 'admin-action';
        joinButton.dataset.campaignJoin = campaign.id;
        const alreadyJoined = joinedCampaignIds.has(campaign.id);
        joinButton.textContent = alreadyJoined ? 'Joined' : 'Join campaign';
        joinButton.disabled = alreadyJoined || Boolean(participationResult.error);
        const joinStatus = document.createElement('p');
        joinStatus.className = 'empty-state';
        joinStatus.textContent = alreadyJoined
          ? 'You have joined this campaign.'
          : participationResult.error
            ? 'Campaign joining is not ready yet. Please try again later.'
            : 'Joining records participation only; it does not activate ad viewing or rewards.';
        actions.append(joinButton);
        item.append(title, description, actions, joinStatus);
        fragment.append(item);
      });
      campaignList.replaceChildren(fragment);
    }
  }

  if (activityList) {
    if (rewardsResult.error) {
      addEmptyMessage(activityList, 'Reward activity is temporarily unavailable. Please refresh later.');
    } else if (!rewards.length) {
      addEmptyMessage(activityList, 'No reward records yet. Your activity will appear here when eligible campaigns are available.');
    } else {
      const fragment = document.createDocumentFragment();
      rewards.slice(0, 5).forEach(entry => {
        const item = document.createElement('article');
        item.className = 'dashboard-entry';
        const title = document.createElement('strong');
        title.textContent = (entry.entry_type || 'record').replace(/_/g, ' ') + ' · ' + formatPeso(entry.amount);
        const detail = document.createElement('p');
        detail.className = 'empty-state';
        detail.textContent = (entry.status || 'pending') + ' · ' + new Date(entry.created_at).toLocaleDateString('en-PH');
        item.append(title, detail);
        fragment.append(item);
      });
      activityList.replaceChildren(fragment);
    }
  }

  if (participationResult.error) {
    dashboardIssues.push('campaign participation: ' + participationResult.error.message);
  }
  if (dashboardError) {
    if (dashboardIssues.length) {
      dashboardError.textContent = 'Some dashboard information is unavailable. Values shown as “—” could not be loaded. ' + dashboardIssues.join(' · ');
      dashboardError.hidden = false;
    } else {
      dashboardError.textContent = '';
      dashboardError.hidden = true;
    }
  }
}

campaignList?.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-campaign-join]');
  if (!button || !signedInMember) return;
  const campaignId = button.dataset.campaignJoin;
  const requestUser = signedInMember;
  const requestVersion = dashboardRequestVersion;
  button.disabled = true;
  button.textContent = 'Joining…';
  const status = button.parentElement?.nextElementSibling;
  try {
    const { error } = await supabase.from('campaign_participants').insert({
      campaign_id: campaignId,
      user_id: signedInMember.id
    });
    if (requestVersion !== dashboardRequestVersion || signedInMember?.id !== requestUser.id) return;
    if (error && error.code !== '23505') throw error;
    button.textContent = 'Joined';
    if (status) status.textContent = 'You have joined this campaign. This records participation only; no ad views or rewards are activated.';
  } catch (error) {
    console.error('Campaign join failed:', error);
    if (requestVersion !== dashboardRequestVersion || signedInMember?.id !== requestUser.id) return;
    button.disabled = false;
    button.textContent = 'Join campaign';
    if (status) status.textContent = error.message || 'Could not join this campaign. Please try again.';
  }
});

memberProfileForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!signedInMember) return;
  const requestUser = signedInMember;
  const requestVersion = dashboardRequestVersion;
  const displayName = memberDisplayNameInput?.value.trim() || '';
  if (!displayName) {
    if (memberProfileStatus) memberProfileStatus.textContent = 'Enter a display name first.';
    return;
  }
  if (memberProfileSave) {
    memberProfileSave.disabled = true;
    memberProfileSave.textContent = 'Saving…';
  }
  if (memberProfileStatus) memberProfileStatus.textContent = 'Saving your profile…';
  try {
    const { error } = await supabase.from('member_profiles')
      .update({ display_name: displayName })
      .eq('user_id', signedInMember.id);
    if (error) throw error;
    if (requestVersion !== dashboardRequestVersion || signedInMember?.id !== requestUser.id) return;
    if (memberName) memberName.textContent = displayName;
    if (memberProfileStatus) memberProfileStatus.textContent = 'Profile saved successfully.';
  } catch (error) {
    console.error('Member profile update failed:', error);
    if (requestVersion !== dashboardRequestVersion || signedInMember?.id !== requestUser.id) return;
    if (memberProfileStatus) memberProfileStatus.textContent = error.message || 'Could not save your profile. Please try again.';
  } finally {
    if (requestVersion === dashboardRequestVersion && signedInMember?.id === requestUser.id && memberProfileSave) {
      memberProfileSave.disabled = false;
      memberProfileSave.textContent = 'Save profile';
    }
  }
});

const adminNavLink = document.querySelector('#admin-nav-link');
const adminDashboard = document.querySelector('#admin-dashboard');
const adminStatus = document.querySelector('#admin-status');
const sponsorApplicationsList = document.querySelector('#sponsor-applications-list');
const refreshSponsorsButton = document.querySelector('#refresh-sponsors');
const campaignViewsList = document.querySelector('#campaign-views-list');
const campaignViewsStatus = document.querySelector('#campaign-views-status');
const refreshCampaignViewsButton = document.querySelector('#refresh-campaign-views');

function setCampaignViewsStatus(message, isError = false) {
  if (!campaignViewsStatus) return;
  campaignViewsStatus.textContent = String(message);
  campaignViewsStatus.classList.toggle('is-error', isError);
}

async function loadCampaignViews(knownUser = null) {
  const requestVersion = adminRequestVersion;
  let currentUser = knownUser;
  if (!currentUser) {
    const { data, error } = await supabase.auth.getUser();
    if (error) {
      setCampaignViewsStatus('Could not verify administrator session: ' + error.message, true);
      return;
    }
    currentUser = data?.user;
  }
  if (requestVersion !== adminRequestVersion) return;
  if (!isAdPerksAdmin(currentUser)) {
    if (campaignViewsList) addEmptyMessage(campaignViewsList, 'Administrator access required.');
    setCampaignViewsStatus('Access denied.', true);
    return;
  }

  setCampaignViewsStatus('Loading pending ad-view records…');
  if (campaignViewsList) addEmptyMessage(campaignViewsList, 'Loading pending records…');

  const [viewsResult, campaignsResult] = await Promise.all([
    supabase.from('campaign_views')
      .select('id,campaign_id,user_id,provider_event_id,provider_name,verification_source,verification_reference,status,created_at')
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(100),
    supabase.from('campaigns').select('id,title')
  ]);
  if (requestVersion !== adminRequestVersion) return;

  if (viewsResult.error || campaignsResult.error) {
    const error = viewsResult.error || campaignsResult.error;
    console.error('Campaign view review load failed:', error);
    if (campaignViewsList) addEmptyMessage(campaignViewsList, 'Could not load pending ad-view records: ' + error.message);
    setCampaignViewsStatus('Check the campaign view verification migration and administrator read policy.', true);
    return;
  }

  const rows = viewsResult.data || [];
  const campaignNames = new Map((campaignsResult.data || []).map(row => [row.id, row.title]));
  if (!rows.length) {
    if (campaignViewsList) addEmptyMessage(campaignViewsList, 'No pending ad-view records. This panel does not create or generate views.');
    setCampaignViewsStatus('0 pending record(s). Only provider-backed records from a trusted server integration can be reviewed; verification and reward crediting remain disabled in preview mode.');
    return;
  }

  const fragment = document.createDocumentFragment();
  rows.forEach(record => {
    const card = document.createElement('article');
    card.className = 'sponsor-application-card';

    const heading = document.createElement('div');
    heading.className = 'sponsor-application-heading';
    const title = document.createElement('h4');
    title.textContent = campaignNames.get(record.campaign_id) || 'Campaign view';
    const status = document.createElement('span');
    status.className = 'application-status';
    status.textContent = 'pending review';
    heading.append(title, status);

    const evidence = document.createElement('p');
    evidence.className = 'application-meta';
    evidence.textContent = 'Submitted: ' + new Date(record.created_at).toLocaleString('en-PH') +
      ' · Member ID: ' + String(record.user_id || '').slice(0, 8) + '…';

    const provider = document.createElement('p');
    provider.textContent = 'Provider: ' + (record.provider_name || 'Not supplied') +
      ' · Event ID: ' + (record.provider_event_id || 'Not supplied');

    const source = document.createElement('p');
    source.textContent = 'Evidence source: ' + (record.verification_source || 'Not supplied') +
      ' · Reference: ' + (record.verification_reference || 'Not supplied');

    const hasProviderEvidence = Boolean(
      record.provider_event_id && record.provider_event_id.trim().length >= 4 &&
      record.provider_name && record.provider_name.trim().length >= 2 &&
      record.verification_source && record.verification_reference &&
      record.verification_reference.trim().length >= 4
    );

    const note = document.createElement('p');
    note.className = 'application-meta';
    note.textContent = hasProviderEvidence
      ? 'Provider evidence fields are present. Independently check the original provider record before deciding.'
      : 'Cannot verify yet: required provider evidence is incomplete. Rejection remains available if the record is invalid.';

    const actions = document.createElement('div');
    actions.className = 'application-actions';

    const verify = document.createElement('button');
    verify.type = 'button';
    verify.className = 'admin-action';
    verify.textContent = 'Verification disabled in preview';
    verify.disabled = true;
    verify.title = 'Provider-backed verification and reward credits are disabled in this preview build';
    verify.addEventListener('click', () => reviewCampaignView(record.id, 'verified', verify));

    const reject = document.createElement('button');
    reject.type = 'button';
    reject.className = 'admin-action';
    reject.textContent = 'Reject view';
    reject.addEventListener('click', () => reviewCampaignView(record.id, 'rejected', reject));

    actions.append(verify, reject);
    card.append(heading, evidence, provider, source, note, actions);
    fragment.append(card);
  });

  campaignViewsList?.replaceChildren(fragment);
  setCampaignViewsStatus(rows.length + ' pending record(s) loaded. Rejection review remains available. Provider verification and reward credits are disabled in preview mode.');
}

async function reviewCampaignView(viewId, decision, button) {
  const requestVersion = adminRequestVersion;
  if (decision === 'verified' && !REWARD_VERIFICATION_ENABLED) {
    setCampaignViewsStatus('Provider-backed view verification and reward credits are disabled in this preview build.', true);
    return;
  }
  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (requestVersion !== adminRequestVersion) return;
  if (authError || !isAdPerksAdmin(authData?.user)) {
    setCampaignViewsStatus('Access denied. Administrator role required.', true);
    return;
  }

  const promptText = decision === 'verified'
    ? 'Describe how you independently matched this event to the original provider record. Do not enter passwords or account secrets.'
    : 'Explain why this pending ad-view record is being rejected.';
  const reviewNote = window.prompt(promptText);
  if (!reviewNote || reviewNote.trim().length < 10) {
    setCampaignViewsStatus('A review note of at least 10 characters is required.', true);
    return;
  }

  if (decision === 'verified') {
    const accepted = window.confirm('Confirm that you independently checked the provider-side event and its authenticity. This does not initiate a payout. Continue?');
    if (!accepted) return;
  }

  button.disabled = true;
  const originalLabel = button.textContent;
  button.textContent = 'Saving…';
  setCampaignViewsStatus('Submitting the review decision…');
  try {
    const { error } = await supabase.rpc('review_campaign_view', {
      p_view_id: viewId,
      p_decision: decision,
      p_review_note: reviewNote.trim()
    });
    if (error) throw error;
    if (requestVersion !== adminRequestVersion) return;
    setCampaignViewsStatus(
      decision === 'verified'
        ? 'View verified. Any configured reward was recorded as pending, not paid.'
        : 'View rejected. No reward was created.'
    );
    await loadCampaignViews(authData.user);
    await loadMemberDashboard(authData.user);
  } catch (error) {
    if (requestVersion !== adminRequestVersion) return;
    console.error('Campaign view review failed:', error);
    setCampaignViewsStatus('Could not review this record: ' + error.message, true);
    button.disabled = false;
    button.textContent = originalLabel;
  }
}

refreshCampaignViewsButton?.addEventListener('click', () => void loadCampaignViews());


function isAdPerksAdmin(user) {
  return user?.app_metadata?.role === 'admin';
}

function setAdminVisibility(user, clearCachedData = false) {
  const allowed = isAdPerksAdmin(user);
  if (adminNavLink) adminNavLink.hidden = !allowed;
  if (adminDashboard) adminDashboard.hidden = !allowed;
  // Never carry one administrator account's cached records into another
  // account's session, even when both accounts have the admin role.
  if (!allowed || clearCachedData) {
    sponsorApplicationsList?.replaceChildren();
    campaignViewsList?.replaceChildren();
    campaignAdminList?.replaceChildren();
    fundingList?.replaceChildren();
    fundingCampaignSelect?.replaceChildren(new Option(
      allowed ? 'Loading campaigns…' : 'Administrator access required', ''
    ));
    fundingApplicationSelect?.replaceChildren(new Option(
      allowed ? 'Loading applications…' : 'Administrator access required', ''
    ));
    adminCampaignRows = [];
    adminSponsorProfiles = [];
  }
  return allowed;
}

async function loadSponsorApplications() {
  const requestVersion = adminRequestVersion;
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (requestVersion !== adminRequestVersion) return;
  if (userError || !isAdPerksAdmin(userData?.user)) {
    if (adminStatus) adminStatus.textContent = 'Access denied. Sign in with an authorized administrator account.';
    return;
  }
  if (adminStatus) {
    adminStatus.textContent = 'Loading sponsor applications…';
    adminStatus.classList.remove('is-error');
  }
  if (sponsorApplicationsList) addEmptyMessage(sponsorApplicationsList, 'Loading applications…');
  const { data, error } = await supabase.from('sponsor_applications')
    .select('id,business_name,contact_name,email,website,campaign_goal,campaign_description,proposed_budget,status,created_at')
    .order('created_at', { ascending: false }).limit(100);
  if (requestVersion !== adminRequestVersion) return;
  if (error) {
    console.error('Sponsor admin load failed:', error);
    if (adminStatus) {
      adminStatus.textContent = 'Could not load applications. Confirm the admin SQL setup and administrator role.';
      adminStatus.classList.add('is-error');
    }
    return;
  }
  if (!sponsorApplicationsList) return;
  if (!data?.length) {
    addEmptyMessage(sponsorApplicationsList, 'No sponsor applications yet.');
    if (adminStatus) adminStatus.textContent = 'No applications found.';
    return;
  }
  const { data: activityRows, error: activityError } = await supabase
    .from('sponsor_application_activity')
    .select('application_id,event_type,old_status,new_status,occurred_at')
    .in('application_id', data.map((application) => application.id))
    .order('occurred_at', { ascending: false });
  if (requestVersion !== adminRequestVersion) return;
  const activityByApplication = new Map();
  if (activityError) {
    console.error('Sponsor activity history query failed:', activityError);
  } else {
    (activityRows || []).forEach((entry) => {
      if (!activityByApplication.has(entry.application_id)) activityByApplication.set(entry.application_id, []);
      activityByApplication.get(entry.application_id).push(entry);
    });
  }

  const fragment = document.createDocumentFragment();
  data.forEach((application) => {
    const card = document.createElement('article');
    card.className = 'sponsor-application-card';
    const heading = document.createElement('div');
    heading.className = 'sponsor-application-heading';
    const business = document.createElement('h4');
    business.textContent = String(application.business_name || '');
    const status = document.createElement('span');
    status.className = 'application-status';
    status.textContent = String(application.status || '').replace(/_/g, ' ');
    heading.append(business, status);
    const contact = document.createElement('p');
    contact.className = 'application-contact';
    contact.textContent = String(application.contact_name || '') + ' · ' + String(application.email || '');
    const goal = document.createElement('p');
    goal.textContent = 'Goal: ' + String(application.campaign_goal || '');
    const description = document.createElement('p');
    description.textContent = String(application.campaign_description || '');
    const details = document.createElement('p');
    details.className = 'application-meta';
    details.textContent = 'Submitted: ' + new Date(application.created_at).toLocaleString('en-PH') +
      (application.proposed_budget !== null ? ' · Proposed budget: ' + formatPeso(application.proposed_budget) : '') +
      (application.website ? ' · Website: ' + String(application.website) : '');
    const actions = document.createElement('div');
    actions.className = 'application-actions';
    const followUpLink = document.createElement('a');
    followUpLink.className = 'admin-action';
    followUpLink.href = 'mailto:' + encodeURIComponent(String(application.email || '')) +
      '?subject=' + encodeURIComponent('AdPerks partnership inquiry: ' + String(application.business_name || '')) +
      '&body=' + encodeURIComponent(
        'Hello ' + String(application.contact_name || '') + ',\\n\\n' +
        'Thank you for sharing your organization’s campaign proposal with AdPerks. We are following up to clarify the campaign objectives, proposed timeline, deliverables, and any applicable terms.\\n\\n' +
        'No campaign is approved or activated, and no payment is requested or accepted through this email. Any partnership would be subject to review and a written agreement.\\n\\n' +
        'Regards,\\nAdPerks Partnerships'
      );
    followUpLink.textContent = 'Prepare follow-up email';
    followUpLink.setAttribute('aria-label', 'Prepare a follow-up email to ' + String(application.business_name || 'sponsor'));
    actions.append(followUpLink);
    const allowedTransitions = {
      pending: [['under_review', 'Mark under review'], ['approved', 'Approve'], ['rejected', 'Reject']],
      under_review: [['approved', 'Approve'], ['rejected', 'Reject']]
    };
    (allowedTransitions[application.status] || []).forEach(([value, label]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'admin-action';
      button.textContent = label;
      button.addEventListener('click', () => updateSponsorStatus(application, value, button));
      actions.append(button);
    });
    const history = document.createElement('div');
    history.className = 'sponsor-application-history';
    const historyTitle = document.createElement('strong');
    historyTitle.textContent = 'Activity history';
    history.append(historyTitle);
    const events = activityByApplication.get(application.id) || [];
    if (activityError) {
      const unavailable = document.createElement('p');
      const detail = activityError.message || activityError.details || activityError.hint || 'Unknown database error';
      unavailable.textContent = 'Activity history unavailable: ' + detail + '. Check that the sponsor activity history migration is installed and that the admin role has SELECT access.';
      history.append(unavailable);
    } else if (!events.length) {
      const empty = document.createElement('p');
      empty.textContent = 'No activity recorded yet.';
      history.append(empty);
    } else {
      events.forEach((entry) => {
        const event = document.createElement('p');
        const label = entry.event_type === 'submitted'
          ? 'Application submitted'
          : 'Status changed: ' + String(entry.old_status || 'unknown').replace(/_/g, ' ') +
            ' → ' + String(entry.new_status || '').replace(/_/g, ' ');
        event.textContent = label + ' · ' + new Date(entry.occurred_at).toLocaleString('en-PH');
        history.append(event);
      });
    }
    card.append(heading, contact, goal, description, details, history, actions);
    fragment.append(card);
  });
  sponsorApplicationsList.replaceChildren(fragment);
  if (adminStatus) adminStatus.textContent = data.length + ' application(s) loaded. Showing up to 100 newest submissions.';
}

async function updateSponsorStatus(application, nextStatus, button) {
  const requestVersion = adminRequestVersion;
  const { data, error: authError } = await supabase.auth.getUser();
  if (requestVersion !== adminRequestVersion) return;
  if (authError || !isAdPerksAdmin(data?.user)) {
    if (adminStatus) adminStatus.textContent = 'Access denied.';
    return;
  }

  const transitions = {
    pending: ['under_review', 'approved', 'rejected'],
    under_review: ['approved', 'rejected']
  };
  const currentStatus = application?.status;
  if (!application?.id || !transitions[currentStatus]?.includes(nextStatus)) {
    if (adminStatus) {
      adminStatus.textContent = 'This application status can no longer be changed through this action. Refresh the queue.';
      adminStatus.classList.add('is-error');
    }
    return;
  }

  button.disabled = true;
  const originalLabel = button.textContent;
  button.textContent = 'Saving…';
  if (adminStatus) {
    adminStatus.textContent = 'Updating application status…';
    adminStatus.classList.remove('is-error');
  }
  const { data: updatedRows, error } = await supabase.from('sponsor_applications')
    .update({ status: nextStatus })
    .eq('id', application.id)
    .eq('status', currentStatus)
    .select('id');
  if (requestVersion !== adminRequestVersion) return;
  if (error || !updatedRows?.length) {
    console.error('Sponsor status update failed:', error);
    if (adminStatus) {
      adminStatus.textContent = error
        ? 'Could not update status: ' + error.message
        : 'The application changed elsewhere. Refreshing the latest status.';
      adminStatus.classList.add('is-error');
    }
    button.disabled = false;
    button.textContent = originalLabel;
    if (!error) await loadSponsorApplications();
    return;
  }
  await loadSponsorApplications();
}

refreshSponsorsButton?.addEventListener('click', () => void loadSponsorApplications());


const fundingForm = document.querySelector('#sponsor-funding-form');
const fundingCampaignSelect = document.querySelector('#funding-campaign');
const fundingApplicationSelect = document.querySelector('#funding-application');
const fundingList = document.querySelector('#sponsor-funding-list');
const fundingStatus = document.querySelector('#funding-form-status');
const fundingSaveButton = document.querySelector('#funding-save');
// Keep real sponsor-funding writes and campaign activation disabled in this preview build.
const REAL_FUNDING_ENABLED = false;
const CAMPAIGN_ACTIVATION_ENABLED = false;
const REWARD_VERIFICATION_ENABLED = false;
const refreshFundingButton = document.querySelector('#refresh-funding');

function setFundingStatus(message, isError = false) {
  const statusElement = document.getElementById('funding-form-status');
  if (!statusElement) {
    console.error('AdPerks funding status element is missing.');
    return;
  }
  statusElement.textContent = String(message);
  statusElement.classList.toggle('is-error', isError);
  statusElement.setAttribute('data-funding-state', isError ? 'error' : 'ok');
}

if (!REAL_FUNDING_ENABLED && fundingForm) {
  fundingForm.querySelectorAll('input, select, button[type="submit"]').forEach(control => { control.disabled = true; });
  setFundingStatus('Preview mode: real sponsor funding entries and confirmations are disabled. No payment references should be entered.');
}

async function loadFundingOptions(knownUser = null) {
  const requestVersion = adminRequestVersion;
  let currentUser = knownUser;
  if (!currentUser) {
    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (authError) throw new Error('Could not verify administrator session: ' + authError.message);
    currentUser = authData?.user;
  }
  if (requestVersion !== adminRequestVersion) return;
  if (!isAdPerksAdmin(currentUser)) {
    setFundingStatus('Access denied. Sign in with an authorized administrator account.', true);
    if (fundingCampaignSelect) fundingCampaignSelect.replaceChildren(new Option('Administrator access required', ''));
    return;
  }
  setFundingStatus('Loading campaign and sponsor application options…');
  if (fundingCampaignSelect) fundingCampaignSelect.replaceChildren(new Option('Loading campaigns…', ''));
  if (fundingApplicationSelect) fundingApplicationSelect.replaceChildren(new Option('Loading applications…', ''));
  const [campaignResult, applicationResult] = await Promise.all([
    supabase.from('campaigns').select('id,title,status').order('created_at', { ascending: false }).limit(100),
    supabase.from('sponsor_applications').select('id,business_name,status').order('created_at', { ascending: false }).limit(100)
  ]);
  if (requestVersion !== adminRequestVersion) return;
  if (campaignResult.error) throw new Error('Campaign list: ' + campaignResult.error.message);
  if (applicationResult.error) throw new Error('Sponsor applications: ' + applicationResult.error.message);
  const campaigns = campaignResult.data || [];
  const applications = applicationResult.data || [];
  const currentCampaign = fundingCampaignSelect?.value || '';
  const currentApplication = fundingApplicationSelect?.value || '';
  if (fundingCampaignSelect) {
    fundingCampaignSelect.replaceChildren(new Option(campaigns.length ? 'Choose a campaign' : 'No campaigns found', ''));
    campaigns.forEach(row => fundingCampaignSelect.add(new Option((row.title || 'Untitled campaign') + ' · ' + row.status, row.id)));
    if (campaigns.some(row => row.id === currentCampaign)) fundingCampaignSelect.value = currentCampaign;
  }
  if (fundingApplicationSelect) {
    fundingApplicationSelect.replaceChildren(new Option('No application linked', ''));
    applications.forEach(row => fundingApplicationSelect.add(new Option((row.business_name || 'Unnamed sponsor') + ' · ' + row.status, row.id)));
    if (applications.some(row => row.id === currentApplication)) fundingApplicationSelect.value = currentApplication;
  }
  setFundingStatus(campaigns.length
    ? campaigns.length + ' campaign(s) and ' + applications.length + ' sponsor application(s) available. Funding records remain pending until independently verified.'
    : 'No campaigns were returned for this administrator account. Check campaign access and database policies.', !campaigns.length);
}
async function loadSponsorFunding(knownUser = null) {
  const requestVersion = adminRequestVersion;
  let currentUser = knownUser;
  if (!currentUser) {
    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (authError) {
      console.error('Sponsor funding session check failed:', authError);
      if (fundingList) addEmptyMessage(fundingList, 'Could not verify administrator session. Please sign in again.');
      return;
    }
    currentUser = authData?.user;
  }
  if (requestVersion !== adminRequestVersion) return;
  if (!isAdPerksAdmin(currentUser)) {
    if (fundingList) addEmptyMessage(fundingList, 'Administrator access required.');
    return;
  }
  if (requestVersion !== adminRequestVersion) return;
  if (fundingList) addEmptyMessage(fundingList, 'Loading funding records…');
  const [fundingResult, campaignResult] = await Promise.all([
    supabase.from('sponsor_funding').select('id,campaign_id,sponsor_application_id,amount,currency,payment_provider,payment_reference,status,received_at,created_at,confirmed_by,verification_method,verification_note,verified_at').order('created_at', { ascending: false }).limit(100),
    supabase.from('campaigns').select('id,title')
  ]);
  if (requestVersion !== adminRequestVersion) return;
  if (fundingResult.error || campaignResult.error) {
    const error = fundingResult.error || campaignResult.error;
    console.error('Sponsor funding load failed:', error);
    addEmptyMessage(fundingList, 'Could not load funding records: ' + error.message);
    setFundingStatus('Check that the sponsor_funding migration is applied and the signed-in account has the admin role.', true);
    return;
  }
  const campaignNames = new Map((campaignResult.data || []).map(row => [row.id, row.title]));
  const records = fundingResult.data || [];
  if (!records.length) {
    addEmptyMessage(fundingList, 'No sponsor funding records yet. Add a pending record after receiving a real payment reference.');
    return;
  }
  const fragment = document.createDocumentFragment();
  records.forEach(record => {
    const card = document.createElement('article');
    card.className = 'sponsor-application-card';
    const heading = document.createElement('div');
    heading.className = 'sponsor-application-heading';
    const title = document.createElement('h4');
    title.textContent = campaignNames.get(record.campaign_id) || 'Campaign record';
    const status = document.createElement('span');
    status.className = 'application-status';
    status.textContent = record.status;
    heading.append(title, status);
    const amount = document.createElement('p');
    amount.className = 'application-meta';
    amount.textContent = formatPeso(record.amount) + ' · ' + String(record.payment_provider || 'Provider not set') + ' · Ref: ' + String(record.payment_reference || 'Not set');
    const meta = document.createElement('p');
    meta.className = 'application-meta';
    meta.textContent = 'Recorded: ' + new Date(record.created_at).toLocaleString('en-PH') +
      (record.received_at ? ' · Confirmed: ' + new Date(record.received_at).toLocaleString('en-PH') : '');
    card.append(heading, amount, meta);
    if (record.status === 'confirmed') {
      const verification = document.createElement('p');
      verification.className = 'application-meta';
      verification.textContent = record.verification_method
        ? 'Verified via ' + record.verification_method.replace(/_/g, ' ') +
          (record.verified_at ? ' · ' + new Date(record.verified_at).toLocaleString('en-PH') : '') +
          (record.verification_note ? ' · Audit note: ' + record.verification_note : '')
        : 'Legacy confirmation · verification details were not captured by the current audit workflow.';
      card.append(verification);
    }
    if (record.status === 'pending') {
      const previewNotice = document.createElement('p');
      previewNotice.className = 'application-meta';
      previewNotice.textContent = 'Pending record is read-only in preview mode. Funding confirmation and record changes are disabled.';
      card.append(previewNotice);
    }
    fragment.append(card);
  });
  fundingList.replaceChildren(fragment);
  setFundingStatus(records.length + ' funding record(s) loaded. Only confirmed records are included in campaign funding totals.');
}

fundingForm?.addEventListener('submit', async event => {
  event.preventDefault();
  if (!REAL_FUNDING_ENABLED) {
    setFundingStatus('Preview mode: real sponsor funding records cannot be created or confirmed.', true);
    return;
  }
  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError || !isAdPerksAdmin(authData?.user)) {
    setFundingStatus('Access denied. Admin role required.', true);
    return;
  }
  const campaignId = fundingCampaignSelect?.value || '';
  const amount = Number(document.querySelector('#funding-amount')?.value);
  const provider = document.querySelector('#funding-provider')?.value.trim() || '';
  const reference = document.querySelector('#funding-reference')?.value.trim() || '';
  if (!campaignId || !Number.isFinite(amount) || amount <= 0 || provider.length < 2 || reference.length < 4) {
    setFundingStatus('Complete the campaign, positive amount, provider, and exact payment reference.', true);
    return;
  }
  fundingSaveButton.disabled = true;
  fundingSaveButton.textContent = 'Saving…';
  setFundingStatus('Saving pending funding record…');
  try {
    const payload = {
      campaign_id: campaignId,
      sponsor_application_id: fundingApplicationSelect?.value || null,
      amount,
      payment_provider: provider,
      payment_reference: reference,
      status: 'pending'
    };
    const { error } = await supabase.from('sponsor_funding').insert(payload);
    if (error) throw error;
    fundingForm.reset();
    setFundingStatus('Pending funding record saved. It has not been added to campaign totals. Verify settlement before confirming.');
    await Promise.all([loadFundingOptions(), loadSponsorFunding()]);
  } catch (error) {
    console.error('Pending funding save failed:', error);
    setFundingStatus('Could not save funding record: ' + error.message, true);
  } finally {
    fundingSaveButton.disabled = false;
    fundingSaveButton.textContent = 'Save pending record';
  }
});
refreshFundingButton?.addEventListener('click', async () => {
  try {
    await Promise.all([loadFundingOptions(), loadSponsorFunding()]);
  } catch (error) {
    setFundingStatus('Could not refresh funding options: ' + error.message, true);
  }
});

const campaignAdminForm = document.querySelector('#campaign-admin-form');
const campaignAdminList = document.querySelector('#admin-campaign-list');
const campaignSponsorSelect = document.querySelector('#campaign-sponsor');
let adminSponsorProfiles = [];
let adminCampaignRows = [];
const campaignFormStatus = document.querySelector('#campaign-form-status');
const campaignSaveButton = document.querySelector('#campaign-save');
const campaignCancelEdit = document.querySelector('#campaign-cancel-edit');
const refreshCampaignsButton = document.querySelector('#refresh-campaigns');

function setCampaignFormStatus(message, isError = false) {
  if (!campaignFormStatus) return;
  campaignFormStatus.textContent = message;
  campaignFormStatus.classList.toggle('is-error', isError);
}

function syncCampaignAllocation() {
  const budgetInput = document.querySelector('#campaign-budget');
  const memberInput = document.querySelector('#campaign-member-pool');
  const platformInput = document.querySelector('#campaign-platform-pool');
  if (!budgetInput || !memberInput || !platformInput) return;
  const budget = Number(budgetInput.value || 0);
  if (!Number.isFinite(budget) || budget < 0) {
    memberInput.value = '0.00';
    platformInput.value = '0.00';
    return;
  }
  const memberPool = Math.round((budget * 40) + Number.EPSILON) / 100;
  const platformPool = Math.round((budget - memberPool) * 100) / 100;
  memberInput.value = memberPool.toFixed(2);
  platformInput.value = platformPool.toFixed(2);
}

document.querySelector('#campaign-budget')?.addEventListener('input', syncCampaignAllocation);

function resetCampaignForm() {
  campaignAdminForm?.reset();
  const id = document.querySelector('#campaign-id');
  if (id) id.value = '';
  const budget = document.querySelector('#campaign-budget');
  const memberPool = document.querySelector('#campaign-member-pool');
  const platformPool = document.querySelector('#campaign-platform-pool');
  if (budget) budget.value = '0';
  const rewardRate = document.querySelector('#campaign-reward-per-view');
  if (rewardRate) rewardRate.value = '0.00';
  syncCampaignAllocation();
  if (campaignSaveButton) campaignSaveButton.textContent = 'Save campaign';
  if (campaignCancelEdit) campaignCancelEdit.hidden = true;
  setCampaignFormStatus('Campaign management is available to administrators only.');
}

function editCampaign(campaign) {
  document.querySelector('#campaign-id').value = campaign.id;
  document.querySelector('#campaign-title').value = campaign.title || '';
  document.querySelector('#campaign-description').value = campaign.description || '';
  document.querySelector('#campaign-budget').value = campaign.sponsor_budget ?? 0;
  document.querySelector('#campaign-reward-per-view').value = campaign.reward_per_view ?? 0;
  syncCampaignAllocation();
  if (campaignSponsorSelect) campaignSponsorSelect.value = campaign.sponsor_id || '';
  document.querySelector('#campaign-starts').value = campaign.starts_at ? new Date(campaign.starts_at).toISOString().slice(0,16) : '';
  document.querySelector('#campaign-ends').value = campaign.ends_at ? new Date(campaign.ends_at).toISOString().slice(0,16) : '';
  if (campaignSaveButton) campaignSaveButton.textContent = 'Update campaign';
  if (campaignCancelEdit) campaignCancelEdit.hidden = false;
  setCampaignFormStatus('Editing: ' + campaign.title);
  campaignAdminForm?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function loadAdminCampaigns() {
  const requestVersion = adminRequestVersion;
  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (requestVersion !== adminRequestVersion) return;
  if (authError || !isAdPerksAdmin(authData?.user)) {
    if (campaignAdminList) addEmptyMessage(campaignAdminList, 'Administrator access required.');
    if (campaignSponsorSelect) campaignSponsorSelect.replaceChildren(new Option('Administrator access required', ''));
    return;
  }
  if (campaignAdminList) addEmptyMessage(campaignAdminList, 'Loading campaigns…');
  if (campaignSponsorSelect) campaignSponsorSelect.replaceChildren(new Option('Loading sponsor profiles…', ''));
  const [campaignResult, sponsorResult] = await Promise.all([
    supabase.from('campaigns')
      .select('id,sponsor_id,title,description,status,sponsor_budget,reward_per_view,member_pool,platform_pool,currency,starts_at,ends_at,created_at')
      .order('created_at', { ascending: false }).limit(100),
    supabase.from('sponsors').select('id,business_name').order('business_name', { ascending: true }).limit(200)
  ]);
  if (requestVersion !== adminRequestVersion) return;
  if (campaignResult.error) {
    console.error('Admin campaign load failed:', campaignResult.error);
    if (campaignAdminList) addEmptyMessage(campaignAdminList, 'Could not load campaigns: ' + campaignResult.error.message);
    return;
  }
  if (sponsorResult.error) {
    console.error('Admin sponsor lookup failed:', sponsorResult.error);
    if (campaignSponsorSelect) campaignSponsorSelect.replaceChildren(new Option('Sponsor list unavailable', ''));
    setCampaignFormStatus('Could not load sponsor profiles: ' + sponsorResult.error.message, true);
    return;
  }
  adminCampaignRows = campaignResult.data || [];
  adminSponsorProfiles = sponsorResult.data || [];
  const previousSponsor = campaignSponsorSelect?.value || '';
  if (campaignSponsorSelect) {
    campaignSponsorSelect.replaceChildren(new Option(
      adminSponsorProfiles.length ? 'Choose a sponsor profile' : 'No sponsor profiles available', ''
    ));
    adminSponsorProfiles.forEach(sponsor => {
      campaignSponsorSelect.add(new Option(sponsor.business_name || 'Unnamed sponsor', sponsor.id));
    });
    if (adminSponsorProfiles.some(sponsor => sponsor.id === previousSponsor)) campaignSponsorSelect.value = previousSponsor;
  }
  const campaignIds = adminCampaignRows.map(campaign => campaign.id);
  const fundingResult = campaignIds.length
    ? await supabase.from('sponsor_funding').select('campaign_id,amount,status').in('campaign_id', campaignIds)
    : { data: [], error: null };
  if (requestVersion !== adminRequestVersion) return;
  const confirmedFundingByCampaign = new Map();
  if (!fundingResult.error) {
    (fundingResult.data || []).filter(record => record.status === 'confirmed').forEach(record => {
      confirmedFundingByCampaign.set(record.campaign_id,
        (confirmedFundingByCampaign.get(record.campaign_id) || 0) + Number(record.amount || 0));
    });
  }
  if (!adminCampaignRows.length) {
    if (campaignAdminList) addEmptyMessage(campaignAdminList, 'No campaigns yet. Create a draft and link it to the correct sponsor profile.');
    return;
  }
  const sponsorNames = new Map(adminSponsorProfiles.map(sponsor => [sponsor.id, sponsor.business_name]));
  const transitions = {
    draft: ['cancelled'],
    active: ['paused', 'completed'],
    paused: ['completed', 'cancelled'],
    completed: [],
    cancelled: []
  };
  const fragment = document.createDocumentFragment();
  adminCampaignRows.forEach(campaign => {
    const card = document.createElement('article');
    card.className = 'sponsor-application-card';
    const heading = document.createElement('div');
    heading.className = 'sponsor-application-heading';
    const title = document.createElement('h4');
    title.textContent = campaign.title;
    const status = document.createElement('span');
    status.className = 'application-status';
    status.textContent = campaign.status;
    heading.append(title, status);
    const sponsor = document.createElement('p');
    sponsor.className = 'application-meta';
    sponsor.textContent = 'Sponsor: ' + (sponsorNames.get(campaign.sponsor_id) || 'Sponsor profile unavailable');
    const description = document.createElement('p');
    description.textContent = campaign.description || 'No description provided.';
    const budget = document.createElement('p');
    budget.className = 'application-meta';
    const confirmedAmount = fundingResult.error ? null : (confirmedFundingByCampaign.get(campaign.id) || 0);
    budget.textContent = 'Confirmed sponsor funding: ' + (confirmedAmount === null ? 'Unavailable' : formatPeso(confirmedAmount)) +
      ' · Campaign budget: ' + formatPeso(campaign.sponsor_budget) +
      ' · Member pool: ' + formatPeso(campaign.member_pool) +
      ' · Reward per verified view: ' + formatPeso(campaign.reward_per_view) +
      ' · AdPerks pool: ' + formatPeso(campaign.platform_pool);
    const dates = document.createElement('p');
    dates.className = 'application-meta';
    dates.textContent = 'Start: ' + (campaign.starts_at ? new Date(campaign.starts_at).toLocaleString('en-PH') : 'Not set') +
      ' · End: ' + (campaign.ends_at ? new Date(campaign.ends_at).toLocaleString('en-PH') : 'Not set');
    const actions = document.createElement('div');
    actions.className = 'application-actions';
    if (campaign.status === 'draft') {
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'admin-action';
      edit.textContent = 'Edit draft';
      edit.addEventListener('click', () => editCampaign(campaign));
      actions.append(edit);
    }
    (transitions[campaign.status] || []).forEach(nextStatus => {
      const action = document.createElement('button');
      action.type = 'button';
      action.className = 'admin-action';
      action.textContent = nextStatus === 'active' ? 'Activate' :
        nextStatus === 'paused' ? 'Pause' :
        nextStatus === 'completed' ? 'Mark completed' : 'Cancel';
      action.addEventListener('click', () => void updateCampaignStatus(campaign, nextStatus, action));
      actions.append(action);
    });
    card.append(heading, sponsor, description, budget, dates, actions);
    fragment.append(card);
  });
  campaignAdminList?.replaceChildren(fragment);
}

async function updateCampaignStatus(campaign, nextStatus, button) {
  const requestVersion = adminRequestVersion;
  if (nextStatus === 'active' && !CAMPAIGN_ACTIVATION_ENABLED) {
    setCampaignFormStatus('Campaign activation is disabled in this preview build. No campaign can go live yet.', true);
    return;
  }
  const allowed = {
    draft: ['active', 'cancelled'],
    active: ['paused', 'completed'],
    paused: ['active', 'completed', 'cancelled'],
    completed: [],
    cancelled: []
  };
  if (!campaign || !allowed[campaign.status]?.includes(nextStatus)) {
    setCampaignFormStatus('That campaign status transition is not allowed.', true);
    return;
  }
  const prompts = {
    active: 'Activate this campaign? The database will independently verify confirmed funding, sponsor linkage, dates, and campaign terms.',
    paused: 'Pause this active campaign?',
    completed: 'Mark this campaign completed? This is a terminal status.',
    cancelled: 'Cancel this campaign? This is a terminal status.'
  };
  if (!window.confirm(prompts[nextStatus])) return;
  button.disabled = true;
  try {
    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (requestVersion !== adminRequestVersion) return;
    if (authError || !isAdPerksAdmin(authData?.user)) throw new Error('Access denied. Admin role required.');
    const { data, error } = await supabase.from('campaigns')
      .update({ status: nextStatus })
      .eq('id', campaign.id)
      .eq('status', campaign.status)
      .select('id')
      .maybeSingle();
    if (requestVersion !== adminRequestVersion) return;
    if (error) throw error;
    if (!data) throw new Error('Campaign status changed elsewhere. Refresh the list and review its current state.');
    setCampaignFormStatus('Campaign status updated to ' + nextStatus + '.');
    await loadAdminCampaigns();
    if (signedInMember) void loadMemberDashboard(signedInMember);
  } catch (error) {
    if (requestVersion !== adminRequestVersion) return;
    console.error('Campaign status update failed:', error);
    setCampaignFormStatus(error.message || 'Could not update campaign status.', true);
    button.disabled = false;
  }
}

campaignAdminForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const requestVersion = adminRequestVersion;
  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (requestVersion !== adminRequestVersion) return;
  if (authError || !isAdPerksAdmin(authData?.user)) {
    setCampaignFormStatus('Access denied. Admin role required.', true);
    return;
  }
  const number = (selector) => Number(document.querySelector(selector)?.value || 0);
  syncCampaignAllocation();
  const sponsorBudget = number('#campaign-budget');
  const memberPool = number('#campaign-member-pool');
  const platformPool = number('#campaign-platform-pool');
  const rewardPerView = number('#campaign-reward-per-view');
  const expectedMemberPool = Math.round((sponsorBudget * 40) + Number.EPSILON) / 100;
  const expectedPlatformPool = Math.round((sponsorBudget - expectedMemberPool) * 100) / 100;
  if (![sponsorBudget, memberPool, platformPool, rewardPerView].every(Number.isFinite) ||
      sponsorBudget < 0 || rewardPerView < 0 || memberPool !== expectedMemberPool || platformPool !== expectedPlatformPool) {
    setCampaignFormStatus('Allocation must be exactly 40% for members and 60% for AdPerks, with a valid non-negative reward rate.', true);
    return;
  }
  if (rewardPerView > 0 && rewardPerView > memberPool) {
    setCampaignFormStatus('A positive per-view reward cannot exceed the member allocation.', true);
    return;
  }
  const title = document.querySelector('#campaign-title').value.trim();
  if (!title) {
    setCampaignFormStatus('Enter a campaign title.', true);
    return;
  }
  const startsText = document.querySelector('#campaign-starts').value;
  const endsText = document.querySelector('#campaign-ends').value;
  const startsAt = startsText ? new Date(startsText).toISOString() : null;
  const endsAt = endsText ? new Date(endsText).toISOString() : null;
  if (startsAt && endsAt && new Date(endsAt) <= new Date(startsAt)) {
    setCampaignFormStatus('End date must be later than start date.', true);
    return;
  }
  const selectedSponsorId = campaignSponsorSelect?.value || '';
  if (!selectedSponsorId || !adminSponsorProfiles.some(sponsor => sponsor.id === selectedSponsorId)) {
    setCampaignFormStatus('Choose a valid sponsor profile before saving the campaign draft.', true);
    return;
  }
  const campaignId = document.querySelector('#campaign-id').value;
  const existingCampaign = campaignId ? adminCampaignRows.find(row => row.id === campaignId) : null;
  if (campaignId && (!existingCampaign || existingCampaign.status !== 'draft')) {
    setCampaignFormStatus('Only existing draft campaigns can be edited. Use the lifecycle controls for active or paused campaigns.', true);
    return;
  }
  const payload = {
    sponsor_id: selectedSponsorId,
    title,
    description: document.querySelector('#campaign-description').value.trim() || null,
    sponsor_budget: sponsorBudget,
    reward_pool: memberPool,
    reward_per_view: rewardPerView,
    member_pool: memberPool,
    platform_pool: platformPool,
    status: 'draft',
    starts_at: startsAt,
    ends_at: endsAt,
    currency: 'PHP'
  };
  if (campaignSaveButton) {
    campaignSaveButton.disabled = true;
    campaignSaveButton.textContent = campaignId ? 'Updating…' : 'Saving…';
  }
  setCampaignFormStatus('Saving campaign…');
  try {
    const query = campaignId
      ? supabase.from('campaigns').update(payload).eq('id', campaignId).eq('status', 'draft').select('id').maybeSingle()
      : supabase.from('campaigns').insert(payload).select('id').maybeSingle();
    const { data: saved, error } = await query;
    if (requestVersion !== adminRequestVersion) return;
    if (error) throw error;
    if (!saved) throw new Error('Campaign was not saved. It may no longer be an editable draft. Refresh and try again.');
    resetCampaignForm();
    setCampaignFormStatus(campaignId ? 'Draft updated. Campaign remains a draft until separately activated.' : 'Draft created. Link funding and independently confirm it before activation.');
    await loadAdminCampaigns();
    if (signedInMember) void loadMemberDashboard(signedInMember);
  } catch (error) {
    if (requestVersion !== adminRequestVersion) return;
    console.error('Campaign save failed:', error);
    setCampaignFormStatus(error.message || 'Could not save campaign.', true);
  } finally {
    if (requestVersion === adminRequestVersion && campaignSaveButton) {
      campaignSaveButton.disabled = false;
      campaignSaveButton.textContent = document.querySelector('#campaign-id')?.value ? 'Update campaign' : 'Save campaign';
    }
  }
});
campaignCancelEdit?.addEventListener('click', resetCampaignForm);
refreshCampaignsButton?.addEventListener('click', () => void loadAdminCampaigns());


function setSignedIn(user) {
  if (!authForm || !accountView) return;
  const signedIn = Boolean(user);
  const accountChanged = !signedIn || signedInMember?.id !== user?.id;
  const adminAccessChanged = signedIn && isAdPerksAdmin(signedInMember) !== isAdPerksAdmin(user);
  if (accountChanged || adminAccessChanged) adminRequestVersion += 1;
  if (accountChanged || (adminAccessChanged && !isAdPerksAdmin(user))) {
    // Release controls held by requests from the previous account or a
    // privileged session that has just lost administrator access.
    if (sponsorClaimButton) sponsorClaimButton.disabled = false;
    if (sponsorCampaignSave) {
      sponsorCampaignSave.disabled = false;
      sponsorCampaignSave.textContent = 'Save draft';
    }
    if (memberProfileSave) {
      memberProfileSave.disabled = false;
      memberProfileSave.textContent = 'Save profile';
    }
    if (campaignSaveButton) {
      campaignSaveButton.disabled = false;
      campaignSaveButton.textContent = 'Save campaign';
    }
  }
  setAdminVisibility(user, accountChanged || adminAccessChanged);
  authForm.hidden = signedIn;
  accountView.hidden = !signedIn;

  if (signedIn) {
    signedInMember = user;
    accountEmail.textContent = user.email || 'Signed-in account';
    if (memberName) memberName.textContent = user.user_metadata?.display_name || user.email?.split('@')[0] || 'Member';
    if (memberDisplayNameInput) memberDisplayNameInput.value = user.user_metadata?.display_name || user.email?.split('@')[0] || '';
    // Same-account token refreshes keep active requests intact. A role change
    // still invalidates privileged requests and reloads the admin workspace.
    if (!accountChanged && !adminAccessChanged) return;
    if (accountChanged) {
      showMessage('Login successful. Your AdPerks account is connected.');
      void loadMemberDashboard(user);
    }
    if (isAdPerksAdmin(user)) {
      void loadSponsorApplications();
      void loadAdminCampaigns();
      void loadCampaignViews(user);
      void loadFundingOptions(user).catch(error => setFundingStatus('Funding options failed: ' + error.message, true));
      void loadSponsorFunding(user);
    }
  } else {
    dashboardRequestVersion += 1;
    signedInMember = null;
    if (recoveryForm) recoveryForm.hidden = true;
    if (recoveryPasswordInput) recoveryPasswordInput.value = '';
    accountEmail.textContent = '';
    if (sponsorWorkspace) sponsorWorkspace.hidden = true;
    if (sponsorClaimList) sponsorClaimList.replaceChildren();
    ownedSponsorProfiles = [];
    if (sponsorCampaignList) addEmptyMessage(sponsorCampaignList, 'Sign in to manage sponsor campaigns.');
    if (sponsorCampaignForm) sponsorCampaignForm.hidden = true;
    if (sponsorClaimStatus) sponsorClaimStatus.textContent = 'Sign in to claim an approved sponsor application.';
    if (rewardBalance) rewardBalance.textContent = '₱0.00';
    if (verifiedViews) verifiedViews.textContent = '0';
    if (campaignCount) campaignCount.textContent = '0';
    addEmptyMessage(campaignList, 'Sign in to view active campaigns.');
    addEmptyMessage(activityList, 'Sign in to view your activity.');
    showMessage('You are signed out. Create an account or sign in to continue.');
  }
}

function setAuthMode(signIn) {
  isSignIn = signIn;
  if (resendButton) resendButton.hidden = false;
  if (forgotPasswordButton) forgotPasswordButton.hidden = !signIn;
  if (recoveryForm) recoveryForm.hidden = true;
  if (displayNameLabel) displayNameLabel.hidden = signIn;
  if (displayNameInput) displayNameInput.hidden = signIn;
  if (authSubmit) authSubmit.textContent = signIn ? 'Sign in' : 'Create account';
  if (authModeButton) {
    authModeButton.textContent = signIn
      ? 'Need an account? Create one'
      : 'Already registered? Sign in';
  }
  passwordInput?.setAttribute('autocomplete', signIn ? 'current-password' : 'new-password');
  showMessage(signIn ? 'Enter your email and password.' : 'Create your AdPerks account.');
}

authModeButton?.addEventListener('click', () => setAuthMode(!isSignIn));

authForm?.addEventListener('submit', async (event) => {
  event.preventDefault();

  const email = emailInput?.value.trim() || '';
  const password = passwordInput?.value || '';
  const displayName = displayNameInput?.value.trim() || '';

  if (!email || !password) {
    showMessage('Enter your email address and password.', true);
    return;
  }

  authSubmit.disabled = true;
  authSubmit.textContent = isSignIn ? 'Signing in…' : 'Creating…';
  showMessage('Connecting securely to AdPerks…');

  try {
    if (isSignIn) {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      if (!data.session || !data.user) {
        showMessage('Sign-in did not create an active session. Check your email confirmation and try again.', true);
        return;
      }
      setSignedIn(data.user);
      authForm.reset();
    } else {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { display_name: displayName || 'AdPerks Member' },
          emailRedirectTo: 'https://adperks.github.io/AdPerks/'
        }
      });
      if (error) throw error;

      if (data.session && data.user) {
        setSignedIn(data.user);
        authForm.reset();
      } else {
        showMessage('Account created. Check your email for the confirmation link. Keep this email address here so you can request a fresh link if needed.');
        if (resendButton) resendButton.hidden = false;
        authForm.reset();
        if (emailInput) emailInput.value = email;
      }
    }
  } catch (error) {
    if (String(error.message || '').toLowerCase().includes('email not confirmed') && resendButton) {
      resendButton.hidden = false;
    }
    showMessage(error.message || 'Unable to complete account request. Please try again.', true);
  } finally {
    authSubmit.disabled = false;
    authSubmit.textContent = isSignIn ? 'Sign in' : 'Create account';
  }
});

forgotPasswordButton?.addEventListener('click', async () => {
  const email = emailInput?.value.trim() || '';
  if (!email) {
    showMessage('Enter the email address for your AdPerks account first.', true);
    emailInput?.focus();
    return;
  }
  forgotPasswordButton.disabled = true;
  showMessage('Requesting a password reset email…');
  try {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: 'https://adperks.github.io/AdPerks/'
    });
    if (error) throw error;
    showMessage('If an account exists for that email, a password reset link has been sent. Check Inbox and Spam.');
  } catch (error) {
    showMessage(error.message || 'Could not request a password reset. Please try again later.', true);
  } finally {
    forgotPasswordButton.disabled = false;
  }
});

recoveryForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const password = recoveryPasswordInput?.value || '';
  if (password.length < 8) {
    showMessage('Your new password must be at least 8 characters.', true);
    return;
  }
  recoverySubmit.disabled = true;
  recoverySubmit.textContent = 'Saving…';
  try {
    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw error;
    recoveryForm.reset();
    recoveryForm.hidden = true;
    showMessage('Your password has been updated successfully.');
  } catch (error) {
    showMessage(error.message || 'Could not update your password. Request a new reset link and try again.', true);
  } finally {
    recoverySubmit.disabled = false;
    recoverySubmit.textContent = 'Save new password';
  }
});

resendButton?.addEventListener('click', async () => {
  const email = emailInput?.value.trim() || '';
  if (!email) {
    showMessage('Enter the same email address used to create your account first.', true);
    emailInput?.focus();
    return;
  }
  resendButton.disabled = true;
  showMessage('Requesting a fresh confirmation email…');
  try {
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email,
      options: { emailRedirectTo: 'https://adperks.github.io/AdPerks/' }
    });
    if (error) throw error;
    showMessage('If this account is still awaiting confirmation, a new confirmation email has been requested. Check Inbox and Spam.');
  } catch (error) {
    showMessage(error.message || 'Could not request another confirmation email. Check the address and wait before retrying.', true);
  } finally {
    resendButton.disabled = false;
  }
});

signOutButton?.addEventListener('click', async () => {
  signOutButton.disabled = true;
  try {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    setSignedIn(null);
    authForm?.reset();
  } catch (error) {
    showMessage(error.message || 'Unable to sign out. Please try again.', true);
  } finally {
    signOutButton.disabled = false;
  }
});

// Register the listener before checking the existing session so auth changes
// are reflected immediately in the account panel.
supabase.auth.onAuthStateChange((event, session) => {
  setSignedIn(session?.user ?? null);
  if (event === 'PASSWORD_RECOVERY' && session?.user) {
    if (recoveryForm) recoveryForm.hidden = false;
    if (recoveryPasswordInput) recoveryPasswordInput.focus();
    showMessage('Password reset link verified. Enter a new password below.');
  }
});

// Handle Supabase email confirmation links that carry a token_hash.
// Signup confirmation links use type=signup (not type=email).
const callbackParams = new URLSearchParams(window.location.search);
const confirmationToken = callbackParams.get('token_hash');
const confirmationType = callbackParams.get('type');
if (confirmationToken && confirmationType === 'signup') {
  showMessage('Verifying your email address…');
  try {
    const { data, error } = await supabase.auth.verifyOtp({
      token_hash: confirmationToken,
      type: 'signup'
    });
    if (error) throw error;
    window.history.replaceState({}, document.title, window.location.pathname);
    setSignedIn(data.user ?? null);
    showMessage('Email confirmed successfully. You can now use your AdPerks account.');
  } catch (error) {
    if (resendButton) resendButton.hidden = false;
    const detail = String(error.message || '').toLowerCase();
    if (detail.includes('expired') || detail.includes('one-time token not found') || detail.includes('invalid')) {
      showMessage('This confirmation link may have expired or already been opened. Email links can sometimes be checked automatically before you click them. Enter your signup email and request a fresh confirmation link below.', true);
    } else {
      showMessage(error.message || 'Email confirmation could not be completed. Enter your signup email and request a fresh confirmation link.', true);
    }
  }
}

try {
  // A missing session is the normal signed-out state, not an application error.
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;

  if (sessionData.session) {
    const { data, error } = await supabase.auth.getUser();
    if (error) throw error;
    setSignedIn(data.user ?? null);
  } else {
    setSignedIn(null);
  }
} catch (error) {
  showMessage(error.message || 'Could not check your AdPerks session. Refresh the page and try again.', true);
}


const sponsorForm = document.querySelector('#sponsor-form');
const sponsorSubmit = document.querySelector('#sponsor-submit');
const sponsorFormStatus = document.querySelector('#sponsor-form-status');
sponsorForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!sponsorForm.reportValidity()) return;
  const formData = new FormData(sponsorForm);
  const budgetText = String(formData.get('proposed_budget') || '').trim();
  const proposal = {
    business_name: String(formData.get('business_name') || '').trim(),
    contact_name: String(formData.get('contact_name') || '').trim(),
    email: String(formData.get('email') || '').trim(),
    website: String(formData.get('website') || '').trim() || null,
    campaign_goal: String(formData.get('campaign_goal') || '').trim(),
    campaign_description: String(formData.get('campaign_description') || '').trim(),
    proposed_budget: budgetText ? Number(budgetText) : null
  };
  if (!formData.get('consent')) return;
  sponsorSubmit.disabled = true;
  sponsorSubmit.textContent = 'Submitting…';
  sponsorFormStatus.textContent = 'Sending your proposal securely…';
  sponsorFormStatus.classList.remove('is-error');
  try {
    const { error } = await supabase.from('sponsor_applications').insert(proposal);
    if (error) throw error;
    sponsorForm.reset();
    sponsorFormStatus.textContent = 'Thank you. Your sponsor proposal has been submitted for review. This is not a campaign approval or payment request.';
  } catch (error) {
    console.error('Sponsor application submission failed:', error);
    sponsorFormStatus.textContent = 'We could not submit your proposal. The database setup may still be pending. Please try again later.';
    sponsorFormStatus.classList.add('is-error');
  } finally {
    sponsorSubmit.disabled = false;
    sponsorSubmit.textContent = 'Submit sponsor application';
  }
});

const year = document.querySelector('#year');
if (year) year.textContent = new Date().getFullYear();

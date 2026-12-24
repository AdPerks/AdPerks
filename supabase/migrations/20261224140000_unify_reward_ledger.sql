-- AdPerks: consolidate rewards on campaign_views + reward_ledger.
-- Legacy eligible_views/rewards tables are retained for historical compatibility,
-- but the legacy service-role RPC is disabled so new rewards have one source of truth.

create or replace function public.apply_confirmed_sponsor_funding()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  total_budget numeric(14,2);
  member_amount numeric(14,2);
begin
  if (auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Only an authorized AdPerks administrator can confirm sponsor funding';
  end if;

  if tg_op = 'INSERT' then
    if new.status = 'confirmed' then
      raise exception 'Funding must be created as pending and independently verified first';
    end if;
    new.updated_at := now();
    return new;
  end if;

  if old.status = 'confirmed' then
    if new.status is distinct from old.status
      or new.amount is distinct from old.amount
      or new.campaign_id is distinct from old.campaign_id
      or new.payment_reference is distinct from old.payment_reference
      or new.payment_provider is distinct from old.payment_provider
      or new.verification_method is distinct from old.verification_method
      or new.verification_note is distinct from old.verification_note
      or new.verified_at is distinct from old.verified_at then
      raise exception 'Confirmed funding records are immutable';
    end if;
    return new;
  end if;

  if new.status = 'confirmed' then
    if old.status <> 'pending' then
      raise exception 'Only pending funding can be confirmed';
    end if;
    if new.amount is null or new.amount <= 0 then
      raise exception 'Funding amount must be greater than zero';
    end if;
    if new.payment_provider is null or length(btrim(new.payment_provider)) < 2
      or new.payment_reference is null or length(btrim(new.payment_reference)) < 4 then
      raise exception 'A real provider and exact payment reference are required';
    end if;
    if new.verification_method is null
      or new.verification_method not in ('bank_statement','provider_dashboard','official_receipt','other')
      or new.verification_note is null or length(btrim(new.verification_note)) < 10 then
      raise exception 'Valid independent verification details are required';
    end if;

    new.verified_at := coalesce(new.verified_at, now());
    new.received_at := coalesce(new.received_at, new.verified_at);
    new.confirmed_by := auth.uid();

    update public.campaigns
      set sponsor_budget = coalesce(sponsor_budget, 0) + new.amount
      where id = new.campaign_id
      returning sponsor_budget into total_budget;

    if not found then
      raise exception 'Campaign not found';
    end if;

    member_amount := round(total_budget * 0.40, 2);

    update public.campaigns
      set member_pool = member_amount,
          reward_pool = member_amount,
          platform_pool = total_budget - member_amount
      where id = new.campaign_id;
  end if;

  new.updated_at := now();
  return new;
end;
$function$;

create or replace function public.guard_campaign_activation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  confirmed_total numeric(14,2);
begin
  if new.status = 'active' and (tg_op = 'INSERT' or old.status is distinct from 'active') then
    if new.sponsor_id is null then
      raise exception 'A linked sponsor profile is required before campaign activation';
    end if;

    if new.sponsor_budget is null or new.sponsor_budget <= 0 then
      raise exception 'A campaign must have confirmed sponsor funding before activation';
    end if;

    if new.description is null or length(btrim(new.description)) < 20 then
      raise exception 'Complete campaign terms and description before activation';
    end if;

    if new.starts_at is null or new.ends_at is null or new.ends_at <= new.starts_at then
      raise exception 'Valid campaign start and end dates are required before activation';
    end if;

    if new.reward_per_view is null or new.reward_per_view <= 0
      or new.reward_per_view > new.member_pool then
      raise exception 'An active campaign requires a positive per-view reward within its member pool';
    end if;

    select coalesce(sum(sf.amount), 0)
      into confirmed_total
      from public.sponsor_funding as sf
      where sf.campaign_id = new.id
        and sf.status = 'confirmed';

    if confirmed_total < new.sponsor_budget then
      raise exception 'Confirmed sponsor funding (%) does not cover campaign budget (%)',
        confirmed_total, new.sponsor_budget;
    end if;

    if coalesce(new.member_pool, 0) <> round(new.sponsor_budget * 0.40, 2)
      or coalesce(new.platform_pool, 0) <> new.sponsor_budget - round(new.sponsor_budget * 0.40, 2)
      or coalesce(new.reward_pool, 0) <> new.member_pool then
      raise exception 'Campaign pools must match confirmed funding: 40% members, 60% AdPerks, and reward pool mirrored to member pool';
    end if;
  end if;

  return new;
end;
$function$;

-- Keep the privileged review implementation outside the exposed public API schema
-- from the moment this migration is applied.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.review_campaign_view(
  p_view_id uuid,
  p_decision text,
  p_review_note text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_view public.campaign_views%rowtype;
  v_member_pool numeric(14,2);
  v_reward_per_view numeric(14,2);
  v_currency char(3);
  v_reserved numeric(14,2);
begin
  if (auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Only an authorized AdPerks administrator can review campaign views';
  end if;

  if p_decision is null or p_decision not in ('verified', 'rejected') then
    raise exception 'Decision must be verified or rejected';
  end if;

  if p_review_note is null or length(btrim(p_review_note)) < 10 then
    raise exception 'Provide an audit note of at least 10 characters';
  end if;

  select *
    into v_view
    from public.campaign_views
    where id = p_view_id
    for update;

  if not found then
    raise exception 'Campaign view record not found';
  end if;

  if v_view.status <> 'pending' then
    raise exception 'Only pending campaign views can be reviewed';
  end if;

  if p_decision = 'verified' then
    if v_view.provider_event_id is null
      or length(btrim(v_view.provider_event_id)) < 4
      or v_view.provider_name is null
      or length(btrim(v_view.provider_name)) < 2
      or v_view.verification_source is null
      or v_view.verification_reference is null
      or length(btrim(v_view.verification_reference)) < 4 then
      raise exception 'Provider-backed evidence is required before a view can be verified';
    end if;

    select
      coalesce(member_pool, 0),
      coalesce(reward_per_view, 0),
      coalesce(currency, 'PHP')
      into v_member_pool, v_reward_per_view, v_currency
      from public.campaigns
      where id = v_view.campaign_id
        and status = 'active'
      for update;

    if not found then
      raise exception 'Campaign must exist and be active before a view can be verified';
    end if;

    if v_reward_per_view <= 0 or v_reward_per_view > v_member_pool then
      raise exception 'Campaign reward rate is not configured within the member pool';
    end if;

    select coalesce(sum(amount), 0)
      into v_reserved
      from public.reward_ledger
      where campaign_id = v_view.campaign_id
        and entry_type = 'credit'
        and status <> 'reversed';

    if v_reserved + v_reward_per_view > v_member_pool then
      raise exception 'The campaign member pool does not have enough unallocated funds for this reward';
    end if;
  end if;

  update public.campaign_views
    set status = p_decision,
        verified_at = case when p_decision = 'verified' then now() else null end,
        reviewed_by = auth.uid(),
        reviewed_at = now(),
        review_note = btrim(p_review_note)
    where id = p_view_id;

  if p_decision = 'verified' then
    insert into public.reward_ledger (
      user_id, campaign_id, view_id, entry_type, amount, currency, status
    ) values (
      v_view.user_id, v_view.campaign_id, v_view.id,
      'credit', v_reward_per_view, v_currency, 'pending'
    );
  end if;
end;
$function$;

revoke all on function private.review_campaign_view(uuid, text, text) from public, anon;
grant execute on function private.review_campaign_view(uuid, text, text) to authenticated;

-- Preserve the existing browser RPC, but make it SECURITY INVOKER only.
create or replace function public.review_campaign_view(
  p_view_id uuid,
  p_decision text,
  p_review_note text
)
returns void
language sql
security invoker
set search_path = ''
as $function$
  select private.review_campaign_view(p_view_id, p_decision, p_review_note);
$function$;

revoke all on function public.review_campaign_view(uuid, text, text) from public, anon;
grant execute on function public.review_campaign_view(uuid, text, text) to authenticated;

-- Keep the old tables intact, but prevent the old reward-writing RPC from
-- creating a second, disconnected balance path.
revoke execute on function public.record_verified_ad_view(uuid, uuid, text)
  from public, anon, authenticated, service_role;

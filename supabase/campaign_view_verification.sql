-- AdPerks: secure campaign-view verification and admin review foundation.
-- This migration does NOT create ad impressions or prove that an ad was viewed.
-- A trusted ad/provider integration must insert provider-backed events using the
-- Supabase service role after validating the provider's authenticity/signature.

begin;

alter table public.campaign_views
  add column if not exists provider_name text,
  add column if not exists verification_source text,
  add column if not exists verification_reference text,
  add column if not exists reviewed_by uuid references auth.users(id),
  add column if not exists reviewed_at timestamptz,
  add column if not exists review_note text;

comment on column public.campaign_views.provider_name is
  'Ad measurement provider that originated the event; populated only by trusted server integration.';
comment on column public.campaign_views.verification_source is
  'Trusted evidence type, such as signed_provider_webhook or provider_dashboard_export.';
comment on column public.campaign_views.verification_reference is
  'Provider-side event/report reference; do not store credentials or personal secrets.';
comment on column public.campaign_views.review_note is
  'Administrator audit note explaining the review decision.';

-- Members may read their own records, but cannot submit, edit, or approve views.
revoke insert, update, delete on public.campaign_views from anon, authenticated;
grant select on public.campaign_views to authenticated;
grant all on public.campaign_views to service_role;

drop policy if exists "Admins can review all campaign views" on public.campaign_views;
create policy "Admins can review all campaign views"
  on public.campaign_views
  for select
  to authenticated
  using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

create or replace function public.review_campaign_view(
  p_view_id uuid,
  p_decision text,
  p_review_note text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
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
     for update;

    if not found then
      raise exception 'Campaign not found';
    end if;

    if v_reward_per_view < 0 then
      raise exception 'Campaign reward rate is invalid';
    end if;

    if v_reward_per_view > 0 then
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
  end if;

  update public.campaign_views
     set status = p_decision,
         verified_at = case when p_decision = 'verified' then now() else null end,
         reviewed_by = auth.uid(),
         reviewed_at = now(),
         review_note = btrim(p_review_note)
   where id = p_view_id;

  -- A verified view receives a pending ledger credit only when the campaign
  -- has an explicitly configured positive reward rate. No payout is triggered.
  if p_decision = 'verified' and v_reward_per_view > 0 then
    insert into public.reward_ledger (
      user_id, campaign_id, view_id, entry_type, amount, currency, status
    ) values (
      v_view.user_id, v_view.campaign_id, v_view.id,
      'credit', v_reward_per_view, v_currency, 'pending'
    );
  end if;
end;
$$;

revoke all on function public.review_campaign_view(uuid, text, text)
  from public, anon;
grant execute on function public.review_campaign_view(uuid, text, text)
  to authenticated;

commit;

notify pgrst, 'reload schema';

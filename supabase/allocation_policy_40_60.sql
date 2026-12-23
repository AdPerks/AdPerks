-- AdPerks allocation policy: 40% member pool / 60% platform pool.
-- Compatible with the deployed campaigns table: do not assume updated_at or reward_pool exists.
-- Applies to campaign creation/updates and independently confirmed sponsor funding.
-- Accounting allocations only; this does not enable ad-view verification or payouts.

begin;

create or replace function public.enforce_campaign_allocation_split()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  computed_member_pool numeric(14,2);
begin
  if new.sponsor_budget is null or new.sponsor_budget < 0 then
    raise exception 'Sponsor budget must be zero or greater';
  end if;

  computed_member_pool := round(new.sponsor_budget * 0.40, 2);
  new.member_pool := computed_member_pool;
  new.platform_pool := round(new.sponsor_budget - computed_member_pool, 2);
  return new;
end;
$$;

drop trigger if exists campaigns_enforce_allocation_split on public.campaigns;
create trigger campaigns_enforce_allocation_split
before insert or update of sponsor_budget, member_pool, platform_pool
on public.campaigns
for each row
execute function public.enforce_campaign_allocation_split();

-- Force the trigger to recalculate existing campaign pools without relying on
-- optional timestamp or reward_pool columns.
update public.campaigns
set sponsor_budget = sponsor_budget;

create or replace function public.apply_confirmed_sponsor_funding()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Only an authorized AdPerks administrator can confirm sponsor funding';
  end if;

  if tg_op = 'INSERT' then
    if new.status = 'confirmed' then
      raise exception 'Sponsor funding must be created as pending and independently verified before confirmation';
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
      raise exception 'Confirmed funding records are immutable; use a separate refund/reconciliation process';
    end if;
    return new;
  end if;

  if new.status = 'confirmed' then
    if old.status <> 'pending' then
      raise exception 'Only pending sponsor funding can be confirmed';
    end if;
    if new.payment_provider is null or length(btrim(new.payment_provider)) < 2
      or new.payment_reference is null or length(btrim(new.payment_reference)) < 4 then
      raise exception 'A real provider and exact payment reference are required';
    end if;
    if new.verification_method is null
      or new.verification_method not in ('bank_statement','provider_dashboard','official_receipt','other')
      or new.verification_note is null or length(btrim(new.verification_note)) < 10 then
      raise exception 'A valid verification source and audit note are required';
    end if;

    new.verified_at := coalesce(new.verified_at, now());
    new.received_at := coalesce(new.received_at, new.verified_at);
    new.confirmed_by := auth.uid();

    -- Updating sponsor_budget invokes the campaign allocation trigger,
    -- which applies the 40/60 split atomically.
    update public.campaigns
      set sponsor_budget = sponsor_budget + new.amount
      where id = new.campaign_id;
    if not found then
      raise exception 'Campaign not found';
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.apply_confirmed_sponsor_funding() from public, anon, authenticated;
revoke all on function public.enforce_campaign_allocation_split() from public, anon, authenticated;

comment on column public.campaigns.member_pool is
  '40 percent of campaign sponsor budget allocated to the member reward pool; not a payout promise.';
comment on column public.campaigns.platform_pool is
  '60 percent of campaign sponsor budget allocated to AdPerks platform operations and ownership.';

commit;
notify pgrst, 'reload schema';

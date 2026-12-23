-- AdPerks Sponsor Funding & Allocation Foundation
-- Apply in Supabase SQL Editor after schema.sql and campaign_admin.sql.
-- This does NOT process payments. An authorized administrator may mark a funding
-- record confirmed ONLY after independently verifying settled funds with the payment provider/bank.
-- Campaigns remain in draft; no member reward or payout is activated by this migration.

begin;

create table if not exists public.sponsor_funding (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete restrict,
  sponsor_application_id uuid references public.sponsor_applications(id) on delete restrict,
  amount numeric(14,2) not null check (amount > 0),
  currency char(3) not null default 'PHP' check (currency = 'PHP'),
  payment_provider text,
  payment_reference text,
  status text not null default 'pending'
    check (status in ('pending','confirmed','failed','refunded')),
  received_at timestamptz,
  confirmed_by uuid references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sponsor_funding_confirmed_fields check (
    status <> 'confirmed'
    or (
      payment_provider is not null and length(btrim(payment_provider)) >= 2
      and payment_reference is not null and length(btrim(payment_reference)) >= 4
      and received_at is not null and confirmed_by is not null
    )
  )
);

create unique index if not exists sponsor_funding_provider_reference_uidx
  on public.sponsor_funding (payment_provider, payment_reference)
  where payment_reference is not null;

create index if not exists sponsor_funding_campaign_status_idx
  on public.sponsor_funding (campaign_id, status, created_at desc);

alter table public.sponsor_funding enable row level security;
revoke all on public.sponsor_funding from anon, authenticated;
grant select, insert, update on public.sponsor_funding to authenticated;

drop policy if exists "Admins can view sponsor funding" on public.sponsor_funding;
create policy "Admins can view sponsor funding"
  on public.sponsor_funding for select to authenticated
  using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

drop policy if exists "Admins can record pending sponsor funding" on public.sponsor_funding;
create policy "Admins can record pending sponsor funding"
  on public.sponsor_funding for insert to authenticated
  with check (
    (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
    and status = 'pending'
    and confirmed_by is null
    and received_at is null
  );

drop policy if exists "Admins can update sponsor funding" on public.sponsor_funding;
create policy "Admins can update sponsor funding"
  on public.sponsor_funding for update to authenticated
  using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
  with check ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

create or replace function public.apply_confirmed_sponsor_funding()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin_role text;
begin
  if (auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Only an authorized AdPerks administrator can confirm sponsor funding';
  end if;

  if tg_op = 'UPDATE' and old.status = 'confirmed' then
    if new.status <> old.status
      or new.amount <> old.amount
      or new.campaign_id <> old.campaign_id
      or new.payment_reference is distinct from old.payment_reference
      or new.payment_provider is distinct from old.payment_provider then
      raise exception 'Confirmed funding records are immutable; use a separate refund/reconciliation process';
    end if;
    return new;
  end if;

  if new.status = 'confirmed' and (tg_op = 'INSERT' or old.status <> 'confirmed') then
    if new.payment_provider is null or new.payment_reference is null then
      raise exception 'A verified provider and payment reference are required';
    end if;
    new.received_at := coalesce(new.received_at, now());
    new.confirmed_by := auth.uid();

    update public.campaigns
      set sponsor_budget = sponsor_budget + new.amount,
          member_pool = member_pool + round(new.amount * 0.15, 2),
          platform_pool = platform_pool + (new.amount - round(new.amount * 0.15, 2)),
          updated_at = now()
      where id = new.campaign_id;
    if not found then
      raise exception 'Campaign not found';
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists sponsor_funding_apply_confirmed on public.sponsor_funding;
create trigger sponsor_funding_apply_confirmed
  before insert or update on public.sponsor_funding
  for each row execute function public.apply_confirmed_sponsor_funding();

revoke all on function public.apply_confirmed_sponsor_funding() from public, anon, authenticated;

comment on table public.sponsor_funding is
  'Administrative record of sponsor funding. Confirmation must follow independent settlement verification; no payment processing is performed here.';
comment on column public.campaigns.member_pool is
  '15 percent of confirmed sponsor funds allocated to the member reward pool; not a payout promise.';
comment on column public.campaigns.platform_pool is
  'Remaining 85 percent of confirmed sponsor funds allocated to the platform.';

commit;

notify pgrst, 'reload schema';

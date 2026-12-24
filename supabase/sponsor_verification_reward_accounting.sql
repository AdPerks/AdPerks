-- AdPerks: auditable sponsor verification and member reward accounting display support.
-- This migration records how an administrator checked a settled payment.
-- It does not connect a payment gateway, verify a bank account automatically,
-- generate rewards, or enable payouts.

begin;

alter table public.sponsor_funding
  add column if not exists verification_method text,
  add column if not exists verification_note text,
  add column if not exists verified_at timestamptz;

create or replace function public.apply_confirmed_sponsor_funding()
returns trigger
language plpgsql
security definer
set search_path = ''
as $
declare
  total_budget numeric(14,2);
  member_amount numeric(14,2);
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
          platform_pool = total_budget - member_amount
      where id = new.campaign_id;

    new.verified_at := coalesce(new.verified_at, now());
    new.received_at := coalesce(new.received_at, new.verified_at);
    new.confirmed_by := auth.uid();
  end if;

  new.updated_at := now();
  return new;
end;
$;

revoke all on function public.apply_confirmed_sponsor_funding() from public, anon, authenticated;

comment on column public.sponsor_funding.verification_method is
  'Administrator-recorded source used to independently verify settlement; not an automated payment-provider check.';
comment on column public.sponsor_funding.verification_note is
  'Short audit note explaining the reference and settled-status match. Never store credentials or full account details.';
comment on column public.sponsor_funding.verified_at is
  'Timestamp recorded when the administrator confirms the external settlement check.';

commit;

notify pgrst, 'reload schema';

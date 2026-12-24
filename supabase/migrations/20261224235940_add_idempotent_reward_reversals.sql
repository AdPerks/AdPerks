-- Idempotent, source-linked reward reversals with per-credit partial limits.
-- Applied only by the isolated PostgreSQL integration workflow until separately approved.

begin;

alter table public.reward_ledger
  add column if not exists reversal_of_ledger_id uuid
    references public.reward_ledger(id),
  add column if not exists idempotency_key text;

-- NOT VALID preserves legacy reversal rows while enforcing this rule for every
-- new or changed row. Legacy rows without source attribution remain reviewable.
alter table public.reward_ledger
  drop constraint if exists reward_ledger_reversal_source_check;
alter table public.reward_ledger
  add constraint reward_ledger_reversal_source_check
  check (
    (entry_type = 'reversal'
      and reversal_of_ledger_id is not null
      and idempotency_key is not null
      and length(btrim(idempotency_key)) > 0)
    or
    (entry_type <> 'reversal'
      and reversal_of_ledger_id is null
      and idempotency_key is null)
  ) not valid;

create unique index if not exists reward_ledger_reversal_idempotency_uidx
  on public.reward_ledger (reversal_of_ledger_id, idempotency_key)
  where entry_type = 'reversal';

create index if not exists reward_ledger_reversal_source_idx
  on public.reward_ledger (reversal_of_ledger_id)
  where entry_type = 'reversal';

-- The reversal source and idempotency key are immutable financial facts too.
create or replace function private.guard_reward_ledger_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception 'Reward ledger entries cannot be deleted; record a compensating reversal instead';
  end if;

  if new.id is distinct from old.id
    or new.user_id is distinct from old.user_id
    or new.campaign_id is distinct from old.campaign_id
    or new.view_id is distinct from old.view_id
    or new.entry_type is distinct from old.entry_type
    or new.amount is distinct from old.amount
    or new.currency is distinct from old.currency
    or new.created_at is distinct from old.created_at
    or new.reversal_of_ledger_id is distinct from old.reversal_of_ledger_id
    or new.idempotency_key is distinct from old.idempotency_key then
    raise exception 'Reward ledger financial facts are immutable; append a compensating entry instead';
  end if;

  if new.status is distinct from old.status and not (
    (old.status = 'pending' and new.status in ('available', 'reversed'))
    or (old.status = 'available' and new.status in ('paid', 'reversed'))
  ) then
    raise exception 'Invalid reward ledger status transition';
  end if;

  return new;
end;
$function$;

revoke all on function private.guard_reward_ledger_mutation()
  from public, anon, authenticated, service_role;

create or replace function private.guard_reward_ledger_reversal_source()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_source public.reward_ledger%rowtype;
  v_reversed numeric(14,2);
begin
  if new.entry_type <> 'reversal' then
    if new.reversal_of_ledger_id is not null or new.idempotency_key is not null then
      raise exception 'Only reversal entries may specify a reversal source or idempotency key';
    end if;
    return new;
  end if;

  if new.reversal_of_ledger_id is null
    or new.idempotency_key is null
    or length(btrim(new.idempotency_key)) = 0 then
    raise exception 'A reversal requires its original credit ID and a non-empty idempotency key';
  end if;

  -- Campaign reservation trigger runs first (alphabetical trigger ordering),
  -- serializing all writers for this campaign. Then lock the source credit so
  -- partial reversals of the same credit cannot race past the remaining amount.
  if exists (
    select 1
    from public.reward_ledger r
    where r.entry_type = 'reversal'
      and r.reversal_of_ledger_id = new.reversal_of_ledger_id
      and r.idempotency_key = new.idempotency_key
  ) then
    -- A retried request is a no-op. No ledger or audit row is appended.
    return null;
  end if;

  select *
    into v_source
    from public.reward_ledger
    where id = new.reversal_of_ledger_id
    for update;

  if not found
    or v_source.entry_type <> 'credit'
    or v_source.user_id is distinct from new.user_id
    or v_source.campaign_id is distinct from new.campaign_id
    or v_source.currency is distinct from new.currency
    or v_source.status not in ('pending', 'available', 'paid') then
    raise exception 'Reversal source must be an active credit for the same user, campaign, and currency';
  end if;

  select coalesce(sum(r.amount), 0)
    into v_reversed
    from public.reward_ledger r
    where r.entry_type = 'reversal'
      and r.reversal_of_ledger_id = new.reversal_of_ledger_id
      and r.status in ('pending', 'available', 'paid');

  if v_reversed + new.amount > v_source.amount then
    raise exception 'Partial reversals cannot exceed the original credit amount';
  end if;

  return new;
end;
$function$;

revoke all on function private.guard_reward_ledger_reversal_source()
  from public, anon, authenticated, service_role;

drop trigger if exists zzz_reward_ledger_guard_reversal_source on public.reward_ledger;
create trigger zzz_reward_ledger_guard_reversal_source
before insert on public.reward_ledger
for each row execute function private.guard_reward_ledger_reversal_source();

comment on column public.reward_ledger.reversal_of_ledger_id is
  'Original credit ledger ID for a compensating reversal; immutable after insertion.';
comment on column public.reward_ledger.idempotency_key is
  'Caller-supplied stable request key unique per original credit reversal.';

commit;

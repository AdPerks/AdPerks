-- Durable reward-ledger audit trail and campaign reservation reconciliation.
-- This migration does not activate campaigns, verify views, or initiate payouts.

begin;

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create table if not exists private.reward_ledger_audit (
  audit_id bigint generated always as identity primary key,
  ledger_id uuid not null,
  operation text not null check (operation in ('INSERT', 'UPDATE')),
  actor_user_id uuid,
  actor_role text not null,
  old_entry jsonb,
  new_entry jsonb not null,
  transaction_id bigint not null default txid_current(),
  created_at timestamptz not null default now(),
  check (
    (operation = 'INSERT' and old_entry is null and new_entry is not null)
    or (operation = 'UPDATE' and old_entry is not null and new_entry is not null)
  )
);

create index if not exists reward_ledger_audit_ledger_created_idx
  on private.reward_ledger_audit (ledger_id, created_at desc, audit_id desc);
create index if not exists reward_ledger_audit_campaign_created_idx
  on private.reward_ledger_audit ((new_entry ->> 'campaign_id'), created_at desc);

alter table private.reward_ledger_audit enable row level security;
drop policy if exists "Admins can read reward ledger audit" on private.reward_ledger_audit;
create policy "Admins can read reward ledger audit"
  on private.reward_ledger_audit
  for select to authenticated
  using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

revoke all on private.reward_ledger_audit from public, anon, authenticated, service_role;
grant select on private.reward_ledger_audit to authenticated;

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
    or new.created_at is distinct from old.created_at then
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

revoke all on function private.guard_reward_ledger_mutation() from public, anon, authenticated, service_role;

create or replace function private.capture_reward_ledger_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  insert into private.reward_ledger_audit (
    ledger_id, operation, actor_user_id, actor_role, old_entry, new_entry
  ) values (
    new.id,
    tg_op,
    auth.uid(),
    coalesce(auth.role(), 'unknown'),
    case when tg_op = 'UPDATE' then to_jsonb(old) else null end,
    to_jsonb(new)
  );
  return new;
end;
$function$;

revoke all on function private.capture_reward_ledger_audit() from public, anon, authenticated, service_role;

create or replace function private.guard_reward_ledger_audit_immutability()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  raise exception 'Reward ledger audit history is append-only';
end;
$function$;

revoke all on function private.guard_reward_ledger_audit_immutability() from public, anon, authenticated, service_role;

drop trigger if exists reward_ledger_guard_mutation on public.reward_ledger;
create trigger reward_ledger_guard_mutation
before update or delete on public.reward_ledger
for each row execute function private.guard_reward_ledger_mutation();

drop trigger if exists reward_ledger_capture_audit on public.reward_ledger;
create trigger reward_ledger_capture_audit
after insert or update on public.reward_ledger
for each row execute function private.capture_reward_ledger_audit();

drop trigger if exists reward_ledger_audit_append_only on private.reward_ledger_audit;
create trigger reward_ledger_audit_append_only
before update or delete on private.reward_ledger_audit
for each row execute function private.guard_reward_ledger_audit_immutability();

comment on table private.reward_ledger_audit is
  'Append-only before/after snapshots for reward ledger inserts and lifecycle updates.';

create or replace function private.campaign_reserved_reward_amount(p_campaign_id uuid)
returns numeric(14,2)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  reserved_total numeric(14,2);
begin
  if p_campaign_id is null then
    raise exception 'Campaign ID is required for reservation reconciliation';
  end if;

  select coalesce(sum(
    case
      when rl.entry_type = 'credit' then rl.amount
      when rl.entry_type = 'reversal' then -rl.amount
      else 0
    end
  ), 0)
    into reserved_total
    from public.reward_ledger as rl
    where rl.campaign_id = p_campaign_id
      and rl.status in ('pending', 'available', 'paid')
      and rl.entry_type in ('credit', 'reversal');

  if reserved_total < 0 then
    raise exception 'Campaign reward ledger has reversals exceeding its credits; manual reconciliation is required';
  end if;

  return reserved_total;
end;
$function$;

revoke all on function private.campaign_reserved_reward_amount(uuid) from public, anon, authenticated, service_role;

-- Keep review logic aligned with the reservation helper. The preview-mode stop
-- remains in place: verified views and reward credits are still disabled.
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

  if p_decision = 'verified' then
    raise exception 'Campaign view verification and reward credits are disabled in preview mode';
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

    v_reserved := private.campaign_reserved_reward_amount(v_view.campaign_id);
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

commit;

notify pgrst, 'reload schema';

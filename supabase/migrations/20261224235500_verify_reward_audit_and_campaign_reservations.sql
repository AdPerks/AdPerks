-- Audit-chain verification and serialized, multi-campaign reservation snapshots.
-- This is a reviewable migration only; it is not applied to the hosted database.

begin;

-- Store the trusted JWT role claim with the database role as a fallback.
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
    coalesce(auth.jwt() ->> 'role', current_setting('role', true), 'unknown'),
    case when tg_op = 'UPDATE' then to_jsonb(old) else null end,
    to_jsonb(new)
  );
  return new;
end;
$function$;

revoke all on function private.capture_reward_ledger_audit() from public, anon, authenticated, service_role;

-- Return only identifiers and issue codes; never expose ledger snapshots here.
create or replace function private.verify_reward_ledger_audit()
returns table (ledger_id uuid, issue text)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if (auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Only an authorized AdPerks administrator can verify reward audit history';
  end if;

  return query
  with ordered_audit as (
    select
      a.ledger_id,
      a.audit_id,
      a.operation,
      a.old_entry,
      a.new_entry,
      lag(a.new_entry) over (
        partition by a.ledger_id order by a.audit_id
      ) as previous_entry,
      row_number() over (
        partition by a.ledger_id order by a.audit_id
      ) as entry_number
    from private.reward_ledger_audit as a
  ),
  latest_audit as (
    select distinct on (a.ledger_id)
      a.ledger_id,
      a.new_entry
    from private.reward_ledger_audit as a
    order by a.ledger_id, a.audit_id desc
  )
  select o.ledger_id, 'invalid_initial_snapshot'::text
    from ordered_audit as o
    where o.entry_number = 1
      and (o.operation <> 'INSERT' or o.old_entry is not null)
  union all
  select o.ledger_id, 'broken_snapshot_chain'::text
    from ordered_audit as o
    where o.entry_number > 1
      and o.old_entry is distinct from o.previous_entry
  union all
  select l.id, 'missing_audit_history'::text
    from public.reward_ledger as l
    left join latest_audit as a on a.ledger_id = l.id
    where a.ledger_id is null
  union all
  select a.ledger_id, 'latest_snapshot_mismatch'::text
    from latest_audit as a
    join public.reward_ledger as l on l.id = a.ledger_id
    where a.new_entry is distinct from to_jsonb(l)
  union all
  select a.ledger_id, 'orphaned_audit_history'::text
    from latest_audit as a
    left join public.reward_ledger as l on l.id = a.ledger_id
    where l.id is null;
end;
$function$;

revoke all on function private.verify_reward_ledger_audit() from public, anon;
grant execute on function private.verify_reward_ledger_audit() to authenticated;

-- Lock a campaign row before reading its ledger. All reward reservation writers
-- for a campaign must acquire this same row lock before inserting credits.
create or replace function private.campaign_reserved_reward_amount(p_campaign_id uuid)
returns numeric(14,2)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  reserved_total numeric(14,2);
  currency_mismatches bigint;
begin
  if p_campaign_id is null then
    raise exception 'Campaign ID is required for reservation reconciliation';
  end if;

  perform 1
    from public.campaigns as c
    where c.id = p_campaign_id
    for update;

  if not found then
    raise exception 'Campaign not found during reward reservation reconciliation';
  end if;

  select
    coalesce(sum(
      case
        when rl.entry_type = 'credit' then rl.amount
        when rl.entry_type = 'reversal' then -rl.amount
        else 0
      end
    ), 0),
    count(*) filter (where rl.id is not null and rl.currency is distinct from c.currency)
    into reserved_total, currency_mismatches
    from public.campaigns as c
    left join public.reward_ledger as rl
      on rl.campaign_id = c.id
      and rl.status in ('pending', 'available', 'paid')
      and rl.entry_type in ('credit', 'reversal')
    where c.id = p_campaign_id
    group by c.currency;

  if currency_mismatches > 0 then
    raise exception 'Campaign reward ledger contains a currency mismatch; manual reconciliation is required';
  end if;

  if reserved_total < 0 then
    raise exception 'Campaign reward ledger has reversals exceeding its credits; manual reconciliation is required';
  end if;

  return reserved_total;
end;
$function$;

revoke all on function private.campaign_reserved_reward_amount(uuid) from public, anon, authenticated, service_role;

-- Reconcile multiple campaigns under deterministic row-lock ordering to avoid
-- cross-campaign deadlocks when an administrator audits a portfolio.
create or replace function private.reconcile_campaign_reward_reservations(p_campaign_ids uuid[])
returns table (
  campaign_id uuid,
  reserved_amount numeric(14,2),
  member_pool numeric(14,2),
  remaining_amount numeric(14,2),
  issue text
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_campaign record;
  v_reserved numeric(14,2);
  v_currency_mismatches bigint;
  v_found integer := 0;
  v_requested integer;
begin
  if (auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Only an authorized AdPerks administrator can reconcile campaign reservations';
  end if;

  if p_campaign_ids is null or cardinality(p_campaign_ids) = 0 then
    raise exception 'At least one campaign ID is required';
  end if;

  select count(distinct ids.id)::integer
    into v_requested
    from unnest(p_campaign_ids) as ids(id);

  if v_requested <> cardinality(p_campaign_ids) then
    raise exception 'Duplicate campaign IDs are not allowed in a portfolio reconciliation';
  end if;

  for v_campaign in
    select c.id, c.member_pool, c.currency
      from public.campaigns as c
      where c.id = any(p_campaign_ids)
      order by c.id
      for update
  loop
    v_found := v_found + 1;

    select
      coalesce(sum(
        case
          when rl.entry_type = 'credit' then rl.amount
          when rl.entry_type = 'reversal' then -rl.amount
          else 0
        end
      ), 0),
      count(*) filter (where rl.currency is distinct from v_campaign.currency)
      into v_reserved, v_currency_mismatches
      from public.reward_ledger as rl
      where rl.campaign_id = v_campaign.id
        and rl.status in ('pending', 'available', 'paid')
        and rl.entry_type in ('credit', 'reversal');

    campaign_id := v_campaign.id;
    reserved_amount := v_reserved;
    member_pool := v_campaign.member_pool;
    remaining_amount := null;
    issue := null;

    if v_currency_mismatches > 0 then
      issue := 'currency_mismatch';
    elsif v_reserved < 0 then
      issue := 'negative_reservation';
    elsif v_reserved > v_campaign.member_pool then
      issue := 'reservation_exceeds_member_pool';
    else
      remaining_amount := v_campaign.member_pool - v_reserved;
    end if;

    return next;
  end loop;

  if v_found <> v_requested then
    raise exception 'One or more campaign IDs do not exist; no complete portfolio snapshot was produced';
  end if;
end;
$function$;

revoke all on function private.reconcile_campaign_reward_reservations(uuid[]) from public, anon;
grant execute on function private.reconcile_campaign_reward_reservations(uuid[]) to authenticated;

commit;

notify pgrst, 'reload schema';

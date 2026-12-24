-- Add a per-ledger SHA-256 hash chain to the append-only reward audit trail.
-- Uses PostgreSQL's built-in sha256(bytea); no extension or paid service is required.
-- This is tamper-evident, not tamper-proof against a database owner rewriting the
-- entire chain. Periodic external anchoring is required for independent assurance.

begin;

alter table private.reward_ledger_audit
  add column if not exists previous_hash text,
  add column if not exists entry_hash text;

create or replace function private.reward_ledger_audit_hash(
  p_audit_id bigint,
  p_ledger_id uuid,
  p_operation text,
  p_actor_user_id uuid,
  p_actor_role text,
  p_old_entry jsonb,
  p_new_entry jsonb,
  p_transaction_id bigint,
  p_created_at timestamptz,
  p_previous_hash text
)
returns text
language sql
immutable
set search_path = ''
as $function$
  select pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'audit_id', p_audit_id,
          'ledger_id', p_ledger_id,
          'operation', p_operation,
          'actor_user_id', p_actor_user_id,
          'actor_role', p_actor_role,
          'old_entry', p_old_entry,
          'new_entry', p_new_entry,
          'transaction_id', p_transaction_id,
          'created_at_epoch', extract(epoch from p_created_at),
          'previous_hash', p_previous_hash
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );
$function$;

revoke all on function private.reward_ledger_audit_hash(
  bigint, uuid, text, uuid, text, jsonb, jsonb, bigint, timestamptz, text
) from public, anon, authenticated, service_role;

-- Backfill in audit_id order, independently for each ledger. The existing
-- append-only trigger is disabled only for this migration-owned backfill.
alter table private.reward_ledger_audit
  disable trigger reward_ledger_audit_append_only;

with recursive ordered_audit as (
  select
    a.audit_id,
    a.ledger_id,
    a.operation,
    a.actor_user_id,
    a.actor_role,
    a.old_entry,
    a.new_entry,
    a.transaction_id,
    a.created_at,
    row_number() over (
      partition by a.ledger_id order by a.audit_id
    ) as ledger_position
  from private.reward_ledger_audit as a
),
hash_chain as (
  select
    o.audit_id,
    o.ledger_id,
    repeat('0', 64)::text as previous_hash,
    private.reward_ledger_audit_hash(
      o.audit_id, o.ledger_id, o.operation, o.actor_user_id, o.actor_role,
      o.old_entry, o.new_entry, o.transaction_id, o.created_at, repeat('0', 64)
    ) as entry_hash,
    o.ledger_position
  from ordered_audit as o
  where o.ledger_position = 1

  union all

  select
    o.audit_id,
    o.ledger_id,
    chain.entry_hash as previous_hash,
    private.reward_ledger_audit_hash(
      o.audit_id, o.ledger_id, o.operation, o.actor_user_id, o.actor_role,
      o.old_entry, o.new_entry, o.transaction_id, o.created_at, chain.entry_hash
    ) as entry_hash,
    o.ledger_position
  from hash_chain as chain
  join ordered_audit as o
    on o.ledger_id = chain.ledger_id
   and o.ledger_position = chain.ledger_position + 1
)
update private.reward_ledger_audit as a
  set previous_hash = chain.previous_hash,
      entry_hash = chain.entry_hash
  from hash_chain as chain
  where a.audit_id = chain.audit_id;

alter table private.reward_ledger_audit
  enable trigger reward_ledger_audit_append_only;

alter table private.reward_ledger_audit
  alter column previous_hash set not null,
  alter column previous_hash set default repeat('0', 64),
  alter column entry_hash set not null;

create or replace function private.chain_reward_ledger_audit_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_previous_hash text;
begin
  select a.entry_hash
    into v_previous_hash
    from private.reward_ledger_audit as a
    where a.ledger_id = new.ledger_id
    order by a.audit_id desc
    limit 1;

  new.previous_hash := coalesce(v_previous_hash, repeat('0', 64));
  new.entry_hash := private.reward_ledger_audit_hash(
    new.audit_id,
    new.ledger_id,
    new.operation,
    new.actor_user_id,
    new.actor_role,
    new.old_entry,
    new.new_entry,
    new.transaction_id,
    new.created_at,
    new.previous_hash
  );

  return new;
end;
$function$;

revoke all on function private.chain_reward_ledger_audit_insert() from public, anon, authenticated, service_role;

drop trigger if exists reward_ledger_audit_chain_insert on private.reward_ledger_audit;
create trigger reward_ledger_audit_chain_insert
before insert on private.reward_ledger_audit
for each row execute function private.chain_reward_ledger_audit_insert();

-- Extend the existing admin-only verifier with hash-chain checks while keeping
-- its output limited to ledger IDs and issue codes.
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
      a.*,
      lag(a.new_entry) over (
        partition by a.ledger_id order by a.audit_id
      ) as previous_entry,
      lag(a.entry_hash) over (
        partition by a.ledger_id order by a.audit_id
      ) as prior_entry_hash,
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
    where l.id is null
  union all
  select o.ledger_id, 'missing_or_malformed_hash'::text
    from ordered_audit as o
    where o.previous_hash is null
       or o.entry_hash is null
       or length(o.previous_hash) <> 64
       or length(o.entry_hash) <> 64
  union all
  select o.ledger_id, 'broken_hash_chain'::text
    from ordered_audit as o
    where o.previous_hash is distinct from coalesce(o.prior_entry_hash, repeat('0', 64))
  union all
  select o.ledger_id, 'invalid_entry_hash'::text
    from ordered_audit as o
    where o.entry_hash is distinct from private.reward_ledger_audit_hash(
      o.audit_id, o.ledger_id, o.operation, o.actor_user_id, o.actor_role,
      o.old_entry, o.new_entry, o.transaction_id, o.created_at, o.previous_hash
    );
end;
$function$;

revoke all on function private.verify_reward_ledger_audit() from public, anon;
grant execute on function private.verify_reward_ledger_audit() to authenticated;

comment on column private.reward_ledger_audit.previous_hash is
  'SHA-256 hash of the previous audit entry for this ledger, or 64 zeroes for the first entry.';
comment on column private.reward_ledger_audit.entry_hash is
  'SHA-256 hash of this immutable audit entry and its previous_hash.';

commit;

notify pgrst, 'reload schema';

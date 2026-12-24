-- Transaction-boundary audit rollback and subsequent committed recovery.
-- This script runs against the disposable PostgreSQL service only.

select set_config('request.jwt.claims', '{"app_metadata":{"role":"admin"}}', false);

-- The pre-hash fixture row has one insert event and one lifecycle update event.
-- Roll back a third event and prove neither the row nor its audit append survives.
begin;
update public.reward_ledger
  set status = 'paid'
  where id = '10000000-0000-4000-8000-000000000001';
rollback;

do $$
declare
  v_count integer;
  v_issues integer;
begin
  select count(*) into v_count
    from private.reward_ledger_audit
    where ledger_id = '10000000-0000-4000-8000-000000000001';
  if v_count <> 2 then
    raise exception 'Rolled-back update must leave exactly two audit events; found %', v_count;
  end if;

  if (select status from public.reward_ledger
      where id = '10000000-0000-4000-8000-000000000001') <> 'available' then
    raise exception 'Rolled-back ledger status mutation remained visible';
  end if;

  select count(*) into v_issues from private.verify_reward_ledger_audit();
  if v_issues <> 0 then
    raise exception 'Audit chain should remain valid after rollback; verifier issues %', v_issues;
  end if;
end
$$;

-- A later committed update must append normally and continue the same chain.
update public.reward_ledger
  set status = 'reversed'
  where id = '10000000-0000-4000-8000-000000000001';

do $$
declare
  v_count integer;
  v_issues integer;
  v_previous_hash text;
  v_prior_hash text;
begin
  select count(*) into v_count
    from private.reward_ledger_audit
    where ledger_id = '10000000-0000-4000-8000-000000000001';
  if v_count <> 3 then
    raise exception 'Committed recovery should append exactly one event; found %', v_count;
  end if;

  select previous_hash into v_previous_hash
    from private.reward_ledger_audit
    where ledger_id = '10000000-0000-4000-8000-000000000001'
    order by audit_id desc limit 1;

  select entry_hash into v_prior_hash
    from private.reward_ledger_audit
    where ledger_id = '10000000-0000-4000-8000-000000000001'
    order by audit_id desc offset 1 limit 1;

  if v_previous_hash is distinct from v_prior_hash then
    raise exception 'Recovery event did not link to the last committed audit hash';
  end if;

  if exists (
    select 1
    from private.reward_ledger_audit a
    where a.ledger_id = '10000000-0000-4000-8000-000000000001'
      and a.entry_hash is distinct from private.reward_ledger_audit_hash(
        a.audit_id, a.ledger_id, a.operation, a.actor_user_id, a.actor_role,
        a.old_entry, a.new_entry, a.transaction_id, a.created_at, a.previous_hash
      )
  ) then
    raise exception 'Recovered chain contains an invalid SHA-256 entry hash';
  end if;

  select count(*) into v_issues from private.verify_reward_ledger_audit();
  if v_issues <> 0 then
    raise exception 'Committed recovery should leave a valid audit chain; verifier issues %', v_issues;
  end if;
end
$$;

do $$ begin
  raise notice 'PASS: rolled-back audit event leaves no gap; next committed event continues the SHA-256 chain';
end $$;

-- Assertions run against the actual PostgreSQL migration output.
do $$
declare
  v_ledger_id uuid := '10000000-0000-4000-8000-000000000001';
  v_campaign_id uuid := '20000000-0000-4000-8000-000000000001';
  v_rows integer;
  v_issues integer;
  v_first_hash text;
  v_second_previous text;
begin
  select count(*) into v_rows
    from private.reward_ledger_audit
    where ledger_id = v_ledger_id;
  if v_rows <> 1 then
    raise exception 'Expected one pre-migration audit row after hash backfill, found %', v_rows;
  end if;

  if exists (
    select 1 from private.reward_ledger_audit
    where ledger_id = v_ledger_id
      and (length(previous_hash) <> 64 or length(entry_hash) <> 64)
  ) then
    raise exception 'Backfilled hash values must be 64-character SHA-256 hex strings';
  end if;

  if exists (
    select 1 from private.reward_ledger_audit
    where ledger_id = v_ledger_id
      and previous_hash <> repeat('0', 64)
  ) then
    raise exception 'First backfilled audit row must use the per-ledger genesis hash';
  end if;

  update public.reward_ledger
    set status = 'available'
    where id = v_ledger_id;

  select count(*) into v_rows
    from private.reward_ledger_audit
    where ledger_id = v_ledger_id;
  if v_rows <> 2 then
    raise exception 'Expected second audit row from update trigger, found %', v_rows;
  end if;

  select entry_hash into v_first_hash
    from private.reward_ledger_audit
    where ledger_id = v_ledger_id
    order by audit_id
    limit 1;
  select previous_hash into v_second_previous
    from private.reward_ledger_audit
    where ledger_id = v_ledger_id
    order by audit_id desc
    limit 1;
  if v_second_previous is distinct from v_first_hash then
    raise exception 'New audit row did not link to the prior SHA-256 hash';
  end if;

  if exists (
    select 1
    from private.reward_ledger_audit a
    where a.ledger_id = v_ledger_id
      and a.entry_hash is distinct from private.reward_ledger_audit_hash(
        a.audit_id, a.ledger_id, a.operation, a.actor_user_id, a.actor_role,
        a.old_entry, a.new_entry, a.transaction_id, a.created_at, a.previous_hash
      )
  ) then
    raise exception 'Stored entry hash does not match the actual PostgreSQL SHA-256 function';
  end if;

  perform set_config('request.jwt.claims', '{"app_metadata":{"role":"admin"}}', false);
  select count(*) into v_issues from private.verify_reward_ledger_audit();
  if v_issues <> 0 then
    raise exception 'Clean audit history unexpectedly produced % verifier issues', v_issues;
  end if;

  -- A failed transaction must roll back both the ledger mutation and its
  -- audit append. A later committed mutation must recover the chain normally.
  begin;
    update public.reward_ledger
      set status = 'paid'
      where id = v_ledger_id;
  rollback;

  select count(*) into v_rows
    from private.reward_ledger_audit
    where ledger_id = v_ledger_id;
  if v_rows <> 2 then
    raise exception 'Rolled-back status update left an audit event; expected 2, found %', v_rows;
  end if;

  select count(*) into v_issues from private.verify_reward_ledger_audit();
  if v_issues <> 0 then
    raise exception 'Audit chain did not remain valid after rollback; verifier issues %', v_issues;
  end if;

  update public.reward_ledger
    set status = 'reversed'
    where id = v_ledger_id;

  select count(*) into v_rows
    from private.reward_ledger_audit
    where ledger_id = v_ledger_id;
  if v_rows <> 3 then
    raise exception 'Committed recovery update should append exactly one audit event; found %', v_rows;
  end if;

  select count(*) into v_issues from private.verify_reward_ledger_audit();
  if v_issues <> 0 then
    raise exception 'Committed recovery did not restore a valid audit chain; verifier issues %', v_issues;
  end if;

  if exists (
    select 1
    from private.reward_ledger_audit a
    where a.ledger_id = v_ledger_id
      and a.entry_hash is distinct from private.reward_ledger_audit_hash(
        a.audit_id, a.ledger_id, a.operation, a.actor_user_id, a.actor_role,
        a.old_entry, a.new_entry, a.transaction_id, a.created_at, a.previous_hash
      )
  ) then
    raise exception 'Recovered audit chain contains an invalid SHA-256 entry hash';
  end if;

  -- Simulate a privileged single-row edit to prove the verifier detects it.
  alter table private.reward_ledger_audit disable trigger reward_ledger_audit_append_only;
  update private.reward_ledger_audit
    set new_entry = jsonb_set(new_entry, '{status}', '"tampered"'::jsonb)
    where ledger_id = v_ledger_id
      and audit_id = (
        select min(audit_id) from private.reward_ledger_audit where ledger_id = v_ledger_id
      );
  alter table private.reward_ledger_audit enable trigger reward_ledger_audit_append_only;

  select count(*) into v_issues
    from private.verify_reward_ledger_audit()
    where issue = 'invalid_entry_hash';
  if v_issues = 0 then
    raise exception 'Verifier failed to detect tampered audit snapshot';
  end if;

  -- Restore this disposable fixture's first event, then break the next link.
  alter table private.reward_ledger_audit disable trigger reward_ledger_audit_append_only;
  update private.reward_ledger_audit a
    set new_entry = l.snapshot
    from (
      select to_jsonb(rl) as snapshot
      from public.reward_ledger rl
      where rl.id = v_ledger_id
    ) l
    where a.ledger_id = v_ledger_id
      and a.audit_id = (
        select min(audit_id) from private.reward_ledger_audit where ledger_id = v_ledger_id
      );
  update private.reward_ledger_audit
    set previous_hash = repeat('0', 64)
    where ledger_id = v_ledger_id
      and audit_id = (
        select max(audit_id) from private.reward_ledger_audit where ledger_id = v_ledger_id
      );
  alter table private.reward_ledger_audit enable trigger reward_ledger_audit_append_only;

  select count(*) into v_issues
    from private.verify_reward_ledger_audit()
    where issue = 'broken_hash_chain';
  if v_issues = 0 then
    raise exception 'Verifier failed to detect a broken hash-chain link';
  end if;
end
$$;

-- Isolated campaign used by the separate-session concurrency test.
insert into public.campaigns (id, member_pool, reward_per_view, currency, status)
values ('20000000-0000-4000-8000-000000000002', 100.00, 60.00, 'PHP', 'active');

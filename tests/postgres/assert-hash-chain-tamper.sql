-- Privileged tamper simulation against the disposable PostgreSQL fixture.
-- The verifier must detect both snapshot corruption and a broken chain link.
select set_config('request.jwt.claims', '{"app_metadata":{"role":"admin"}}', false);

do $audit$
declare
  v_ledger_id uuid := '10000000-0000-4000-8000-000000000001';
  v_issues integer;
begin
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
$audit$;

do $done$ begin
  raise notice 'PASS: audit verifier detects tampered snapshots and broken SHA-256 links';
end $done$;

-- Real PostgreSQL lifecycle, append-only, reversal, currency, and portfolio checks.
-- Runs only in the disposable GitHub Actions service database.

insert into public.campaigns (id, member_pool, reward_per_view, currency, status)
values
  ('20000000-0000-4000-8000-000000000003', 100.00, 10.00, 'PHP', 'active'),
  ('20000000-0000-4000-8000-000000000004', 100.00, 10.00, 'PHP', 'active');

-- Pending -> available is an allowed lifecycle transition.
insert into public.reward_ledger (
  id, user_id, campaign_id, entry_type, amount, currency, status
) values (
  '10000000-0000-4000-8000-000000000003',
  '30000000-0000-4000-8000-000000000003',
  '20000000-0000-4000-8000-000000000003',
  'credit', 20.00, 'PHP', 'pending'
);
update public.reward_ledger
  set status = 'available'
  where id = '10000000-0000-4000-8000-000000000003';

do $$
declare
  v_failed boolean := false;
  v_reserved numeric(14,2);
  v_count integer;
begin
  -- Financial facts must not be editable after insertion.
  begin
    update public.reward_ledger set amount = 19.00
      where id = '10000000-0000-4000-8000-000000000003';
  exception when others then
    v_failed := true;
  end;
  if not v_failed then raise exception 'Ledger amount mutation was not rejected'; end if;

  -- available -> pending is not an allowed state transition.
  v_failed := false;
  begin
    update public.reward_ledger set status = 'pending'
      where id = '10000000-0000-4000-8000-000000000003';
  exception when others then
    v_failed := true;
  end;
  if not v_failed then raise exception 'Invalid available -> pending transition was not rejected'; end if;

  -- A compensating reversal reduces the reservation, but cannot over-reverse it.
  insert into public.reward_ledger (
    user_id, campaign_id, entry_type, amount, currency, status,
    reversal_of_ledger_id, idempotency_key
  ) values (
    '30000000-0000-4000-8000-000000000003',
    '20000000-0000-4000-8000-000000000003',
    'reversal', 5.00, 'PHP', 'available',
    '10000000-0000-4000-8000-000000000003', 'lifecycle-reversal-5'
  );
  v_reserved := private.campaign_reserved_reward_amount(
    '20000000-0000-4000-8000-000000000003'
  );
  if v_reserved <> 15.00 then
    raise exception 'Expected net reservation 15.00 after reversal, got %', v_reserved;
  end if;

  v_failed := false;
  begin
    insert into public.reward_ledger (
      user_id, campaign_id, entry_type, amount, currency, status,
      reversal_of_ledger_id, idempotency_key
    ) values (
      '30000000-0000-4000-8000-000000000003',
      '20000000-0000-4000-8000-000000000003',
      'reversal', 16.00, 'PHP', 'available',
      '10000000-0000-4000-8000-000000000003', 'lifecycle-over-reversal'
    );
  exception when others then
    v_failed := true;
  end;
  if not v_failed then raise exception 'Over-reversal was not rejected'; end if;

  -- Currency must match the campaign currency.
  v_failed := false;
  begin
    insert into public.reward_ledger (
      user_id, campaign_id, entry_type, amount, currency, status
    ) values (
      '30000000-0000-4000-8000-000000000006',
      '20000000-0000-4000-8000-000000000003',
      'credit', 1.00, 'USD', 'pending'
    );
  exception when others then
    v_failed := true;
  end;
  if not v_failed then raise exception 'Campaign currency mismatch was not rejected'; end if;

  -- Ledger rows cannot be deleted; reversals must be appended instead.
  v_failed := false;
  begin
    delete from public.reward_ledger
      where id = '10000000-0000-4000-8000-000000000003';
  exception when others then
    v_failed := true;
  end;
  if not v_failed then raise exception 'Reward-ledger DELETE was not rejected'; end if;

  -- Audit rows are append-only.
  v_failed := false;
  begin
    update private.reward_ledger_audit
      set actor_role = 'tampered'
      where ledger_id = '10000000-0000-4000-8000-000000000003';
  exception when others then
    v_failed := true;
  end;
  if not v_failed then raise exception 'Audit UPDATE was not rejected'; end if;

  v_failed := false;
  begin
    delete from private.reward_ledger_audit
      where ledger_id = '10000000-0000-4000-8000-000000000003';
  exception when others then
    v_failed := true;
  end;
  if not v_failed then raise exception 'Audit DELETE was not rejected'; end if;

  -- A second campaign provides an independent portfolio row.
  insert into public.reward_ledger (
    user_id, campaign_id, entry_type, amount, currency, status
  ) values (
    '30000000-0000-4000-8000-000000000007',
    '20000000-0000-4000-8000-000000000004',
    'credit', 30.00, 'PHP', 'pending'
  );

  perform set_config('request.jwt.claims', '{"app_metadata":{"role":"admin"}}', false);
  select count(*) into v_count
    from private.reconcile_campaign_reward_reservations(array[
      '20000000-0000-4000-8000-000000000003'::uuid,
      '20000000-0000-4000-8000-000000000004'::uuid
    ]) r
    where r.issue is null
      and (
        (r.campaign_id = '20000000-0000-4000-8000-000000000003' and r.reserved_amount = 15.00 and r.remaining_amount = 85.00)
        or
        (r.campaign_id = '20000000-0000-4000-8000-000000000004' and r.reserved_amount = 30.00 and r.remaining_amount = 70.00)
      );
  if v_count <> 2 then
    raise exception 'Multi-campaign reconciliation returned incorrect totals; matched rows %', v_count;
  end if;

  -- Duplicate IDs and missing campaigns must fail rather than return a partial snapshot.
  v_failed := false;
  begin
    perform * from private.reconcile_campaign_reward_reservations(array[
      '20000000-0000-4000-8000-000000000003'::uuid,
      '20000000-0000-4000-8000-000000000003'::uuid
    ]);
  exception when others then
    v_failed := true;
  end;
  if not v_failed then raise exception 'Duplicate campaign IDs were not rejected'; end if;

  v_failed := false;
  begin
    perform * from private.reconcile_campaign_reward_reservations(array[
      '20000000-0000-4000-8000-000000000003'::uuid,
      '29999999-0000-4000-8000-000000000099'::uuid
    ]);
  exception when others then
    v_failed := true;
  end;
  if not v_failed then raise exception 'Missing campaign ID did not reject the incomplete portfolio'; end if;

  -- A pool cannot be reduced below committed reservations, but the exact
  -- reserved boundary remains valid and the pool may subsequently be restored.
  v_failed := false;
  begin
    update public.campaigns set member_pool = 14.00
      where id = '20000000-0000-4000-8000-000000000003';
  exception when others then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'Campaign member pool was reduced below its 15.00 committed reservation';
  end if;

  update public.campaigns set member_pool = 15.00
    where id = '20000000-0000-4000-8000-000000000003';
  update public.campaigns set member_pool = 100.00
    where id = '20000000-0000-4000-8000-000000000003';
end
$$;

-- Campaign lifecycle transitions are enforced by the real PostgreSQL trigger.
do $$
declare
  v_failed boolean := false;
begin
  update public.campaigns
    set status = 'paused'
    where id = '20000000-0000-4000-8000-000000000003'
      and status = 'active';
  if not found then
    raise exception 'Active campaign did not transition to paused';
  end if;

  update public.campaigns
    set status = 'completed'
    where id = '20000000-0000-4000-8000-000000000003'
      and status = 'paused';
  if not found then
    raise exception 'Paused campaign did not transition to completed';
  end if;

  begin
    update public.campaigns
      set status = 'active'
      where id = '20000000-0000-4000-8000-000000000003';
  exception when others then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'Terminal completed campaign was allowed to reactivate';
  end if;

  update public.campaigns
    set status = 'paused'
    where id = '20000000-0000-4000-8000-000000000004'
      and status = 'active';
  if not found then
    raise exception 'Second active campaign did not transition to paused';
  end if;

  update public.campaigns
    set status = 'cancelled'
    where id = '20000000-0000-4000-8000-000000000004'
      and status = 'paused';
  if not found then
    raise exception 'Paused campaign did not transition to cancelled';
  end if;

  insert into public.campaigns (id, member_pool, reward_per_view, currency, status)
  values ('20000000-0000-4000-8000-000000000005', 100.00, 10.00, 'PHP', 'draft');

  update public.campaigns
    set status = 'cancelled'
    where id = '20000000-0000-4000-8000-000000000005';
  if not found then
    raise exception 'Draft campaign could not be cancelled';
  end if;

  v_failed := false;
  begin
    update public.campaigns
      set status = 'active'
      where id = '20000000-0000-4000-8000-000000000005';
  exception when others then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'Cancelled draft campaign was allowed to activate';
  end if;
end
$$;

do $$
declare
  v_issues integer;
begin
  select count(*) into v_issues
    from private.verify_reward_ledger_audit();
  if v_issues <> 0 then
    raise exception 'Expected clean audit after lifecycle tests, verifier reported % issues', v_issues;
  end if;
end
$$;

do $$ begin
  raise notice 'PASS: lifecycle transitions, immutable facts, append-only audit, reversals, currency guard, and portfolio reconciliation';
end $$;

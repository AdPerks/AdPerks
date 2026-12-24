-- Source-linked idempotency, partial reversal, and transaction rollback invariants.
-- Executed only against the disposable GitHub Actions PostgreSQL service.

insert into public.reward_ledger (
  id, user_id, campaign_id, entry_type, amount, currency, status
) values (
  '10000000-0000-4000-8000-000000000005',
  '30000000-0000-4000-8000-000000000008',
  '20000000-0000-4000-8000-000000000003',
  'credit', 50.00, 'PHP', 'available'
);

-- First partial reversal.
insert into public.reward_ledger (
  user_id, campaign_id, entry_type, amount, currency, status,
  reversal_of_ledger_id, idempotency_key
) values (
  '30000000-0000-4000-8000-000000000008',
  '20000000-0000-4000-8000-000000000003',
  'reversal', 10.00, 'PHP', 'available',
  '10000000-0000-4000-8000-000000000005', 'refund-request-001'
);

-- An exact retry with the same key is a no-op.
insert into public.reward_ledger (
  user_id, campaign_id, entry_type, amount, currency, status,
  reversal_of_ledger_id, idempotency_key
) values (
  '30000000-0000-4000-8000-000000000008',
  '20000000-0000-4000-8000-000000000003',
  'reversal', 10.00, 'PHP', 'available',
  '10000000-0000-4000-8000-000000000005', 'refund-request-001'
);

-- Reusing the same key with a different amount must fail closed.
do $conflict$
declare
  v_failed boolean := false;
begin
  begin
    insert into public.reward_ledger (
      user_id, campaign_id, entry_type, amount, currency, status,
      reversal_of_ledger_id, idempotency_key
    ) values (
      '30000000-0000-4000-8000-000000000008',
      '20000000-0000-4000-8000-000000000003',
      'reversal', 9.00, 'PHP', 'available',
      '10000000-0000-4000-8000-000000000005', 'refund-request-001'
    );
  exception when others then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'Reusing a reversal idempotency key with a different amount was not rejected';
  end if;
end
$conflict$;

-- A second, distinct partial reversal is valid.
insert into public.reward_ledger (
  user_id, campaign_id, entry_type, amount, currency, status,
  reversal_of_ledger_id, idempotency_key
) values (
  '30000000-0000-4000-8000-000000000008',
  '20000000-0000-4000-8000-000000000003',
  'reversal', 15.00, 'PHP', 'available',
  '10000000-0000-4000-8000-000000000005', 'refund-request-002'
);

do $$
declare
  v_count integer;
  v_total numeric(14,2);
  v_failed boolean := false;
begin
  select count(*), coalesce(sum(amount), 0)
    into v_count, v_total
    from public.reward_ledger
    where entry_type = 'reversal'
      and reversal_of_ledger_id = '10000000-0000-4000-8000-000000000005';
  if v_count <> 2 or v_total <> 25.00 then
    raise exception 'Expected two distinct partial reversals totaling 25.00; got count %, total %', v_count, v_total;
  end if;

  -- A further reversal that exceeds the source credit must fail, regardless
  -- of unused budget elsewhere in the campaign.
  begin
    insert into public.reward_ledger (
      user_id, campaign_id, entry_type, amount, currency, status,
      reversal_of_ledger_id, idempotency_key
    ) values (
      '30000000-0000-4000-8000-000000000008',
      '20000000-0000-4000-8000-000000000003',
      'reversal', 26.00, 'PHP', 'available',
      '10000000-0000-4000-8000-000000000005', 'refund-request-003'
    );
  exception when others then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'Per-credit over-reversal was not rejected';
  end if;

  -- Cross-user attribution is forbidden.
  v_failed := false;
  begin
    insert into public.reward_ledger (
      user_id, campaign_id, entry_type, amount, currency, status,
      reversal_of_ledger_id, idempotency_key
    ) values (
      '30000000-0000-4000-8000-000000000099',
      '20000000-0000-4000-8000-000000000003',
      'reversal', 1.00, 'PHP', 'available',
      '10000000-0000-4000-8000-000000000005', 'wrong-user'
    );
  exception when others then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'Cross-user reversal was not rejected';
  end if;

  -- A reversal's source reference and idempotency key cannot be rewritten.
  v_failed := false;
  begin
    update public.reward_ledger
      set idempotency_key = 'rewritten-key'
      where entry_type = 'reversal'
        and reversal_of_ledger_id = '10000000-0000-4000-8000-000000000005'
        and idempotency_key = 'refund-request-001';
  exception when others then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'Reversal idempotency key mutation was not rejected';
  end if;
end
$$;

-- Insert a credit and a reversal in one transaction, then roll both back.
-- Their audit records must roll back with them.
begin;
insert into public.reward_ledger (
  id, user_id, campaign_id, entry_type, amount, currency, status
) values (
  '10000000-0000-4000-8000-000000000006',
  '30000000-0000-4000-8000-000000000009',
  '20000000-0000-4000-8000-000000000004',
  'credit', 12.00, 'PHP', 'available'
);
insert into public.reward_ledger (
  user_id, campaign_id, entry_type, amount, currency, status,
  reversal_of_ledger_id, idempotency_key
) values (
  '30000000-0000-4000-8000-000000000009',
  '20000000-0000-4000-8000-000000000004',
  'reversal', 3.00, 'PHP', 'available',
  '10000000-0000-4000-8000-000000000006', 'rollback-reversal'
);
rollback;

do $$
declare
  v_count integer;
  v_reserved numeric(14,2);
begin
  select count(*) into v_count
    from public.reward_ledger
    where id = '10000000-0000-4000-8000-000000000006'
       or reversal_of_ledger_id = '10000000-0000-4000-8000-000000000006';
  if v_count <> 0 then
    raise exception 'Rolled-back credit or reversal remained in the ledger';
  end if;

  select count(*) into v_count
    from private.reward_ledger_audit
    where ledger_id = '10000000-0000-4000-8000-000000000006';
  if v_count <> 0 then
    raise exception 'Rolled-back ledger audit records were not rolled back';
  end if;

  v_reserved := private.campaign_reserved_reward_amount(
    '20000000-0000-4000-8000-000000000004'
  );
  if v_reserved <> 30.00 then
    raise exception 'Rollback changed campaign reservation total; expected 30.00, got %', v_reserved;
  end if;
end
$$;

do $$ begin
  raise notice 'PASS: reversal idempotency, partial reversal limits, source attribution, immutable keys, and atomic rollback';
end $$;

-- Enforce campaign budget reservations for every reward-ledger insert.
-- The campaign row is the serialization point for concurrent credit writers.

begin;

create or replace function private.guard_reward_ledger_reservation_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_member_pool numeric(14,2);
  v_currency char(3);
  v_reserved numeric(14,2);
begin
  select c.member_pool, c.currency
    into v_member_pool, v_currency
    from public.campaigns as c
    where c.id = new.campaign_id
    for update;

  if not found then
    raise exception 'Campaign not found while reserving a reward-ledger entry';
  end if;

  if new.currency is distinct from v_currency then
    raise exception 'Reward-ledger currency must match its campaign currency';
  end if;

  if new.status in ('pending', 'available', 'paid')
    and new.entry_type in ('credit', 'reversal') then
    v_reserved := private.campaign_reserved_reward_amount(new.campaign_id);

    if new.entry_type = 'credit' and v_reserved + new.amount > v_member_pool then
      raise exception 'Reward-ledger credit exceeds the campaign member pool';
    end if;

    if new.entry_type = 'reversal' and v_reserved - new.amount < 0 then
      raise exception 'Reward-ledger reversal exceeds the campaign reserved balance';
    end if;
  end if;

  return new;
end;
$function$;

revoke all on function private.guard_reward_ledger_reservation_insert() from public, anon, authenticated, service_role;

drop trigger if exists reward_ledger_guard_reservation_insert on public.reward_ledger;
create trigger reward_ledger_guard_reservation_insert
before insert on public.reward_ledger
for each row execute function private.guard_reward_ledger_reservation_insert();

comment on trigger reward_ledger_guard_reservation_insert on public.reward_ledger is
  'Serializes reward-ledger inserts by campaign and prevents over-reservation under concurrent writers.';

commit;

-- Prevent campaign funding/pool reductions from undercutting committed rewards.
-- Reward inserts already lock the campaign row before checking available pool;
-- this trigger uses the same row as the serialization point for pool reductions.
-- This is a database invariant only: it does not confirm sponsor funding or activate campaigns.

begin;

create or replace function private.guard_campaign_member_pool_reservation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_reserved numeric(14,2);
begin
  if new.member_pool is not distinct from old.member_pool then
    return new;
  end if;

  v_reserved := private.campaign_reserved_reward_amount(old.id);

  if new.member_pool < v_reserved then
    raise exception
      'Campaign member pool (%) cannot be reduced below committed reward reservations (%)',
      new.member_pool, v_reserved;
  end if;

  return new;
end;
$function$;

revoke all on function private.guard_campaign_member_pool_reservation()
  from public, anon, authenticated, service_role;

drop trigger if exists campaigns_guard_member_pool_reservation on public.campaigns;
create trigger campaigns_guard_member_pool_reservation
before update of member_pool on public.campaigns
for each row
execute function private.guard_campaign_member_pool_reservation();

comment on function private.guard_campaign_member_pool_reservation() is
  'Prevents campaign member-pool reductions below pending, available, and paid reward reservations; shares campaign-row serialization with reward inserts.';

commit;

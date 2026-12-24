-- Enforce one-way campaign lifecycle transitions at the database boundary.
-- This does not activate campaigns, change existing rows, or alter funding/reward records.
begin;

create or replace function public.guard_campaign_lifecycle_transition()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if old.status is not distinct from new.status then
    return new;
  end if;

  if old.status = 'draft' and new.status = 'cancelled' then
    return new;
  end if;

  if old.status = 'active' and new.status in ('paused', 'completed') then
    return new;
  end if;

  if old.status = 'paused' and new.status in ('completed', 'cancelled') then
    return new;
  end if;

  raise exception 'Campaign status transition from % to % is not allowed',
    old.status, new.status;
end;
$function$;

revoke all on function public.guard_campaign_lifecycle_transition()
  from public, anon, authenticated, service_role;

drop trigger if exists campaigns_guard_lifecycle_transition on public.campaigns;
create trigger campaigns_guard_lifecycle_transition
  before update of status on public.campaigns
  for each row
  execute function public.guard_campaign_lifecycle_transition();

comment on function public.guard_campaign_lifecycle_transition() is
  'Enforces draft-to-cancelled, active-to-paused/completed, and paused-to-completed/cancelled transitions. Terminal campaign states cannot be reopened.';

commit;

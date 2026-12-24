-- AdPerks sponsor activity trigger security hardening
-- Safe to run after sponsor_application_activity.sql; no data is deleted.
-- Replaces the trigger function in place with an empty search_path so all
-- database objects are resolved explicitly and cannot be shadowed.

begin;

create or replace function public.log_sponsor_application_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.sponsor_application_activity
      (application_id, event_type, old_status, new_status, actor_id)
    values (new.id, 'submitted', null, new.status, auth.uid());
    return new;
  end if;

  if new.status is distinct from old.status then
    insert into public.sponsor_application_activity
      (application_id, event_type, old_status, new_status, actor_id)
    values (new.id, 'status_changed', old.status, new.status, auth.uid());
  end if;
  return new;
end;
$$;

revoke all on function public.log_sponsor_application_activity()
  from public, anon, authenticated;

commit;

notify pgrst, 'reload schema';

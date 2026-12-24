-- AdPerks sponsor application activity history
-- Run once in Supabase SQL Editor after sponsor_applications.sql.
create table if not exists public.sponsor_application_activity (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.sponsor_applications(id) on delete cascade,
  event_type text not null check (event_type in ('submitted','status_changed')),
  old_status text,
  new_status text not null,
  actor_id uuid,
  occurred_at timestamptz not null default now()
);

create index if not exists sponsor_application_activity_application_time_idx
  on public.sponsor_application_activity (application_id, occurred_at desc);

alter table public.sponsor_application_activity enable row level security;
revoke all on public.sponsor_application_activity from anon, authenticated;
grant select on public.sponsor_application_activity to authenticated;

drop policy if exists "Admins can view sponsor application activity" on public.sponsor_application_activity;
create policy "Admins can view sponsor application activity"
  on public.sponsor_application_activity for select to authenticated
  using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

create or replace function public.log_sponsor_application_activity()
returns trigger
language plpgsql
security definer
set search_path = public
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

drop trigger if exists sponsor_application_activity_after_insert on public.sponsor_applications;
create trigger sponsor_application_activity_after_insert
  after insert on public.sponsor_applications
  for each row execute function public.log_sponsor_application_activity();

drop trigger if exists sponsor_application_activity_after_update on public.sponsor_applications;
create trigger sponsor_application_activity_after_update
  after update of status on public.sponsor_applications
  for each row execute function public.log_sponsor_application_activity();

-- Backfill current applications as submitted so existing records appear in history.
insert into public.sponsor_application_activity
  (application_id, event_type, old_status, new_status, occurred_at)
select sa.id, 'submitted', null, sa.status, sa.created_at
from public.sponsor_applications sa
where not exists (
  select 1 from public.sponsor_application_activity a
  where a.application_id = sa.id and a.event_type = 'submitted'
);

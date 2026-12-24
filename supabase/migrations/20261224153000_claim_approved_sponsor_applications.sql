-- Secure claim flow for approved sponsor applications.
-- Only a signed-in user with a confirmed email matching an approved application can claim it.
-- The public client cannot directly create sponsor ownership records.

alter table public.sponsors
  add column if not exists sponsor_application_id uuid
  references public.sponsor_applications(id) on delete restrict;

create unique index if not exists sponsors_sponsor_application_id_key
  on public.sponsors (sponsor_application_id)
  where sponsor_application_id is not null;

drop policy if exists "Sponsors create own records" on public.sponsors;
revoke insert on table public.sponsors from anon, authenticated;

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.claim_my_approved_sponsor_applications()
returns table (sponsor_id uuid, business_name text)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_email text;
  v_email_confirmed_at timestamptz;
  v_application record;
  v_sponsor_id uuid;
begin
  if v_user_id is null then
    raise exception 'Sign in before claiming a sponsor application';
  end if;

  select u.email, u.email_confirmed_at
    into v_email, v_email_confirmed_at
    from auth.users as u
    where u.id = v_user_id;

  if v_email is null or v_email_confirmed_at is null then
    raise exception 'Confirm your account email before claiming a sponsor application';
  end if;

  for v_application in
    select a.id, a.business_name
      from public.sponsor_applications as a
      where a.status = 'approved'
        and lower(btrim(a.email)) = lower(btrim(v_email))
      order by a.created_at asc
      for update
  loop
    v_sponsor_id := null;

    insert into public.sponsors (owner_id, business_name, sponsor_application_id)
      values (v_user_id, v_application.business_name, v_application.id)
      on conflict (sponsor_application_id) where sponsor_application_id is not null
      do nothing
      returning id into v_sponsor_id;

    if v_sponsor_id is null then
      select s.id into v_sponsor_id
        from public.sponsors as s
        where s.sponsor_application_id = v_application.id
          and s.owner_id = v_user_id;
    end if;

    if v_sponsor_id is not null then
      sponsor_id := v_sponsor_id;
      business_name := v_application.business_name;
      return next;
    end if;
  end loop;
end;
$function$;

revoke all on function private.claim_my_approved_sponsor_applications() from public, anon;
grant execute on function private.claim_my_approved_sponsor_applications() to authenticated;

-- Expose only a SECURITY INVOKER RPC wrapper. The privileged implementation
-- remains in the non-exposed private schema.
create or replace function public.claim_my_approved_sponsor_applications()
returns table (sponsor_id uuid, business_name text)
language sql
security invoker
set search_path = ''
as $function$
  select * from private.claim_my_approved_sponsor_applications();
$function$;

revoke all on function public.claim_my_approved_sponsor_applications() from public, anon;
grant execute on function public.claim_my_approved_sponsor_applications() to authenticated;

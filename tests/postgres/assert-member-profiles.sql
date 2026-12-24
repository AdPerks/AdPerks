-- Verify the member profile upsert flow and row ownership in isolated PostgreSQL.
insert into auth.users (id, email) values
  ('30000000-0000-4000-8000-000000000201', 'member-one@example.test'),
  ('30000000-0000-4000-8000-000000000202', 'member-two@example.test')
on conflict (id) do nothing;

begin;
select set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000201', true);
set local role authenticated;

insert into public.member_profiles (user_id, display_name)
values ('30000000-0000-4000-8000-000000000201', 'Member One')
on conflict (user_id) do update
set display_name = excluded.display_name, updated_at = now();

update public.member_profiles
set display_name = 'Member One Updated', updated_at = now()
where user_id = auth.uid();

do $$
declare
  own_count integer;
  own_name text;
begin
  select count(*), max(display_name)
    into own_count, own_name
    from public.member_profiles;
  if own_count <> 1 or own_name <> 'Member One Updated' then
    raise exception 'Member profile read/update flow failed: count %, name %', own_count, own_name;
  end if;

  begin
    insert into public.member_profiles (user_id, display_name)
    values ('30000000-0000-4000-8000-000000000202', 'Other Member');
    raise exception 'Cross-account profile insert unexpectedly succeeded';
  exception
    when insufficient_privilege then null;
  end;
end
$$;
reset role;
commit;

do $$
begin
  raise notice 'PASS: member profile insert/upsert/update works for the signed-in owner; cross-account profile writes are denied';
end
$$;

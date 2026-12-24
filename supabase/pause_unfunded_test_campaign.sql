-- AdPerks: pause the known unfunded test campaign without deleting its history.
-- Safe guard: only targets the single active "Test" campaign with a PHP 5,000 budget
-- and no confirmed sponsor funding. Aborts if the target is ambiguous or changed.

begin;

do $$
declare
  target_id uuid;
  candidate_count integer;
begin
  select count(*)
    into candidate_count
    from public.campaigns as c
   where c.title = 'Test'
     and c.status = 'active'
     and c.sponsor_budget = 5000
     and not exists (
       select 1
         from public.sponsor_funding as sf
        where sf.campaign_id = c.id
          and sf.status = 'confirmed'
     );

  if candidate_count = 1 then
    select c.id
      into target_id
      from public.campaigns as c
     where c.title = 'Test'
       and c.status = 'active'
       and c.sponsor_budget = 5000
       and not exists (
         select 1
           from public.sponsor_funding as sf
          where sf.campaign_id = c.id
            and sf.status = 'confirmed'
       );
  end if;

  if candidate_count = 1 then
    update public.campaigns
       set status = 'paused'
     where id = target_id
       and status = 'active';

    if not found then
      raise exception 'The test campaign changed before it could be paused; no further action taken';
    end if;

    raise notice 'Unfunded Test campaign paused. No records were deleted.';
  elsif candidate_count = 0 and exists (
    select 1
      from public.campaigns as c
     where c.title = 'Test'
       and c.status = 'paused'
       and c.sponsor_budget = 5000
       and not exists (
         select 1
           from public.sponsor_funding as sf
          where sf.campaign_id = c.id
            and sf.status = 'confirmed'
       )
  ) then
    raise notice 'The unfunded Test campaign is already paused; no changes made.';
  else
    raise exception 'Expected exactly one active unfunded Test campaign with a PHP 5,000 budget; found %. No changes made.',
      candidate_count;
  end if;
end;
$$;

commit;

notify pgrst, 'reload schema';

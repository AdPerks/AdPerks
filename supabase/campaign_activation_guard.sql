-- AdPerks: enforce funded, complete campaign activation at the database layer.
-- Safe for existing rows: does not modify, delete, pause, or activate campaigns.
-- Apply after sponsor_funding.sql and sponsor_verification_reward_accounting.sql.

begin;

create or replace function public.guard_campaign_activation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  confirmed_total numeric(14,2);
begin
  if new.status = 'active' and (tg_op = 'INSERT' or old.status is distinct from 'active') then
    if new.sponsor_id is null then
      raise exception 'A linked sponsor profile is required before campaign activation';
    end if;

    if new.sponsor_budget is null or new.sponsor_budget <= 0 then
      raise exception 'A campaign must have confirmed sponsor funding before activation';
    end if;

    if new.description is null or length(btrim(new.description)) < 20 then
      raise exception 'Complete campaign terms and description before activation';
    end if;

    if new.starts_at is null or new.ends_at is null or new.ends_at <= new.starts_at then
      raise exception 'Valid campaign start and end dates are required before activation';
    end if;

    select coalesce(sum(sf.amount), 0)
      into confirmed_total
      from public.sponsor_funding as sf
      where sf.campaign_id = new.id
        and sf.status = 'confirmed';

    if confirmed_total < new.sponsor_budget then
      raise exception 'Confirmed sponsor funding (%) does not cover campaign budget (%)',
        confirmed_total, new.sponsor_budget;
    end if;

    if coalesce(new.member_pool, 0) <> round(new.sponsor_budget * 0.40, 2)
      or coalesce(new.platform_pool, 0) <> new.sponsor_budget - round(new.sponsor_budget * 0.40, 2) then
      raise exception 'Campaign allocation must match the 40/60 split of confirmed funding';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists campaigns_guard_activation on public.campaigns;
create trigger campaigns_guard_activation
  before insert or update on public.campaigns
  for each row
  execute function public.guard_campaign_activation();

revoke all on function public.guard_campaign_activation() from public, anon, authenticated;

comment on function public.guard_campaign_activation() is
  'Prevents campaign activation unless linked sponsor, complete terms, valid dates, confirmed funding coverage, and 40/60 allocation are present.';

commit;

notify pgrst, 'reload schema';

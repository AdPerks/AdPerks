-- Enforce the sponsor proposal form's limits at the database boundary too.
-- Existing rows were checked before adding these constraints; NOT VALID keeps
-- deployment additive and each constraint is explicitly validated below.

alter table public.sponsor_applications
  add constraint sponsor_applications_business_name_length_check
  check (char_length(btrim(business_name)) between 1 and 120) not valid;

alter table public.sponsor_applications
  add constraint sponsor_applications_contact_name_length_check
  check (char_length(btrim(contact_name)) between 1 and 100) not valid;

alter table public.sponsor_applications
  add constraint sponsor_applications_email_format_check
  check (
    char_length(btrim(email)) between 3 and 254
    and email !~ '[[:space:]]'
    and email ~* '^[^@]+@[^@]+\.[^@]+$'
  ) not valid;

alter table public.sponsor_applications
  add constraint sponsor_applications_website_check
  check (
    website is null
    or (
      char_length(website) between 1 and 300
      and website ~* '^https?://'
    )
  ) not valid;

alter table public.sponsor_applications
  add constraint sponsor_applications_campaign_goal_length_check
  check (char_length(btrim(campaign_goal)) between 1 and 160) not valid;

alter table public.sponsor_applications
  add constraint sponsor_applications_description_length_check
  check (char_length(btrim(campaign_description)) between 20 and 2000) not valid;

alter table public.sponsor_applications
  add constraint sponsor_applications_proposed_budget_check
  check (
    proposed_budget is null
    or (
      proposed_budget >= 0
      and proposed_budget <= 100000000
      and proposed_budget::text not in ('NaN', 'Infinity', '-Infinity')
    )
  ) not valid;

alter table public.sponsor_applications
  validate constraint sponsor_applications_business_name_length_check;
alter table public.sponsor_applications
  validate constraint sponsor_applications_contact_name_length_check;
alter table public.sponsor_applications
  validate constraint sponsor_applications_email_format_check;
alter table public.sponsor_applications
  validate constraint sponsor_applications_website_check;
alter table public.sponsor_applications
  validate constraint sponsor_applications_campaign_goal_length_check;
alter table public.sponsor_applications
  validate constraint sponsor_applications_description_length_check;
alter table public.sponsor_applications
  validate constraint sponsor_applications_proposed_budget_check;

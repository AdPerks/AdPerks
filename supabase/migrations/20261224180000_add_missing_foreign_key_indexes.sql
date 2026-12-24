-- Add indexes for foreign-key columns that are not already covered by
-- a primary key, unique index, or an existing index with the FK column first.
-- This keeps parent-row updates/deletes and common joins from scanning child tables.

create index if not exists campaign_views_reviewed_by_idx
  on public.campaign_views (reviewed_by)
  where reviewed_by is not null;

create index if not exists campaigns_sponsor_id_idx
  on public.campaigns (sponsor_id)
  where sponsor_id is not null;

create index if not exists reward_ledger_campaign_id_idx
  on public.reward_ledger (campaign_id);

create index if not exists sponsor_funding_confirmed_by_idx
  on public.sponsor_funding (confirmed_by)
  where confirmed_by is not null;

create index if not exists sponsor_funding_sponsor_application_id_idx
  on public.sponsor_funding (sponsor_application_id)
  where sponsor_application_id is not null;

create index if not exists sponsors_owner_id_idx
  on public.sponsors (owner_id)
  where owner_id is not null;

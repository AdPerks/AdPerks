-- Scope provider event idempotency to the provider namespace.
-- Different providers may legitimately issue the same event ID. Trusted ingestion
-- always stores provider_name; rows without it are not authenticated provider events.

begin;

drop index if exists public.campaign_views_provider_event_id_key;

create unique index campaign_views_provider_event_id_key
  on public.campaign_views (provider_name, provider_event_id)
  where provider_name is not null
    and provider_event_id is not null;

-- A campaign view still maps to no more than one reward-ledger entry.
-- Keep this independent of provider namespaces and reward status.
create unique index if not exists reward_ledger_view_id_key
  on public.reward_ledger (view_id);

comment on index public.campaign_views_provider_event_id_key is
  'Prevents duplicate provider events within each provider namespace; event IDs may overlap across providers.';

commit;

-- AdPerks: make reward idempotency guarantees explicit in the migration history.
-- These indexes are already present in the audited live schema. IF NOT EXISTS keeps
-- this migration safe there while ensuring fresh environments receive the same guards.
--
-- A non-null provider event can be recorded only once. PostgreSQL unique indexes
-- permit multiple NULL values, so unverified/manual placeholder rows remain possible.
create unique index if not exists campaign_views_provider_event_id_key
  on public.campaign_views (provider_event_id);

-- A campaign view can produce at most one reward-ledger entry, regardless of status.
create unique index if not exists reward_ledger_view_id_key
  on public.reward_ledger (view_id);

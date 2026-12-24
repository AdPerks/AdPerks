-- Keep the privileged review implementation outside the exposed public API schema.
-- The public RPC remains SECURITY INVOKER and delegates to a private SECURITY DEFINER
-- function that retains its explicit app_metadata admin check and empty search_path.

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

alter function public.review_campaign_view(uuid, text, text) set schema private;

revoke all on function private.review_campaign_view(uuid, text, text) from public, anon;
grant execute on function private.review_campaign_view(uuid, text, text) to authenticated;

create or replace function public.review_campaign_view(
  p_view_id uuid,
  p_decision text,
  p_review_note text
)
returns void
language sql
security invoker
set search_path = ''
as $function$
  select private.review_campaign_view(p_view_id, p_decision, p_review_note);
$function$;

revoke all on function public.review_campaign_view(uuid, text, text) from public, anon;
grant execute on function public.review_campaign_view(uuid, text, text) to authenticated;

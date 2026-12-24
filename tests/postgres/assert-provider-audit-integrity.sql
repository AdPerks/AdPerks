-- Provider audit hash integrity and real database-role privilege boundaries.
do $provider_privileges$
begin
  if has_table_privilege('anon', 'private.provider_ingestion_audit', 'SELECT')
    or has_table_privilege('authenticated', 'private.provider_ingestion_audit', 'SELECT')
    or has_table_privilege('service_role', 'private.provider_ingestion_audit', 'SELECT') then
    raise exception 'A client/service role can read the private provider audit table';
  end if;
  if has_function_privilege('anon', 'public.admin_configure_provider_ingestion(text,boolean,text[],text)', 'EXECUTE')
    or has_function_privilege('anon', 'public.admin_configure_provider_placement(text,text,uuid,uuid,text)', 'EXECUTE')
    or has_function_privilege('anon', 'private.admin_configure_provider_ingestion(text,boolean,text[],text)', 'EXECUTE')
    or has_function_privilege('anon', 'private.admin_configure_provider_placement(text,text,uuid,uuid,text)', 'EXECUTE') then
    raise exception 'Anonymous role can execute provider administration';
  end if;
  if not has_function_privilege('authenticated', 'public.admin_configure_provider_ingestion(text,boolean,text[],text)', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.admin_configure_provider_placement(text,text,uuid,uuid,text)', 'EXECUTE')
    or not has_function_privilege('authenticated', 'private.admin_configure_provider_ingestion(text,boolean,text[],text)', 'EXECUTE')
    or not has_function_privilege('authenticated', 'private.admin_configure_provider_placement(text,text,uuid,uuid,text)', 'EXECUTE') then
    raise exception 'Authenticated role is missing expected admin RPC grants';
  end if;
  if has_function_privilege('anon', 'private.verify_provider_ingestion_audit()', 'EXECUTE')
    or not has_function_privilege('authenticated', 'private.verify_provider_ingestion_audit()', 'EXECUTE') then
    raise exception 'Provider audit verifier grants are incorrect';
  end if;
end
$provider_privileges$;

-- The verifier is admin-only even though authenticated users have EXECUTE.
select set_config(
  'request.jwt.claims',
  '{"sub":"30000000-0000-4000-8000-000000000103","app_metadata":{"role":"member"}}',
  false
);
select set_config('request.jwt.claim.role', 'authenticated', false);
do $provider_verifier_authz$
declare
  v_failed boolean := false;
begin
  begin
    perform * from private.verify_provider_ingestion_audit();
  exception when others then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'Non-admin authenticated user could verify private provider audit history';
  end if;
end
$provider_verifier_authz$;

select set_config(
  'request.jwt.claims',
  '{"sub":"30000000-0000-4000-8000-000000000103","app_metadata":{"role":"admin"}}',
  false
);

do $provider_hash_clean$
begin
  if exists (select 1 from private.verify_provider_ingestion_audit()) then
    raise exception 'New provider audit hash chain failed verification';
  end if;
end
$provider_hash_clean$;

-- Simulate a privileged database-owner tamper. The hash verifier must detect it.
do $provider_hash_tamper$
declare
  v_original_reason text;
begin
  select reason into v_original_reason
  from private.provider_ingestion_audit
  where provider_name = 'audit-fixture-provider'
  order by id
  limit 1;
  if v_original_reason is null then
    raise exception 'Expected an audit row to test hash tamper detection';
  end if;

  alter table private.provider_ingestion_audit
    disable trigger provider_ingestion_audit_immutable;
  update private.provider_ingestion_audit
    set reason = reason || ' tampered'
    where id = (
      select id from private.provider_ingestion_audit
      where provider_name = 'audit-fixture-provider'
      order by id limit 1
    );

  if not exists (
    select 1 from private.verify_provider_ingestion_audit()
    where provider_name = 'audit-fixture-provider'
      and issue = 'invalid_entry_hash'
  ) then
    raise exception 'Provider audit verifier failed to detect a modified audit payload';
  end if;

  -- Restore fixture integrity before the workflow continues.
  update private.provider_ingestion_audit
    set reason = v_original_reason
    where id = (
      select id from private.provider_ingestion_audit
      where provider_name = 'audit-fixture-provider'
      order by id limit 1
    );
  alter table private.provider_ingestion_audit
    enable trigger provider_ingestion_audit_immutable;

  if exists (select 1 from private.verify_provider_ingestion_audit()) then
    raise exception 'Provider audit hash chain did not verify after test fixture restoration';
  end if;
end
$provider_hash_tamper$;

do $provider_security_pass$
begin
  raise notice 'PASS: anon/service roles cannot read provider audit or execute admin RPCs; authenticated role grants are constrained; verifier is admin-only; SHA-256 audit chain detects privileged tampering';
end
$provider_security_pass$;

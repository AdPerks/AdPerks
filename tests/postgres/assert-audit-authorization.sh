#!/usr/bin/env bash
set -euo pipefail

# Exercise PostgreSQL EXECUTE/schema privileges and the function's trusted
# app_metadata authorization check against the disposable CI database.
psql -v ON_ERROR_STOP=1 <<'SQL'
set role anon;
do $$
declare
  v_denied boolean := false;
begin
  begin
    perform * from private.verify_reward_ledger_audit();
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then
    raise exception 'anon unexpectedly executed the audit verifier';
  end if;
end
$$;
reset role;

select set_config('request.jwt.claims', '{"app_metadata":{"role":"member"}}', false);
set role authenticated;
do $$
declare
  v_denied boolean := false;
begin
  begin
    perform * from private.verify_reward_ledger_audit();
  exception when raise_exception then
    v_denied := true;
  end;
  if not v_denied then
    raise exception 'authenticated non-admin unexpectedly passed audit verifier authorization';
  end if;
end
$$;
reset role;

select set_config('request.jwt.claims', '{"app_metadata":{"role":"admin"}}', false);
set role authenticated;
do $$
declare
  v_issues integer;
begin
  select count(*) into v_issues from private.verify_reward_ledger_audit();
  if v_issues <> 0 then
    raise exception 'Authorized admin verifier found % unexpected audit issues', v_issues;
  end if;
end
$$;
reset role;

do $$ begin
  raise notice 'PASS: anon denied, authenticated non-admin denied, app_metadata admin authorized';
end $$;
SQL

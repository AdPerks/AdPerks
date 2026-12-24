-- Remove table-level privileges that bypass row-level security.
-- The browser app does not need TRUNCATE, REFERENCES, TRIGGER, or MAINTAIN privileges.
-- Keep normal SELECT/INSERT/UPDATE/DELETE grants unchanged.

do $$
declare
  table_record record;
begin
  for table_record in
    select format('%I.%I', n.nspname, c.relname) as qualified_name
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind in ('r', 'p')
  loop
    execute format(
      'revoke truncate, references, trigger, maintain on table %s from public, anon, authenticated',
      table_record.qualified_name
    );
  end loop;
end;
$$;

-- Prevent the same unsafe privileges from being inherited by future tables
-- created by the migration owner in the public schema.
alter default privileges for role postgres in schema public
  revoke truncate, references, trigger, maintain on tables from public, anon, authenticated;

-- Run as project owner after migration, including before gate provisioning.
-- A metadata check only. No private rows, function bodies or secrets are read.
with event_check as (
  select count(*) = 1 and count(*) filter (where
    city = 'Melbourne' and venue = 'QQQ ST. Park'
    and address = '2 Peel St, Collingwood VIC 3066'
    and starts_at = timestamptz '2027-01-23 17:00:00+11'
    and ends_at = timestamptz '2027-01-24 02:00:00+11'
    and ticket_url = 'https://ra.co/events/2581346'
    and contestant_count = 25 and round_count = 5
  ) = 1 as published_event_ok
  from public.showdown_events where slug = 'melbourne-2027' and published
), expected(name) as (
  values ('gate'), ('desk'), ('history'), ('invites'), ('media'), ('challenges'), ('sessions'), ('limits')
  union all select 'receipts' where to_regclass('showdown_backstage.receipts') is not null
), inventory as (
  select c.oid, c.relname, c.relrowsecurity,
    exists (
      select 1 from (values ('anon'::name), ('authenticated'::name)) as client(role_name)
      where has_table_privilege(client.role_name, c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
         or has_any_column_privilege(client.role_name, c.oid, 'SELECT,INSERT,UPDATE,REFERENCES')
    ) as client_access
  from pg_catalog.pg_class c
  where c.relnamespace = to_regnamespace('showdown_backstage') and c.relkind in ('r','p')
), tables as (
  select count(i.oid) as private_tables,
    count(*) filter (where i.relrowsecurity) as rls_tables,
    count(*) filter (where i.client_access) as client_accessible_tables,
    coalesce(string_agg(coalesce(e.name, i.relname::text), ', ' order by coalesce(e.name, i.relname::text))
      filter (where i.oid is null or e.name is null or not i.relrowsecurity or i.client_access), '') as table_issues
  from expected e full join inventory i on i.relname::text = e.name
), routines as (
  select p.proname, p.prosecdef,
    p.prokind = 'f' and p.pronargs = 1 and p.proargtypes[0] = 'jsonb'::regtype
    and p.proargnames[1] = 'p_ops' and p.prorettype = 'jsonb'::regtype and not p.proretset
    and has_schema_privilege('anon', p.pronamespace, 'USAGE')
    and has_function_privilege('anon', p.oid, 'EXECUTE')
    and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
    and not exists (
      select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      where a.grantee <> p.proowner and (a.grantee <> 'anon'::regrole or a.is_grantable)
    ) as contract_ok
  from pg_catalog.pg_proc p
  where (p.pronamespace = 'public'::regnamespace and p.proname = 'showdown_backstage_v1')
     or (p.pronamespace = to_regnamespace('showdown_backstage') and p.proname = 'dispatch')
), checks as (
  select event_check.*, tables.*,
    exists (
      select 1 from inventory i join pg_catalog.pg_attribute a on a.attrelid = i.oid
      where i.relname = 'gate' and a.attname = 'key_sha256' and a.attnum > 0 and not a.attisdropped
    ) as gate_column_present,
    (select count(*) = 1 and count(*) filter (where contract_ok and not prosecdef) = 1
       from routines where proname = 'showdown_backstage_v1') as public_rpc_ok,
    (select count(*) = 1 and count(*) filter (where contract_ok and prosecdef) = 1
       from routines where proname = 'dispatch') as private_dispatch_ok
  from event_check cross join tables
)
select published_event_ok and table_issues = '' and gate_column_present
       and public_rpc_ok and private_dispatch_ok as structure_ready, checks.*
from checks;

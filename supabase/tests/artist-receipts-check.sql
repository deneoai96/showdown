-- Metadata only, run after the additive migration as project owner.
select
 coalesce((select relrowsecurity from pg_class
   where oid=to_regclass('showdown_backstage.receipts')),false) as receipt_rls,
 coalesce(not exists(select 1 from pg_class c
   cross join (values ('anon'),('authenticated'),('service_role')) as r(role_name)
   where c.oid=to_regclass('showdown_backstage.receipts') and
    (has_table_privilege(r.role_name,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     or has_any_column_privilege(r.role_name,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))),false)
     and to_regclass('showdown_backstage.receipts') is not null as private_table,
 exists(select 1 from pg_trigger where tgrelid=to_regclass('showdown_backstage.invites')
   and tgname='record_receipt' and tgenabled='O' and not tgisinternal) as receipt_trigger,
 exists(select 1 from pg_proc p where p.oid=to_regprocedure('public.showdown_backstage_receipt_v1(text)')
   and not p.prosecdef and p.prorettype='boolean'::regtype
   and has_function_privilege('anon',p.oid,'EXECUTE')
   and not has_function_privilege('authenticated',p.oid,'EXECUTE')
   and not has_function_privilege('service_role',p.oid,'EXECUTE')
   and not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
     where a.grantee<>p.proowner and (a.grantee<>'anon'::regrole or a.is_grantable))) as public_rpc,
 exists(select 1 from pg_proc p where p.oid=to_regprocedure('showdown_backstage.receipt(text)')
   and p.prosecdef and p.prorettype='boolean'::regtype
   and has_function_privilege('anon',p.oid,'EXECUTE')
   and not has_function_privilege('authenticated',p.oid,'EXECUTE')
   and not has_function_privilege('service_role',p.oid,'EXECUTE')
   and not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
     where a.grantee<>p.proowner and (a.grantee<>'anon'::regrole or a.is_grantable))) as private_rpc;

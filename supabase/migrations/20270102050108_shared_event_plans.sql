begin;
create table showdown_backstage.plans(
 singleton boolean primary key default true check(singleton),
 version integer not null default 0 check(version>=0),
 items jsonb not null default '[]' check(jsonb_typeof(items)='array' and jsonb_array_length(items)<=50),
 actor text check(actor in ('Dene','Joel')), changed timestamptz
);
alter table showdown_backstage.plans enable row level security;
revoke all on showdown_backstage.plans from public,anon,authenticated,service_role;
insert into showdown_backstage.plans(singleton) values(true);

create function showdown_backstage.planner(sid text,owner_name text,expected integer,payload jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare header text; result jsonb;
begin
 header:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-showdown-backstage';
 if header is null or header !~ '^[a-f0-9]{64}$' or not exists(
   select 1 from showdown_backstage.gate where singleton and key_sha256=encode(sha256(convert_to(header,'UTF8')),'hex')
 ) or not exists(
   select 1 from showdown_backstage.sessions where id=sid and actor=owner_name and expires>extract(epoch from clock_timestamp())*1000
 ) then raise exception 'Access denied' using errcode='42501'; end if;
 if payload is not null then
  update showdown_backstage.plans set version=version+1,items=payload,actor=owner_name,changed=clock_timestamp()
   where singleton and version=expected;
  if not found then return jsonb_build_object('conflict',true); end if;
 end if;
 select to_jsonb(p)-'singleton' into strict result from showdown_backstage.plans p where singleton;
 return result;
end $$;
create function public.showdown_planner_v1(sid text,owner_name text,expected integer,payload jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
 select showdown_backstage.planner($1,$2,$3,$4);
$$;
revoke all on function showdown_backstage.planner(text,text,integer,jsonb),public.showdown_planner_v1(text,text,integer,jsonb) from public,anon,authenticated,service_role;
grant execute on function showdown_backstage.planner(text,text,integer,jsonb),public.showdown_planner_v1(text,text,integer,jsonb) to anon;
do $$
begin
 begin
  perform public.showdown_planner_v1('invalid','Joel',null,null);
  raise exception 'Unexpected planner access';
 exception when insufficient_privilege then null;
 end;
end $$;
notify pgrst,'reload schema';
commit;

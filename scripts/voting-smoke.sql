-- Run in an empty disposable PostgreSQL database with psql -X -v ON_ERROR_STOP=1 -f scripts/voting-smoke.sql
create role anon;
create role authenticated;
create role service_role;
create table public.showdown_events(slug text,published bool,city text,contestant_count int,round_count int,starts_at timestamptz,ends_at timestamptz);
insert into public.showdown_events values('melbourne-2027',true,'Melbourne',25,5,'2027-01-23T17:00:00+11:00','2027-01-24T02:00:00+11:00');
\ir ../supabase/migrations/20261229112035_showdown_backstage.sql
insert into showdown_backstage.gate values(true,encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex'));
insert into showdown_backstage.sessions values(repeat('b',64),'Dene',9999999999999);
insert into showdown_backstage.desk select 1,0,'{}',1,jsonb_build_object('revision',1,'event','melbourne-2027','stage','lineup','artists',jsonb_agg(jsonb_build_object('id',i::text,'name','DJ '||i)))::text,'Dene',0,'test','test' from generate_series(1,25)i;
\ir ../backstage/voting.sql
begin;
set local role anon;
do $$
declare r jsonb; j int; i int; x jsonb; owner jsonb:='{"owner":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}';
begin
 begin
 perform public.showdown_vote_v1('{"op":"board","owner":"owner"}');
 raise exception 'missing gate';
 exception when insufficient_privilege then null; end;
 perform set_config('request.headers',jsonb_build_object('x-showdown-backstage',repeat('a',64))::text,true);
 assert public.showdown_vote_v1('{"op":"board"}')?'error';
 assert public.showdown_vote_v1('{"op":"public"}')->>'audience'='false';
 for j in 1..2 loop
 r:=public.showdown_vote_v1(owner||jsonb_build_object('op','invite','token','t'||j,'name','J'||j,'rev',j-1));
 assert r?'ok',r::text;
 x:=jsonb_build_object('op','claim','token','t'||j,'session','s'||j);
 assert public.showdown_vote_v1(x)?'ok';
 assert public.showdown_vote_v1(x)?'error';
 assert public.showdown_vote_v1(jsonb_build_object('op','profile','session','s'||j,'name','J'||j,'handle','','bio',''))?'ok';
 end loop;
 assert public.showdown_vote_v1(owner||'{"op":"issue","rev":2,"batch":"00000000-0000-0000-0000-000000000001","codes":["a","b"]}'::jsonb)?'ok';
 assert public.showdown_vote_v1('{"op":"cast","artist":"2","code":"a"}')?'error';
 assert public.showdown_vote_v1(owner||'{"op":"toggle","rev":3,"channel":"judging","open":true}'::jsonb)?'ok';
 assert public.showdown_vote_v1(owner||'{"op":"toggle","rev":4,"channel":"audience","open":true}'::jsonb)?'ok';
 assert public.showdown_vote_v1('{"op":"cast","artist":"2","code":"a"}')?'ok';
 assert public.showdown_vote_v1('{"op":"cast","artist":"2","code":"a"}')?'ok';
 assert public.showdown_vote_v1('{"op":"cast","artist":"3","code":"a"}')?'error';
 assert public.showdown_vote_v1('{"op":"cast","artist":"3","code":"b"}')?'ok';
 x:='{"op":"score","artist":"1","session":"s1","submit":true,"marks":[31,25,25,15,5],"version":0}';
 assert public.showdown_vote_v1(x)?'error';
 assert public.showdown_vote_v1(x||'{"marks":[null,0,0,0,0]}'::jsonb)?'error';
 assert public.showdown_vote_v1(x||'{"marks":[null,0,0,0,0],"submit":false}'::jsonb)?'ok';
 assert jsonb_array_length(public.showdown_vote_v1('{"op":"desk","session":"s2"}')->'cards')=0;
 for j in 1..2 loop
 for i in 1..25 loop
 x:=jsonb_build_object('op','score','artist',i::text,'session','s'||j,'submit',true,'marks',case when i=1 then jsonb_build_array(30,25,25,15,5) else jsonb_build_array(0,0,0,0,0) end,'version',case when i=1 and j=1 then 1 else 0 end);
 r:=public.showdown_vote_v1(x);
 assert r?'ok',r::text;
 assert public.showdown_vote_v1(x)?'error';
 end loop;
 end loop;
 assert public.showdown_vote_v1(owner||'{"op":"lock","rev":5}'::jsonb)?'error';
 assert public.showdown_vote_v1(owner||'{"op":"toggle","rev":5,"channel":"judging","open":false}'::jsonb)?'ok';
 assert public.showdown_vote_v1(owner||'{"op":"toggle","rev":6,"channel":"audience","open":false}'::jsonb)?'ok';
 assert public.showdown_vote_v1(owner||'{"op":"lock","rev":7}'::jsonb)?'ok';
 r:=public.showdown_vote_v1(owner||'{"op":"board"}'::jsonb);
 assert r->'winners'->'champions'='["1"]'::jsonb;
 assert jsonb_array_length(r->'winners'->'choice')=2;
 assert not(public.showdown_vote_v1('{"op":"public"}')?'winners');
 assert public.showdown_vote_v1(owner||'{"op":"reveal","rev":8}'::jsonb)?'ok';
 r:=public.showdown_vote_v1('{"op":"public"}');
 assert r?'winners' and not(r?'totals');
 raise notice 'PASS 50 cards / 2 votes';
end $$;
rollback;

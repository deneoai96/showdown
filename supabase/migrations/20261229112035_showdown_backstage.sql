-- SHOWDOWN Melbourne. Apply only to the confirmed SHOWDOWN project after preflight.
-- Intentionally additive. An existing schema or function is a conflict, never replaced.
-- No credentials or production invitations in this migration. The new gate starts closed.
begin;
do $$
begin
 if not exists (select 1 from public.showdown_events where slug='melbourne-2027'
    and city='Melbourne' and contestant_count=25 and round_count=5
    and starts_at='2027-01-23T17:00:00+11:00'::timestamptz
    and ends_at='2027-01-24T02:00:00+11:00'::timestamptz)
 then raise exception 'Unexpected SHOWDOWN event configuration'; end if;
end $$;
create schema showdown_backstage;
revoke all on schema showdown_backstage from public,anon,authenticated,service_role;

-- Keep the exact validated serialisation for comparing profile-review baselines.
create table showdown_backstage.gate(
 singleton boolean primary key default true check(singleton),
 key_sha256 text not null check(key_sha256 ~ '^[a-f0-9]{64}$')
);
create table showdown_backstage.desk(
 id integer primary key check(id=1), version integer not null check(version>=0),
 draft text not null check(jsonb_typeof(draft::jsonb)='object'),
 revision integer not null check(revision>=1),
 published text not null check(jsonb_typeof(published::jsonb)='object' and (published::jsonb->>'revision')::int=revision),
 actor text not null check(actor in ('System','Artist','Joel','Dene')), changed bigint not null,
 action text not null, mutation text not null
);
create table showdown_backstage.history(
 version integer primary key,actor text not null,changed bigint not null,
 action text not null,revision integer not null,snapshot text
);
create unique index backstage_snapshots on showdown_backstage.history(revision) where snapshot is not null;
create table showdown_backstage.media(
 id text primary key check(id ~ '^[a-f0-9]{64}$'), jpeg text not null check(length(jpeg)<=300400),
 created bigint not null,owner text not null
);
create table showdown_backstage.invites(
 hash text primary key check(hash ~ '^[a-f0-9]{64}$'),artist text unique not null,
 expires bigint not null,suggestion text check(jsonb_typeof(suggestion::jsonb)='object'),
 created bigint not null,baseline text not null check(jsonb_typeof(baseline::jsonb)='object')
);
create table showdown_backstage.challenges(
 id text primary key check(id ~ '^[a-f0-9]{64}$'),actor text not null check(actor in ('Dene','Joel')),
 proof text not null check(proof ~ '^[a-f0-9]{64}$'),issued bigint not null,attempts integer not null default 0
);
create table showdown_backstage.sessions(
 id text primary key check(id ~ '^[a-f0-9]{64}$'),actor text not null check(actor in ('Dene','Joel')),expires bigint not null
);
create table showdown_backstage.limits(id text primary key,count integer not null,expires bigint not null);
create index backstage_limit_expiry on showdown_backstage.limits(expires);
alter table showdown_backstage.gate enable row level security;
alter table showdown_backstage.desk enable row level security;
alter table showdown_backstage.history enable row level security;
alter table showdown_backstage.media enable row level security;
alter table showdown_backstage.invites enable row level security;
alter table showdown_backstage.sessions enable row level security;
alter table showdown_backstage.challenges enable row level security;
alter table showdown_backstage.limits enable row level security;
revoke all on all tables in schema showdown_backstage from public,anon,authenticated,service_role;

create function showdown_backstage.audit() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 insert into showdown_backstage.history values(new.version,new.actor,new.changed,new.action,new.revision,
   case when old.revision<>new.revision then new.published else null end);
 return new;
end $$;
create trigger audit after update on showdown_backstage.desk
for each row execute function showdown_backstage.audit();

create function showdown_backstage.new_reply() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 update showdown_backstage.desk set version=version+1,actor='Artist',action='Review received · '||new.artist,
   changed=(extract(epoch from clock_timestamp())*1000)::bigint,mutation='reply' where id=1;
 return new;
end $$;
create trigger new_reply after update of suggestion on showdown_backstage.invites
for each row when(new.suggestion is not null and old.suggestion is null)
execute function showdown_backstage.new_reply();

-- The server authenticates each user and limits what data it returns. Only the
-- Pages server knows the independent gate key. No SQL text, identifiers or table
-- names are supplied by the caller. Every request is one Postgres transaction.
create function showdown_backstage.dispatch(p_ops jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare
 header text;
 op_row jsonb;
 op_name text;
 a jsonb;
 result_rows jsonb;
 one_row jsonb;
 result_batch jsonb := '[]'::jsonb;
 op_list text[];
begin
 header:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-showdown-backstage';
 if header is null or header !~ '^[a-f0-9]{64}$' or not exists(
   select 1 from showdown_backstage.gate where singleton
      and key_sha256=encode(sha256(convert_to(header,'UTF8')),'hex')
 ) then raise exception 'Backstage access denied' using errcode='42501'; end if;
 if p_ops is null or jsonb_typeof(p_ops)<>'array' or jsonb_array_length(p_ops) not between 1 and 5
 then raise exception 'Invalid batch'; end if;
 select array_agg(value->>'op' order by ord) into op_list
   from jsonb_array_elements(p_ops) with ordinality as x(value,ord);
 if array_position(op_list,null) is not null or not (
   (cardinality(op_list)=1 and op_list[1] in ('initialise','limit','savePhoto','photo','publication','review',
    'submit','session','logout','past','desk','pending','suggestion','change'))
   or op_list=array['cleanupCodes','cleanupSessions','cleanupLimits','cleanupInvites','issue']
   or op_list=array['attempt','redeem','clearCode']
   or op_list=array['desk','history','invites']
   or op_list=array['change','invite'] or op_list=array['change','close']
 ) then raise exception 'Invalid Backstage operation'; end if;
 -- One shared lock order protects owner snapshots, review replies and competing
 -- writes across tables. Public reads do not need this lock.
 if op_list[1] in ('submit','change','desk','initialise','cleanupCodes') then
    perform pg_advisory_xact_lock(20261229,23001);
 end if;
 for op_row in select value from jsonb_array_elements(p_ops) loop
   op_name:=op_row->>'op'; a:=op_row->'args'; one_row:=null;result_rows:=null;
   if jsonb_typeof(a) is distinct from 'array' then raise exception 'Invalid arguments'; end if;
   case op_name
   when 'initialise' then
     insert into showdown_backstage.desk values(1,0,a->>0,(a->>1)::int,a->>2,a->>3,(a->>4)::bigint,a->>5,a->>6)
        on conflict(id) do nothing;
   when 'limit' then
     insert into showdown_backstage.limits as l values(a->>0,1,(a->>1)::bigint)
       on conflict(id) do update set count=l.count+1 returning jsonb_build_object('count',l.count) into one_row;
   when 'cleanupCodes' then delete from showdown_backstage.challenges where issued<(a->>0)::bigint;
   when 'cleanupSessions' then delete from showdown_backstage.sessions where expires<=(a->>0)::bigint;
   when 'cleanupLimits' then delete from showdown_backstage.limits where expires<=(a->>0)::bigint;
   when 'cleanupInvites' then delete from showdown_backstage.invites where expires<=(a->>0)::bigint and suggestion is null;
   when 'issue' then
     insert into showdown_backstage.challenges(id,actor,proof,issued)
       values(a->>0,a->>1,a->>2,(a->>3)::bigint);
   when 'attempt' then
     update showdown_backstage.challenges set attempts=attempts+1 where id=a->>0 and attempts<5;
   when 'redeem' then
     if a->>2 is distinct from p_ops->0->'args'->>0 or a->>2 is distinct from p_ops->2->'args'->>0
       or a->>3 is distinct from p_ops->2->'args'->>1 then raise exception 'Code batch mismatch'; end if;
     insert into showdown_backstage.sessions as s
       select a->>0,c.actor,(a->>1)::bigint from showdown_backstage.challenges c
       where c.id=a->>2 and c.proof=a->>3 and c.attempts between 1 and 5 and c.issued>(a->>4)::bigint
       returning jsonb_build_object('actor',s.actor) into one_row;
   when 'clearCode' then
     delete from showdown_backstage.challenges where id=a->>0 and (proof=a->>1 or attempts>=5);
   when 'desk' then
     select to_jsonb(d) into one_row from showdown_backstage.desk d where id=1;
   when 'history' then
     select jsonb_agg(to_jsonb(h) order by h.version desc) into result_rows from
       (select version,actor,changed,revision,action,snapshot is not null as released
        from showdown_backstage.history order by version desc limit 80) h;
   when 'invites' then
     select jsonb_agg(jsonb_build_object('artist',artist,'expires',expires,'suggestion',suggestion,'baseline',baseline))
       into result_rows from showdown_backstage.invites where expires>(a->>0)::bigint or suggestion is not null;
   when 'savePhoto' then
     insert into showdown_backstage.media values(a->>0,a->>1,(a->>2)::bigint,a->>3) on conflict(id) do nothing;
   when 'photo' then
     select jsonb_build_object('jpeg',jpeg) into one_row from showdown_backstage.media where id=a->>0;
   when 'publication' then
     select jsonb_build_object('published',published) into one_row from showdown_backstage.desk where id=1;
   when 'review' then
     select jsonb_build_object('artist',artist,'baseline',baseline) into one_row from showdown_backstage.invites
       where hash=a->>0 and expires>(a->>1)::bigint and suggestion is null;
   when 'submit' then
     update showdown_backstage.invites set suggestion=a->>0 where hash=a->>1 and expires>(a->>2)::bigint
       and suggestion is null returning jsonb_build_object('artist',artist) into one_row;
   when 'session' then
     select jsonb_build_object('actor',actor) into one_row from showdown_backstage.sessions
       where id=a->>0 and expires>(a->>1)::bigint;
   when 'logout' then delete from showdown_backstage.sessions where id=a->>0;
   when 'past' then
     select jsonb_build_object('snapshot',snapshot) into one_row from showdown_backstage.history
       where revision=(a->>0)::int and snapshot is not null;
   when 'pending' then
     select jsonb_build_object('pending',true) into one_row from showdown_backstage.invites
       where artist=a->>0 and suggestion is not null;
   when 'invite' then
     if jsonb_array_length(result_batch->0->'results')=1 and a->>5=p_ops->0->'args'->>6 then
       insert into showdown_backstage.invites(hash,artist,expires,created,baseline)
         values(a->>0,a->>1,(a->>2)::bigint,(a->>3)::bigint,a->>4)
         on conflict(artist) do update set hash=excluded.hash,expires=excluded.expires,created=excluded.created,
           baseline=excluded.baseline,suggestion=null where showdown_backstage.invites.suggestion is null;
       if not found then raise exception 'Review already received'; end if;
     end if;
   when 'suggestion' then
     select jsonb_build_object('suggestion',suggestion,'baseline',baseline) into one_row from showdown_backstage.invites
       where artist=a->>0 and (expires>(a->>1)::bigint or suggestion is not null);
   when 'close' then
     if jsonb_array_length(result_batch->0->'results')=1 and a->>1=p_ops->0->'args'->>6 then
       delete from showdown_backstage.invites where artist=a->>0;
     end if;
   when 'change' then
     update showdown_backstage.desk set version=version+1,draft=a->>0,revision=(a->>1)::int,published=a->>2,
       actor=a->>3,changed=(a->>4)::bigint,action=a->>5,mutation=a->>6
       where version=(a->>7)::int and id=1
       returning jsonb_build_object('version',version) into one_row;
   else raise exception 'Invalid operation';
   end case;
   if one_row is not null then result_rows:=jsonb_build_array(one_row); end if;
   result_batch:=result_batch||jsonb_build_array(jsonb_build_object('results',coalesce(result_rows,'[]'::jsonb)));
 end loop;
 return result_batch;
end $$;

create function public.showdown_backstage_v1(p_ops jsonb) returns jsonb
language sql volatile security invoker set search_path='' as $$
 select showdown_backstage.dispatch($1);
$$;
revoke all on all functions in schema showdown_backstage from public,anon,authenticated,service_role;
revoke all on function public.showdown_backstage_v1(jsonb) from public,anon,authenticated,service_role;
grant usage on schema showdown_backstage to anon;
grant execute on function showdown_backstage.dispatch(jsonb),public.showdown_backstage_v1(jsonb) to anon;
notify pgrst, 'reload schema';
commit;

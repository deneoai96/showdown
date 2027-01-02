-- SHOWDOWN Melbourne 2027. Run once after the Backstage schema.
begin;
create schema showdown_voting;
revoke all on schema showdown_voting from public,anon,authenticated,service_role;
grant usage on schema showdown_voting to anon;
create table showdown_voting.vote_event (
 event text primary key check(event='melbourne-2027'), judging boolean not null default false,
 audience boolean not null default false, locked boolean not null default false,
 revealed boolean not null default false, ids jsonb, rev int not null default 0
);
insert into showdown_voting.vote_event(event) values('melbourne-2027');
create table showdown_voting.vote_judges (
 id uuid primary key default gen_random_uuid(), name text not null, bio text not null default '',
 handle text not null default '', invite text unique, session_hash text unique, expires timestamptz,
 joined boolean not null default false
);
create table showdown_voting.vote_scores (
 judge uuid references showdown_voting.vote_judges, artist text, marks jsonb not null,
 notes text not null, submitted boolean not null, version int not null, primary key(judge,artist)
);
create table showdown_voting.vote_tickets (
 code_hash text primary key, batch uuid not null, artist text, cast_at timestamptz
);
create table showdown_voting.vote_log (
 at timestamptz not null default now(), actor text not null, action text not null, detail text
);
alter table showdown_voting.vote_event enable row level security;
alter table showdown_voting.vote_judges enable row level security;
alter table showdown_voting.vote_scores enable row level security;
alter table showdown_voting.vote_tickets enable row level security;
alter table showdown_voting.vote_log enable row level security;
revoke all on showdown_voting.vote_event,showdown_voting.vote_judges,showdown_voting.vote_scores,showdown_voting.vote_tickets,showdown_voting.vote_log from public,anon,authenticated,service_role;

create function showdown_voting.vote_v1(p jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare
 h text; op text:=p->>'op'; who text; jid uuid; e showdown_voting.vote_event%rowtype;
 lineup jsonb; roster jsonb; selected text:=p->>'artist'; m jsonb:=p->'marks'; v int; count_j int;
 limits int[]:=array[30,25,25,15,5]; totals jsonb; outcome jsonb; common jsonb; fit boolean;
begin
 h:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-showdown-backstage';
 if h is null or h !~ '^[a-f0-9]{64}$' or not exists(
  select 1 from showdown_backstage.gate where singleton and key_sha256=encode(sha256(convert_to(h,'UTF8')),'hex')
 ) then raise exception 'Access denied' using errcode='42501'; end if;
 if op in ('board','invite','replace','dropJudge','issue','toggle','lock','reveal') then
  select actor into who from showdown_backstage.sessions where id=p->>'owner' and expires>extract(epoch from clock_timestamp())*1000;
  if who is null then return '{"error":"Sign in to Backstage first."}'; end if;
 elsif op='claim' then
  update showdown_voting.vote_judges set session_hash=p->>'session',expires=now()+interval '30 days',invite=null
   where invite=p->>'token' and expires>now() returning id into jid;
  if not found then return '{"error":"This invitation is expired or already used. Ask an organiser for a new one."}'; end if;
  return '{"ok":true}';
 elsif op not in ('public','cast','desk','profile','score','logout') or op is null then
  return '{"error":"Unknown action."}';
 end if;
 if op='logout' then
  update showdown_voting.vote_judges set session_hash=null where session_hash=p->>'session';
  return '{"ok":true}';
 end if;
 if op in ('public','board','desk') then
  select * into strict e from showdown_voting.vote_event;
 else
  select * into strict e from showdown_voting.vote_event for update;
 end if;
 if op in ('desk','profile','score') then
  select id into jid from showdown_voting.vote_judges where session_hash=p->>'session' and expires>now();
  if jid is null then return '{"error":"Open your private judge invitation or ask for a replacement."}'; end if;
 end if;
 select published::jsonb into lineup from showdown_backstage.desk where id=1;
 if lineup->>'event' is distinct from e.event or coalesce(lineup->>'stage','') not in ('lineup','rounds','times') or not exists(select 1 from public.showdown_events where slug=e.event and published is true) then lineup:='{"artists":[]}'; end if;
 select coalesce(jsonb_agg(distinct a->>'id' order by a->>'id') filter(where nullif(a->>'id','') is not null),'[]') into roster from jsonb_array_elements(lineup->'artists') a;
 fit:=jsonb_array_length(roster)=25 and jsonb_array_length(lineup->'artists')=25 and (e.ids is null or roster=e.ids);
 if op='cast' then
  if not e.audience or e.locked or not fit then return '{"error":"Voting is closed."}'; end if;
  if selected is null or not (roster ? selected) then return '{"error":"Choose an artist."}'; end if;
  update showdown_voting.vote_tickets set artist=selected,cast_at=now() where code_hash=p->>'code' and artist is null;
  if found then return '{"ok":true}'; end if;
  if exists(select 1 from showdown_voting.vote_tickets where code_hash=p->>'code' and artist=selected) then return '{"ok":true}'; end if;
  return '{"error":"That code is invalid or already used."}';
 end if;
 if op='score' then
  if not e.judging or e.locked or not fit or not exists(select 1 from showdown_voting.vote_judges where id=jid and joined) then return '{"error":"Complete your profile and check judging is open."}'; end if;
  if selected is null or not (roster ? selected) or jsonb_typeof(m) is distinct from 'array' then return '{"error":"Invalid card."}'; end if;
  if jsonb_array_length(m)<>5 then return '{"error":"Five marks required."}'; end if;
  for i in 1..5 loop
   if m->(i-1)='null'::jsonb and p->>'submit'='false' then continue; end if;
   if jsonb_typeof(m->(i-1))<>'number' or (m->>(i-1)) !~ '^[0-9]{1,2}$' or (m->>(i-1))::int>limits[i] then return '{"error":"Check all five marks."}'; end if;
  end loop;
  select version into v from showdown_voting.vote_scores where judge=jid and artist=selected;
  if coalesce(v,0) is distinct from (p->>'version')::int then return '{"error":"Another tab saved a newer card. Reload before editing."}'; end if;
  if exists(select 1 from showdown_voting.vote_scores where judge=jid and artist=selected and submitted) then return '{"error":"Card already submitted."}'; end if;
  insert into showdown_voting.vote_scores values(jid,selected,m,left(coalesce(p->>'notes',''),600),(p->>'submit')::boolean,coalesce(v,0)+1)
   on conflict(judge,artist) do update set marks=excluded.marks,notes=excluded.notes,submitted=excluded.submitted,version=excluded.version;
  return jsonb_build_object('ok',true,'version',coalesce(v,0)+1);
 end if;
 if op='profile' then
  if e.locked or coalesce(trim(p->>'name'),'')='' then return '{"error":"Enter a name before results are locked."}'; end if;
  update showdown_voting.vote_judges set name=left(trim(p->>'name'),60),bio=left(p->>'bio',400),handle=left(p->>'handle',40),joined=true where id=jid;
  return '{"ok":true}';
 end if;
 common:=jsonb_build_object('artists',coalesce((select jsonb_agg(jsonb_build_object('id',a->>'id','name',a->>'name','round',a->'round','start',a->'start')) from jsonb_array_elements(lineup->'artists') a),'[]'),'audience',e.audience and fit,'judging',e.judging and fit,'locked',e.locked,'revealed',e.revealed);
 if op='desk' then
  return common||jsonb_build_object('profile',(select jsonb_build_object('name',name,'bio',bio,'handle',handle,'joined',joined) from showdown_voting.vote_judges where id=jid),
   'cards',coalesce((select jsonb_agg(to_jsonb(s)-'judge') from showdown_voting.vote_scores s where judge=jid),'[]'));
 end if;
 if op='public' and not e.revealed then return common; end if;
 if op not in ('board','public') then
  if e.rev is distinct from (p->>'rev')::int then return '{"error":"Controls changed. Refresh before retrying."}'; end if;
  if e.locked and op<>'reveal' then return '{"error":"Results are locked."}'; end if;
  if op in ('invite','dropJudge') and e.ids is not null then return '{"error":"The panel was fixed when voting first opened."}'; end if;
  if op='invite' then
   insert into showdown_voting.vote_judges(name,invite,expires) values(left(trim(p->>'name'),60),p->>'token',now()+interval '7 days');
  elsif op='replace' then
   update showdown_voting.vote_judges set invite=p->>'token',session_hash=null,expires=now()+interval '7 days' where id::text=p->>'id';
   if not found then return '{"error":"Judge not found."}'; end if;
  elsif op='dropJudge' then
   delete from showdown_voting.vote_judges where id::text=p->>'id';
  elsif op='issue' then
   if jsonb_array_length(p->'codes') not between 1 and 200 then return '{"error":"Invalid batch."}'; end if;
   insert into showdown_voting.vote_tickets select value,(p->>'batch')::uuid,null,null from jsonb_array_elements_text(p->'codes');
  elsif op='toggle' then
   if (p->>'open')::boolean and (not fit or not exists(select 1 from showdown_voting.vote_judges) or exists(select 1 from showdown_voting.vote_judges where not joined)) then
    return '{"error":"Publish all 25 artists and have every invited judge complete their profile first."}';
   end if;
   update showdown_voting.vote_event set
    ids=case when (p->>'open')::boolean then roster else ids end,
    judging=case when p->>'channel'='judging' then (p->>'open')::boolean else judging end,
    audience=case when p->>'channel'='audience' then (p->>'open')::boolean else audience end;
  elsif op='lock' then
   if not fit or e.judging or e.audience or e.ids is null or not exists(select 1 from showdown_voting.vote_tickets where artist is not null)
    or exists(select 1 from showdown_voting.vote_judges j where (select count(*) from showdown_voting.vote_scores s where s.judge=j.id and submitted)<>25)
    then return '{"error":"Close both polls, collect at least one ballot and complete all scorecards before locking."}'; end if;
   update showdown_voting.vote_event set locked=true;
  elsif op='reveal' and e.locked and fit then
   update showdown_voting.vote_event set revealed=true;
  else return '{"error":"Lock the complete results first."}'; end if;
  update showdown_voting.vote_event set rev=rev+1;
  insert into showdown_voting.vote_log(actor,action,detail) values(who,op,coalesce(p->>'channel',p->>'name',p->>'batch',p->>'id')||coalesce(' '||(p->>'open'),''));
  return '{"ok":true}';
 end if;
 select count(*) into count_j from showdown_voting.vote_judges;
 with scores as (
  select artist,count(*) as n,sum((marks->>0)::int+(marks->>1)::int+(marks->>2)::int+(marks->>3)::int+(marks->>4)::int) as pts
  from showdown_voting.vote_scores where submitted group by artist
 ), ballots as (select artist,count(*) as votes from showdown_voting.vote_tickets where artist is not null group by artist)
 select coalesce(jsonb_agg(jsonb_build_object('id',a,'n',coalesce(n,0),'points',pts,'votes',coalesce(votes,0))),'[]') into totals
 from jsonb_array_elements_text(roster) a left join scores s on s.artist=a left join ballots b on b.artist=a;
 if e.locked and fit then
  select jsonb_build_object('champions',jsonb_agg(x->>'id') filter(where (x->>'points')::int=best),'choice',jsonb_agg(x->>'id') filter(where (x->>'votes')::int=popular)) into outcome
  from (select x,max((x->>'points')::int) over() best,max((x->>'votes')::int) over() popular from jsonb_array_elements(totals) x) ranked;
 end if;
 if op='public' then return common||jsonb_build_object('winners',outcome); end if;
 return common||jsonb_build_object('rev',e.rev,'fit',fit,'fixed',e.ids is not null,'rawJudging',e.judging,'rawAudience',e.audience,
 'totals',totals,'winners',outcome,'issued',(select count(*) from showdown_voting.vote_tickets),
 'judges',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'bio',bio,'handle',handle,'joined',joined,
 'progress',(select count(*) from showdown_voting.vote_scores where judge=j.id and submitted)) order by name) from showdown_voting.vote_judges j),'[]'),
 'log',coalesce((select jsonb_agg(t) from (select * from showdown_voting.vote_log order by at desc limit 20)t),'[]'));
end $$;
create function public.showdown_vote_v1(p jsonb) returns jsonb
language sql volatile security invoker set search_path='' as $$select showdown_voting.vote_v1($1)$$;
revoke all on function showdown_voting.vote_v1(jsonb),public.showdown_vote_v1(jsonb) from public,anon,authenticated,service_role;
grant execute on function showdown_voting.vote_v1(jsonb),public.showdown_vote_v1(jsonb) to anon;
notify pgrst,'reload schema';
commit;

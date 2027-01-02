begin;
create table showdown_backstage.devices(
 sid text primary key references showdown_backstage.sessions(id) on delete cascade,
 ref uuid unique not null default gen_random_uuid(),
 label text not null, method text not null, created bigint not null
);
create table showdown_backstage.passwords(
 actor text primary key check(actor in ('Dene','Joel')), digest text not null
);
create table showdown_backstage.passkeys(
 id text primary key, actor text not null check(actor in ('Dene','Joel')),
 pub text not null, counter bigint not null, created bigint not null, label text not null
);
create table showdown_backstage.ceremonies(
 ticket text primary key, sid text, challenge text not null, expires bigint not null
);
alter table showdown_backstage.devices enable row level security;
alter table showdown_backstage.passwords enable row level security;
alter table showdown_backstage.passkeys enable row level security;
alter table showdown_backstage.ceremonies enable row level security;
revoke all on showdown_backstage.devices,showdown_backstage.passwords,showdown_backstage.passkeys,showdown_backstage.ceremonies from public,anon,authenticated,service_role;

create function showdown_backstage.access_v1(p jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare
 h text; op text:=p->>'op'; who text; sid_in text:=p->>'sid'; stamp bigint:=(extract(epoch from clock_timestamp())*1000)::bigint;
 fresh boolean; proof text:=p->>'proof'; stored text; kid text:=p->>'id'; ch text;
 keyrow showdown_backstage.passkeys%rowtype;
begin
 h:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-showdown-backstage';
 if h is null or h !~ '^[a-f0-9]{64}$' or not exists(
  select 1 from showdown_backstage.gate where singleton and key_sha256=encode(sha256(convert_to(h,'UTF8')),'hex')
 ) then raise exception 'Access denied' using errcode='42501'; end if;
 if op not in ('password','assertBegin','assertRead','assertFinish') then
  select actor into who from showdown_backstage.sessions where id=sid_in and expires>stamp for update;
  if who is null or who is distinct from (p->>'actor') then return '{"error":"session"}'; end if;
  if op='email' then
   insert into showdown_backstage.devices(sid,label,method,created) values(sid_in,p->>'label','Email',stamp) on conflict do nothing;
   return '{"ok":true}';
  end if;
  select exists(select 1 from showdown_backstage.devices where sid=sid_in and method='Email' and created>stamp-600000) into fresh;
  if op='account' then
   insert into showdown_backstage.devices(sid,label,method,created)
    select id,'Earlier session','Email',0 from showdown_backstage.sessions where actor=who and expires>stamp on conflict do nothing;
   return jsonb_build_object('fresh',fresh,'actor',who,'password',exists(select 1 from showdown_backstage.passwords where actor=who),
   'devices',coalesce((select jsonb_agg(jsonb_build_object('ref',d.ref,'label',d.label,'method',d.method,'current',d.sid=sid_in,'expires',s.expires) order by d.sid=sid_in desc,s.expires desc)
    from showdown_backstage.devices d join showdown_backstage.sessions s on d.sid=s.id where s.actor=who and s.expires>stamp),'[]'::jsonb),
   'keys',coalesce((select jsonb_agg(jsonb_build_object('id',id,'label',label,'created',created) order by created desc) from showdown_backstage.passkeys where actor=who),'[]'::jsonb));
  end if;
  if op='revokeDevice' then
   delete from showdown_backstage.sessions s using showdown_backstage.devices d
    where s.id=d.sid and s.actor=who and s.id<>sid_in and d.ref::text=p->>'ref';
   return '{"ok":true}';
  end if;
  if not fresh then return '{"error":"fresh"}'; end if;
  if op='setPassword' then
   if proof is null or proof !~ '^[0-9a-f]{64}$' then raise exception 'Invalid proof'; end if;
   insert into showdown_backstage.passwords values(who,extensions.crypt(proof,extensions.gen_salt('bf',12)))
    on conflict(actor) do update set digest=excluded.digest;
   delete from showdown_backstage.sessions where actor=who and id<>sid_in;
   delete from showdown_backstage.challenges where actor=who;
   return '{"ok":true}';
  end if;
  if op='removeKey' then
   delete from showdown_backstage.passkeys where actor=who and id=kid;
   delete from showdown_backstage.sessions where actor=who and id<>sid_in;
   return '{"ok":true}';
  end if;
 end if;
 if op in ('assertBegin','enrolBegin') then
  delete from showdown_backstage.ceremonies where expires<=stamp;
  insert into showdown_backstage.ceremonies values(p->>'ticket',case when op='enrolBegin' then sid_in end,p->>'challenge',stamp+180000);
  return '{"ok":true}';
 end if;
 if op in ('assertRead','enrolRead') then
  delete from showdown_backstage.ceremonies where ticket=p->>'ticket' and expires>stamp
   and sid is not distinct from (case when op='enrolRead' then sid_in end) returning challenge into ch;
  if ch is null then return '{"error":"challenge"}'; end if;
  if op='enrolRead' then return jsonb_build_object('challenge',ch); end if;
  select * into keyrow from showdown_backstage.passkeys where id=kid;
  if not found then return '{"error":"invalid"}'; end if;
  return jsonb_build_object('challenge',ch,'pub',keyrow.pub,'counter',keyrow.counter);
 end if;
 if op='enrolFinish' then
  if (select count(*) from showdown_backstage.passkeys where actor=who)>=12 then return '{"error":"full"}'; end if;
  insert into showdown_backstage.passkeys values(kid,who,p->>'pub',(p->>'counter')::bigint,stamp,p->>'label') on conflict do nothing;
  if not found then return '{"error":"duplicate"}'; end if;
  return '{"ok":true}';
 end if;
 if op='password' then
  who:=p->>'actor';
  select digest into stored from showdown_backstage.passwords where actor=who for update;
  if stored is null then perform extensions.crypt(proof,extensions.gen_salt('bf',12)); return '{"error":"invalid"}'; end if;
  if proof is null or stored is distinct from extensions.crypt(proof,stored) then return '{"error":"invalid"}'; end if;
 elsif op='assertFinish' then
  update showdown_backstage.passkeys set counter=(p->>'counter')::bigint
   where id=kid and pub=p->>'pub' and counter=(p->>'previous')::bigint returning actor into who;
  if not found then return '{"error":"invalid"}'; end if;
 else raise exception 'Invalid operation'; end if;
 delete from showdown_backstage.sessions where expires<=stamp;
 insert into showdown_backstage.sessions values(p->>'newSid',who,stamp+case when p->>'trust'='true' then 2592000000 else 28800000 end);
 insert into showdown_backstage.devices(sid,label,method,created) values(p->>'newSid',p->>'label',case when op='password' then 'Password' else 'Passkey' end,stamp);
 return jsonb_build_object('actor',who);
end $$;
create function public.showdown_access_v1(p jsonb) returns jsonb
language sql volatile security invoker set search_path='' as $$
 select showdown_backstage.access_v1($1);
$$;
revoke all on function showdown_backstage.access_v1(jsonb),public.showdown_access_v1(jsonb) from public,anon,authenticated,service_role;
grant execute on function showdown_backstage.access_v1(jsonb),public.showdown_access_v1(jsonb) to anon;
notify pgrst,'reload schema';
commit;

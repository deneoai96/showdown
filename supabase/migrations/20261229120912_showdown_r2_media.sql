-- Additive, after the canonical Backstage migration. The existing gate stays unchanged.
-- No default mix windows, public media, credentials, or participant records are seeded.
begin;
do $$ begin
 if to_regclass('showdown_backstage.gate') is null or
    to_regclass('showdown_backstage.desk') is null or
    to_regclass('showdown_backstage.sessions') is null or
    to_regclass('showdown_backstage.invites') is null then
   raise exception 'Apply the canonical Backstage release first';
 end if;
end $$;

create table showdown_backstage.r2_assets (
 id uuid primary key,
 artist_id text not null check (artist_id ~ '^[a-z0-9-]{1,64}$'),
 kind text not null check (kind in ('mix','avatar','cover','gallery')),
 content_type text not null,
 bytes bigint not null check (bytes between 12 and 536870912),
 uploader_kind text not null check (uploader_kind in ('owner','artist')),
 uploader text not null,
 invite_hash text check (invite_hash is null or invite_hash ~ '^[a-f0-9]{64}$'),
 consent_version text not null check(consent_version='media-rights-v1'),
 created_at bigint not null,
 expires_at bigint not null check (expires_at > created_at),
 status text not null default 'pending' check (status in ('pending','ready','approved','rejected','cancelled')),
 receipt jsonb,
 seal_nonce uuid,
 seal_until bigint,
 seal_attempts integer not null default 0 check(seal_attempts between 0 and 3),
 check((seal_nonce is null)=(seal_until is null)),
 reviewed_by text check (reviewed_by in ('Joel','Dene')),
 reviewed_at bigint,
 check ((uploader_kind='owner' and uploader in ('Joel','Dene') and invite_hash is null)
    or (uploader_kind='artist' and uploader=artist_id and invite_hash is not null)),
 check ((status in ('pending','cancelled') and receipt is null)
    or (status in ('ready','approved','rejected') and jsonb_typeof(receipt)='object' and receipt is not null)),
 check ((status in ('approved','rejected') and reviewed_by is not null and reviewed_at is not null)
    or (status not in ('approved','rejected') and reviewed_by is null and reviewed_at is null))
);
create index r2_assets_artist_created on showdown_backstage.r2_assets(artist_id,created_at desc);
create index r2_assets_created on showdown_backstage.r2_assets(created_at);
create table showdown_backstage.r2_mix_windows (
 artist_id text primary key check(artist_id ~ '^[a-z0-9-]{1,64}$'),
 opens_at bigint not null,
 closes_at bigint not null check(closes_at>opens_at and closes_at-opens_at <= 2592000000),
 changed_at bigint not null,
 changed_by text not null check(changed_by in ('Joel','Dene'))
);
create table showdown_backstage.r2_audit (
 id bigint generated always as identity primary key,
 artist_id text not null,
 media_id uuid,
 actor_kind text not null check(actor_kind in ('owner','artist')),
 actor text not null,
 action text not null check(action in ('reserve','complete','cancel','approve','reject','window_set','window_close')),
 occurred_at bigint not null
);
alter table showdown_backstage.r2_assets enable row level security;
alter table showdown_backstage.r2_mix_windows enable row level security;
alter table showdown_backstage.r2_audit enable row level security;
revoke all on showdown_backstage.r2_assets,showdown_backstage.r2_mix_windows,showdown_backstage.r2_audit from public,anon,authenticated,service_role;
revoke all on all sequences in schema showdown_backstage from public,anon,authenticated,service_role;

-- Only the existing Pages gateway can call this private dispatcher. Raw session/invite
-- tokens never cross PostgREST. Each operation rechecks the live identity and scope.
create function showdown_backstage.media_dispatch(p_action text,p_auth_kind text,p_auth_hash text,p_input jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 v_header text; v_actor text; v_artist text; v_name text; v_draft jsonb;
 v_now bigint := (extract(epoch from clock_timestamp())*1000)::bigint;
 v_row showdown_backstage.r2_assets%rowtype;
 v_window showdown_backstage.r2_mix_windows%rowtype;
 v_id uuid; v_kind text; v_type text; v_bytes bigint; v_exp bigint; v_opens bigint; v_closes bigint;
 v_receipt jsonb; v_data jsonb; v_max bigint; v_count bigint; v_sum bigint;
 v_status text; v_window_open boolean; v_own boolean; v_new_status text;
begin
 v_header:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-showdown-backstage';
 if v_header is null or v_header !~ '^[a-f0-9]{64}$' or not exists(
   select 1 from showdown_backstage.gate where singleton
    and key_sha256=encode(sha256(convert_to(v_header,'UTF8')),'hex')
 ) then raise exception 'Media gateway access denied' using errcode='42501'; end if;
 if p_action is null or p_action not in ('context','list','reserve','lookup','commit','release_seal','cancel','review','set_window','close_window')
    or jsonb_typeof(p_input) is distinct from 'object' or octet_length(p_input::text)>8192
 then return jsonb_build_object('error','invalid_request'); end if;
 if p_auth_kind is null or p_auth_kind not in ('owner','artist') or p_auth_hash is null or p_auth_hash !~ '^[a-f0-9]{64}$'
 then return jsonb_build_object('error','unauthenticated'); end if;
 -- Same serialization boundary as roster edits, invitation creation/closure and replies.
 perform pg_advisory_xact_lock(20261229,23001);
 if p_auth_kind='owner' then
   select actor into v_actor from showdown_backstage.sessions where id=p_auth_hash and expires>v_now for share;
 else
   select artist into v_actor from showdown_backstage.invites where hash=p_auth_hash and expires>v_now and suggestion is null for share;
 end if;
 if v_actor is null then return jsonb_build_object('error','unauthenticated'); end if;
 select draft::jsonb into v_draft from showdown_backstage.desk where id=1;
 if v_draft is null then return jsonb_build_object('error','media_not_initialised'); end if;

 if p_action='context' then
  select coalesce(jsonb_agg(jsonb_build_object('id',a->>'id','name',a->>'name') order by a->>'name'),'[]'::jsonb)
   into v_data from jsonb_array_elements(v_draft->'artists') a
   where p_auth_kind='owner' or a->>'id'=v_actor;
  return jsonb_build_object('role',p_auth_kind,'artists',v_data);
 end if;

 if p_action in ('lookup','commit','release_seal','cancel','review') then
   if coalesce(p_input->>'id','') !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
   then return jsonb_build_object('error','not_found'); end if;
   v_id:=(p_input->>'id')::uuid;
   select * into v_row from showdown_backstage.r2_assets where id=v_id for update;
   if not found then return jsonb_build_object('error','not_found'); end if;
   v_artist:=v_row.artist_id; v_kind:=v_row.kind;
 else
   v_artist:=p_input->>'artistId'; v_kind:=p_input->>'kind';
 end if;
 if v_artist is null or v_artist !~ '^[a-z0-9-]{1,64}$'
    or (p_auth_kind='artist' and v_artist<>v_actor)
 then return jsonb_build_object('error','not_found'); end if;
 select a->>'name' into v_name from jsonb_array_elements(v_draft->'artists') a where a->>'id'=v_artist;
 if v_name is null then return jsonb_build_object('error','not_found'); end if;
 select * into v_window from showdown_backstage.r2_mix_windows where artist_id=v_artist;
 v_window_open:=coalesce(v_window.opens_at<=v_now and v_now<v_window.closes_at,false);

 if p_action='set_window' or p_action='close_window' then
   if p_auth_kind<>'owner' then return jsonb_build_object('error','forbidden'); end if;
   if p_action='close_window' then
    delete from showdown_backstage.r2_mix_windows where artist_id=v_artist;
   else
    if coalesce(p_input->>'opensAt','') !~ '^[0-9]{13}$' or coalesce(p_input->>'closesAt','') !~ '^[0-9]{13}$'
     then return jsonb_build_object('error','invalid_request'); end if;
    v_opens:=(p_input->>'opensAt')::bigint; v_closes:=(p_input->>'closesAt')::bigint;
    if v_opens<v_now-300000 or v_closes<=v_now or v_closes<=v_opens or v_closes-v_opens>2592000000
      or v_closes>v_now+2592000000 then return jsonb_build_object('error','invalid_window'); end if;
    insert into showdown_backstage.r2_mix_windows(artist_id,opens_at,closes_at,changed_at,changed_by)
      values(v_artist,v_opens,v_closes,v_now,v_actor)
      on conflict(artist_id) do update set opens_at=excluded.opens_at,closes_at=excluded.closes_at,
         changed_at=excluded.changed_at,changed_by=excluded.changed_by;
   end if;
   insert into showdown_backstage.r2_audit(artist_id,actor_kind,actor,action,occurred_at)
     values(v_artist,p_auth_kind,v_actor,case when p_action='set_window' then 'window_set' else 'window_close' end,v_now);
   return jsonb_build_object('ok',true);
 end if;

 if p_action='list' then
   select coalesce(jsonb_agg(x.record order by x.created_at desc),'[]'::jsonb) into v_data from (
    select created_at,jsonb_build_object('id',id,'kind',kind,'contentType',content_type,'bytes',bytes,
      'status',status,'createdAt',created_at,'expiresAt',expires_at,
      'uploader',case when uploader_kind='artist' then 'Artist' else uploader end) record
    from showdown_backstage.r2_assets
    where artist_id=v_artist and (p_auth_kind='owner' or (uploader_kind='artist' and invite_hash=p_auth_hash))
    order by created_at desc limit 100
   ) x;
   return jsonb_build_object('artistId',v_artist,'artistName',v_name,'mixOpen',v_window_open,
     'window',case when v_window.artist_id is null then null else jsonb_build_object('opensAt',v_window.opens_at,'closesAt',v_window.closes_at) end,
     'assets',v_data);
 end if;

 if p_action='reserve' then
   if v_kind is null or v_kind not in ('mix','avatar','cover','gallery') then return jsonb_build_object('error','unsupported_media'); end if;
   if v_kind='mix' and not v_window_open then return jsonb_build_object('error','mix_window_closed'); end if;
   v_type:=p_input->>'contentType';
   if coalesce(p_input->>'id','') !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
      or coalesce(p_input->>'bytes','') !~ '^[0-9]{1,9}$' or coalesce(p_input->>'expiresAt','') !~ '^[0-9]{13}$'
      or v_type is null or p_input->>'consentVersion' is distinct from 'media-rights-v1' then return jsonb_build_object('error','invalid_request'); end if;
   v_id:=(p_input->>'id')::uuid; v_bytes:=(p_input->>'bytes')::bigint; v_exp:=(p_input->>'expiresAt')::bigint;
   if v_kind='mix' and v_type in ('audio/mpeg','audio/wav','audio/x-wav','audio/flac','audio/mp4','audio/aac') then v_max:=536870912;
   elsif v_kind='avatar' and v_type in ('image/jpeg','image/png','image/webp') then v_max:=12582912;
   elsif v_kind='cover' and v_type in ('image/jpeg','image/png','image/webp') then v_max:=20971520;
   elsif v_kind='gallery' and v_type in ('image/jpeg','image/png','image/webp') then v_max:=26214400;
   elsif v_kind='gallery' and v_type in ('video/mp4','video/webm') then v_max:=268435456;
   else return jsonb_build_object('error','unsupported_media'); end if;
   if v_bytes<12 or v_bytes>v_max or v_exp<=v_now or v_exp>v_now+1805000 then return jsonb_build_object('error','invalid_request'); end if;
   -- Keep a mix grant inside the explicit window. The caller must request another
   -- grant after an expired one; no receipt can be committed after the window closes.
   if v_kind='mix' then v_exp:=least(v_exp,v_window.closes_at); end if;
   if v_exp<=v_now+15000 then return jsonb_build_object('error','mix_window_closing'); end if;
   select count(*),coalesce(sum(bytes),0) into v_count,v_sum from showdown_backstage.r2_assets
    where artist_id=v_artist and created_at>v_now-86400000;
   if v_count>=10 or v_sum+v_bytes>2147483648 or
    (select count(*) from showdown_backstage.r2_assets where artist_id=v_artist and status='pending' and expires_at>v_now-86400000)>=3 or
    (select count(*) from showdown_backstage.r2_assets where created_at>v_now-86400000)>=200
    then return jsonb_build_object('error','upload_limit'); end if;
   insert into showdown_backstage.r2_assets(id,artist_id,kind,content_type,bytes,uploader_kind,uploader,invite_hash,consent_version,created_at,expires_at)
    values(v_id,v_artist,v_kind,v_type,v_bytes,p_auth_kind,v_actor,case when p_auth_kind='artist' then p_auth_hash end,'media-rights-v1',v_now,v_exp);
   insert into showdown_backstage.r2_audit(artist_id,media_id,actor_kind,actor,action,occurred_at)
     values(v_artist,v_id,p_auth_kind,v_actor,'reserve',v_now);
   return jsonb_build_object('ok',true,'expiresAt',v_exp);
 end if;

 v_own:=v_row.uploader_kind=p_auth_kind and v_row.uploader=v_actor
  and (p_auth_kind='owner' or v_row.invite_hash=p_auth_hash);
 if p_auth_kind='artist' and not v_own then return jsonb_build_object('error','not_found'); end if;
 if p_action='lookup' then
  -- Only a committed object is signable for reads. Rejected media is visible privately
  -- to owners, not the invite holder. No staging keys returned to a client.
  if p_input->>'mode'='read' then
   if v_row.status not in ('ready','approved','rejected') or (p_auth_kind='artist' and v_row.status='rejected')
    then return jsonb_build_object('error','media_not_ready'); end if;
  elsif p_input->>'mode'='complete' then
   if not v_own then return jsonb_build_object('error','not_found'); end if;
   if v_row.status='pending' then
    if v_kind='mix' and not v_window_open then return jsonb_build_object('error','mix_window_closed'); end if;
    if v_now>v_row.expires_at+86400000 then return jsonb_build_object('error','upload_expired'); end if;
    if coalesce(p_input->>'nonce','') !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
     then return jsonb_build_object('error','invalid_request'); end if;
    if v_row.seal_until>v_now then return jsonb_build_object('error','verification_in_progress'); end if;
    if v_row.seal_attempts>=3 then return jsonb_build_object('error','verification_limit'); end if;
    update showdown_backstage.r2_assets set seal_nonce=(p_input->>'nonce')::uuid,seal_until=v_now+300000,
       seal_attempts=seal_attempts+1 where id=v_row.id;
   elsif v_row.status not in ('ready','approved','rejected') then return jsonb_build_object('error','upload_expired'); end if;
  else return jsonb_build_object('error','invalid_request'); end if;
  return jsonb_build_object('record',jsonb_build_object('id',v_row.id,'artistId',v_artist,'kind',v_kind,
   'contentType',v_row.content_type,'bytes',v_row.bytes,'expiresAt',v_row.expires_at),'receipt',v_row.receipt,'status',v_row.status);
 end if;
 if p_action='release_seal' then
  if not v_own then return jsonb_build_object('error','not_found'); end if;
  if v_row.status='pending' and v_row.seal_nonce::text=p_input->>'nonce' then
   update showdown_backstage.r2_assets set seal_nonce=null,seal_until=null where id=v_row.id;
  end if;
  return jsonb_build_object('ok',true);
 end if;
 if p_action='commit' then
  if not v_own then return jsonb_build_object('error','not_found'); end if;
  if v_row.status in ('ready','approved','rejected') then return jsonb_build_object('mediaId',v_row.id,'status',v_row.status); end if;
  if v_row.status<>'pending' or v_now>v_row.expires_at+86400000 then return jsonb_build_object('error','upload_expired'); end if;
  if v_kind='mix' and not v_window_open then return jsonb_build_object('error','mix_window_closed'); end if;
  if v_row.seal_nonce is null or v_row.seal_nonce::text is distinct from p_input->>'nonce' or v_row.seal_until<=v_now
   then return jsonb_build_object('error','verification_in_progress'); end if;
  v_receipt:=p_input->'receipt';
  if jsonb_typeof(v_receipt) is distinct from 'object' or v_receipt->>'mediaId' is distinct from v_row.id::text
   or coalesce(v_receipt->>'sealId','') !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
   or coalesce(v_receipt->>'etag','') !~ '^"[a-fA-F0-9-]{1,128}"$'
   or v_receipt->>'bytes' is distinct from v_row.bytes::text
   or v_receipt->>'contentType' is distinct from v_row.content_type then return jsonb_build_object('error','invalid_receipt'); end if;
  update showdown_backstage.r2_assets set status='ready',seal_nonce=null,seal_until=null,receipt=jsonb_build_object('mediaId',v_row.id,'sealId',v_receipt->>'sealId',
     'etag',v_receipt->>'etag','bytes',v_row.bytes,'contentType',v_row.content_type) where id=v_row.id;
  insert into showdown_backstage.r2_audit(artist_id,media_id,actor_kind,actor,action,occurred_at)
   values(v_artist,v_row.id,p_auth_kind,v_actor,'complete',v_now);
  return jsonb_build_object('mediaId',v_row.id,'status','ready');
 end if;
 if p_action='cancel' then
  if not v_own and p_auth_kind<>'owner' then return jsonb_build_object('error','not_found'); end if;
  if v_row.status='cancelled' then return jsonb_build_object('ok',true); end if;
  if v_row.status<>'pending' then return jsonb_build_object('error','invalid_state'); end if;
  update showdown_backstage.r2_assets set status='cancelled',seal_nonce=null,seal_until=null where id=v_row.id;
  insert into showdown_backstage.r2_audit(artist_id,media_id,actor_kind,actor,action,occurred_at)
   values(v_artist,v_row.id,p_auth_kind,v_actor,'cancel',v_now);
  return jsonb_build_object('ok',true);
 end if;
 if p_action='review' then
  if p_auth_kind<>'owner' then return jsonb_build_object('error','forbidden'); end if;
  v_new_status:=p_input->>'status';
  if v_new_status is null or v_new_status not in ('approved','rejected') or v_row.status not in ('ready','approved','rejected')
    then return jsonb_build_object('error','invalid_state'); end if;
  if v_row.status=v_new_status then return jsonb_build_object('ok',true); end if;
  update showdown_backstage.r2_assets set status=v_new_status,reviewed_by=v_actor,reviewed_at=v_now where id=v_row.id;
  insert into showdown_backstage.r2_audit(artist_id,media_id,actor_kind,actor,action,occurred_at)
   values(v_artist,v_row.id,p_auth_kind,v_actor,case when v_new_status='approved' then 'approve' else 'reject' end,v_now);
  return jsonb_build_object('ok',true);
 end if;
 return jsonb_build_object('error','invalid_request');
end $$;

create function public.showdown_media_v1(p_action text,p_auth_kind text,p_auth_hash text,p_input jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
 select showdown_backstage.media_dispatch($1,$2,$3,$4);
$$;
revoke all on function showdown_backstage.media_dispatch(text,text,text,jsonb),public.showdown_media_v1(text,text,text,jsonb)
 from public,anon,authenticated,service_role;
grant usage on schema showdown_backstage to anon;
grant execute on function showdown_backstage.media_dispatch(text,text,text,jsonb),public.showdown_media_v1(text,text,text,jsonb) to anon;
notify pgrst,'reload schema';
commit;

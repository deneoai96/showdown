-- Additive to the 29 December Backstage deployment. No changes to the original
-- gate, dispatch, invitations, audit history, roster, draft or publication.
begin;
create table showdown_backstage.receipts(
 hash text primary key check(hash ~ '^[a-f0-9]{64}$'),
 expires bigint not null
);
create index receipts_expiry on showdown_backstage.receipts(expires);
alter table showdown_backstage.receipts enable row level security;
revoke all on table showdown_backstage.receipts from public,anon,authenticated,service_role;

-- Same transaction as the invitation's one-time submission and existing audit
-- trigger. A receipt contains no card, portrait, artist identifier or raw token.
create function showdown_backstage.record_receipt() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 delete from showdown_backstage.receipts
 where expires <= (extract(epoch from clock_timestamp())*1000)::bigint;
 insert into showdown_backstage.receipts(hash,expires) values(new.hash,new.expires);
 return new;
end $$;
create trigger record_receipt after update of suggestion on showdown_backstage.invites
for each row when(new.suggestion is not null and old.suggestion is null)
execute function showdown_backstage.record_receipt();

-- The same independent Pages-only gate as the existing dispatch. A narrow
-- lookup deliberately does not return private details, invitation state or IDs.
create function showdown_backstage.receipt(p_hash text) returns boolean
language plpgsql volatile security definer set search_path='' as $$
declare header text;
begin
 header:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-showdown-backstage';
 if header is null or header !~ '^[a-f0-9]{64}$' or not exists(
   select 1 from showdown_backstage.gate where singleton
     and key_sha256=encode(sha256(convert_to(header,'UTF8')),'hex')
 ) then raise exception 'Backstage access denied' using errcode='42501'; end if;
 if p_hash is null or p_hash !~ '^[a-f0-9]{64}$' then return false; end if;
 return exists(select 1 from showdown_backstage.receipts
  where hash=p_hash and expires>(extract(epoch from clock_timestamp())*1000)::bigint);
end $$;
create function public.showdown_backstage_receipt_v1(p_hash text) returns boolean
language sql volatile security invoker set search_path='' as $$
 select showdown_backstage.receipt($1);
$$;
revoke all on function showdown_backstage.record_receipt(),showdown_backstage.receipt(text),
 public.showdown_backstage_receipt_v1(text) from public,anon,authenticated,service_role;
grant execute on function showdown_backstage.receipt(text),public.showdown_backstage_receipt_v1(text) to anon;
notify pgrst, 'reload schema';
commit;

-- Apply as the database owner. Keep showdown_private outside the exposed schemas.
-- Provision the header digest separately. Until then both RPCs fail closed.
begin;
create schema showdown_private;
revoke all on schema showdown_private from public, anon, authenticated;

create table showdown_private.interest_gate (
  singleton boolean primary key default true check (singleton),
  key_sha256 text not null check (key_sha256 ~ '^[0-9a-f]{64}$')
);
create table showdown_private.interest (
  id uuid primary key default gen_random_uuid(),
  artist_name text not null check (length(artist_name) between 1 and 80),
  city text not null check (length(city) between 1 and 80),
  email text not null unique check (email = lower(email) and length(email) between 3 and 254),
  consented_at timestamptz not null default statement_timestamp(),
  consent_version text not null default 'next-showdown-v1',
  attempts smallint not null default 1 check (attempts between 1 and 3),
  last_attempt_at timestamptz not null default statement_timestamp(),
  sent_at timestamptz
);
comment on column showdown_private.interest.consent_version is
  'next-showdown-v1: I agree to the SHOWDOWN organisers storing my details and emailing me only to confirm my interest and share entry updates for the next SHOWDOWN.';
create table showdown_private.interest_limits (
  slot timestamptz not null,
  bucket text not null check (bucket ~ '^[0-9a-f]{64}$'),
  hits smallint not null check (hits between 1 and 10),
  primary key (slot, bucket)
);
alter table showdown_private.interest_gate enable row level security;
alter table showdown_private.interest enable row level security;
alter table showdown_private.interest_limits enable row level security;
revoke all on all tables in schema showdown_private from public, anon, authenticated;

create function showdown_private.interest_authorized() returns boolean
language plpgsql stable security invoker set search_path = '' as $$
declare
  header text;
begin
  header := nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-showdown-interest';
  return header is not null and header ~ '^[0-9a-f]{64}$' and exists (
    select 1 from showdown_private.interest_gate
    where key_sha256 = encode(sha256(convert_to(header, 'UTF8')), 'hex')
  );
exception when invalid_text_representation then return false;
end;
$$;

create function showdown_private.submit_interest(
  p_artist_name text, p_city text, p_email text, p_consent boolean, p_bucket text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  -- Trim Unicode spaces consistently across database locales. Reject controls below.
  spaces constant text := U&'\0020\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\202f\205f\3000\feff';
  artist text := btrim(coalesce(p_artist_name, ''), spaces);
  location text := btrim(coalesce(p_city, ''), spaces);
  address text := lower(btrim(coalesce(p_email, ''), spaces));
  stamp timestamptz := statement_timestamp();
  period_start timestamptz := date_bin('15 minutes', stamp, timestamptz '2000-01-01 00:00:00+00');
  registration_id uuid;
  result text := 'created';
begin
  if not showdown_private.interest_authorized() or p_consent is not true
     or p_bucket is null or p_bucket !~ '^[0-9a-f]{64}$'
     or length(artist) not between 1 and 80 or length(location) not between 1 and 80
     or (artist || location || address) ~ U&'[\0001-\001f\007f-\009f\2028\2029]'
     or strpos(artist || location || address, chr(8212)) > 0
     or length(address) > 254 or length(split_part(address, '@', 1)) > 64
     or address ~ '^[.]|[.][.]|[.]@'
     or address !~ '^[a-z0-9.!#$%&''*+/=?^_`{|}~-]+@[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?([.][a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'
  then return '{"status":"invalid"}'; end if;

  -- Serialise this short admission step so concurrent requests share the same caps.
  -- The edge sends a rotating HMAC. No IP or bucket is linked to a registration.
  perform pg_advisory_xact_lock(20261229, 113500);
  delete from showdown_private.interest_limits where slot < period_start;
  if (select sum(hits) >= 200 or max(hits) filter (where bucket = p_bucket) >= 10
      from showdown_private.interest_limits where slot = period_start)
  then return '{"status":"limited"}'; end if;
  insert into showdown_private.interest_limits as l (slot, bucket, hits)
    values (period_start, p_bucket, 1)
    on conflict (slot, bucket) do update set hits = l.hits + 1;

  insert into showdown_private.interest (artist_name, city, email)
    values (artist, location, address)
    on conflict (email) do nothing returning id into registration_id;
  if not found then
    -- Retry only with the same provider idempotency key and the original address.
    update showdown_private.interest
      set attempts = attempts + 1, last_attempt_at = stamp
      where email = address and sent_at is null and attempts < 3
        and consented_at > stamp - interval '23 hours'
        and last_attempt_at <= stamp - interval '60 seconds'
      returning id, email into registration_id, address;
    if not found then return '{"status":"duplicate"}'; end if;
    result := 'pending';
  end if;
  return jsonb_build_object('status', result, 'id', registration_id, 'email', address);
end;
$$;

create function showdown_private.mark_interest_sent(p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not showdown_private.interest_authorized() then return false; end if;
  update showdown_private.interest set sent_at = coalesce(sent_at, statement_timestamp())
    where id = p_id;
  return found;
end;
$$;

create function public.submit_showdown_interest(
  p_artist_name text, p_city text, p_email text, p_consent boolean, p_bucket text
) returns jsonb language sql security invoker set search_path = '' as $$
  select showdown_private.submit_interest($1, $2, $3, $4, $5);
$$;
create function public.mark_showdown_interest_sent(p_id uuid)
returns boolean language sql security invoker set search_path = '' as $$
  select showdown_private.mark_interest_sent($1);
$$;

revoke all on all functions in schema showdown_private from public, anon, authenticated;
revoke all on function public.submit_showdown_interest(text,text,text,boolean,text),
  public.mark_showdown_interest_sent(uuid) from public, anon, authenticated;
-- Some Supabase projects grant service_role execution on new public functions.
do $$
begin
  if to_regrole('service_role') is not null then
    revoke all on function public.submit_showdown_interest(text,text,text,boolean,text),
      public.mark_showdown_interest_sent(uuid) from service_role;
  end if;
end;
$$;
grant usage on schema showdown_private to anon;
grant execute on function showdown_private.submit_interest(text,text,text,boolean,text),
  showdown_private.mark_interest_sent(uuid), public.submit_showdown_interest(text,text,text,boolean,text),
  public.mark_showdown_interest_sent(uuid) to anon;
commit;

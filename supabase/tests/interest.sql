-- Run as the owner against a disposable database just after the migration.
-- All addresses are fictitious. No network requests, secrets or persistent fixtures.
begin;
do $test$
declare
  token text := encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex');
  headers text := jsonb_build_object('x-showdown-interest', token)::text;
  bucket text := repeat('b', 64);
  reply jsonb;
  original uuid;
  reader text;
  fault text;
  input record;
  n int;
begin
  if exists (select from showdown_private.interest_gate)
     or exists (select from showdown_private.interest)
     or exists (select from showdown_private.interest_limits)
  then raise exception 'Requires an empty test database'; end if;

  perform set_config('request.headers', headers, true);
  set local role anon;
  if public.submit_showdown_interest('DJ','Melbourne','dj@example.com',true,bucket)
     is distinct from '{"status":"invalid"}'::jsonb
  then raise exception 'Unconfigured gate failed open'; end if;
  reset role;
  insert into showdown_private.interest_gate (key_sha256)
    values (encode(sha256(convert_to(token, 'UTF8')), 'hex'));

  set local role anon;
  foreach fault in array array['','{','{}',jsonb_build_object('x-showdown-interest',bucket)::text] loop
    perform set_config('request.headers', fault, true);
    if public.submit_showdown_interest('DJ','Melbourne','dj@example.com',true,bucket)
       is distinct from '{"status":"invalid"}'::jsonb
    then raise exception 'Invalid header accepted'; end if;
  end loop;
  perform set_config('request.headers', headers, true);
  for input in select * from (values
    (null,'Melbourne','dj@example.com',true,bucket),
    ('  ','Melbourne','dj@example.com',true,bucket),
    (chr(160),'Melbourne','dj@example.com',true,bucket),
    ('DJ',chr(8195),'dj@example.com',true,bucket),
    ('DJ'||chr(133),'Melbourne','dj@example.com',true,bucket),
    ('DJ',null,'dj@example.com',true,bucket),
    ('DJ','  ','dj@example.com',true,bucket),
    ('DJ','Melbourne',null,true,bucket),
    ('DJ','Melbourne','dj@example.com',null,bucket),
    ('DJ','Melbourne','dj@example.com',false,bucket),
    ('DJ','Melbourne','dj@example.com',true,null),
    ('DJ','Melbourne','dj@example.com',true,upper(bucket)),
    ('DJ','Melbourne','dj@example.com',true,left(bucket,63)),
    (repeat('x',81),'Melbourne','dj@example.com',true,bucket),
    ('DJ',repeat('x',81),'dj@example.com',true,bucket),
    ('DJ','Melbourne',repeat('x',64)||'@'||repeat(repeat('x',62)||'.',3)||'au',true,bucket),
    ('DJ','Melbourne','bad@@example.com',true,bucket),
    ('DJ','Melbourne','bad..name@example.com',true,bucket),
    ('DJ','Melbourne','bad@example',true,bucket),
    ('DJ','Melbourne',E'dj@example.com\n',true,bucket),
    ('DJ'||chr(8212),'Melbourne','dj@example.com',true,bucket),
    ('DJ',E'City\tName','dj@example.com',true,bucket)
  ) v(artist,city,email,consent,b) loop
    if public.submit_showdown_interest(input.artist,input.city,input.email,input.consent,input.b)
       is distinct from '{"status":"invalid"}'::jsonb
    then raise exception 'Invalid submission accepted: %', input; end if;
  end loop;
  reset role;
  if exists (select from showdown_private.interest_limits) or exists (select from showdown_private.interest)
  then raise exception 'Invalid input wrote data'; end if;

  set local role anon;
  reply := public.submit_showdown_interest(' DJ ',' Melbourne ',' DJ@Example.COM ',true,bucket);
  original := (reply->>'id')::uuid;
  if original is null or reply is distinct from jsonb_build_object('status','created','id',original,'email','dj@example.com')
  then raise exception 'Unexpected first result'; end if;
  if public.submit_showdown_interest('Other','Perth','dj@example.com',true,bucket)
     is distinct from '{"status":"duplicate"}'::jsonb
  then raise exception 'Immediate retry accepted'; end if;
  perform set_config('request.headers', '{}', true);
  if public.mark_showdown_interest_sent(original) is distinct from false
  then raise exception 'Unauthorised mark succeeded'; end if;
  perform set_config('request.headers', headers, true);
  reset role;
  for n in 2..4 loop
    update showdown_private.interest set last_attempt_at = statement_timestamp() - interval '61 seconds';
    set local role anon;
    reply := public.submit_showdown_interest('Other','Perth','DJ@example.com',true,bucket);
    if n <= 3 and reply is distinct from jsonb_build_object('status','pending','id',original,'email','dj@example.com')
    then raise exception 'Retry lost original identity'; end if;
    if n = 4 and reply is distinct from '{"status":"duplicate"}'::jsonb
    then raise exception 'Exceeded retry budget'; end if;
    reset role;
  end loop;
  if not exists (select from showdown_private.interest where id = original and artist_name = 'DJ'
    and city = 'Melbourne' and email = 'dj@example.com' and consent_version = 'next-showdown-v1'
    and consented_at is not null and sent_at is null and attempts = 3)
  then raise exception 'Details changed on duplicate'; end if;

  set local role anon;
  reply := public.submit_showdown_interest('Two','Melbourne','two@example.com',true,bucket);
  if public.mark_showdown_interest_sent((reply->>'id')::uuid) is distinct from true
     or public.mark_showdown_interest_sent(gen_random_uuid()) is distinct from false
  then raise exception 'Mark result incorrect'; end if;
  perform public.submit_showdown_interest('Three','Melbourne','three@example.com',true,bucket);
  reset role;
  update showdown_private.interest set last_attempt_at = statement_timestamp() - interval '2 minutes';
  update showdown_private.interest set consented_at = statement_timestamp() - interval '23 hours'
    where email = 'three@example.com';
  set local role anon;
  foreach reader in array array['two@example.com','three@example.com'] loop
    if public.submit_showdown_interest('Other','Perth',reader,true,bucket)
       is distinct from '{"status":"duplicate"}'::jsonb
    then raise exception 'Sent or expired interest retried'; end if;
  end loop;
  if public.submit_showdown_interest('Four','Perth','four@example.com',true,bucket)->>'status'
     is distinct from 'created' then raise exception 'Tenth request should succeed'; end if;
  if public.submit_showdown_interest('Five','Perth','five@example.com',true,bucket)
     is distinct from '{"status":"limited"}'::jsonb
  then raise exception 'Bucket cap failed'; end if;
  for n in 1..190 loop
    if public.submit_showdown_interest('DJ','Melbourne','dj@example.com',true,lpad(n::text,64,'0'))
       is distinct from '{"status":"duplicate"}'::jsonb
    then raise exception 'Other buckets limited early'; end if;
  end loop;
  if public.submit_showdown_interest('Five','Perth','five@example.com',true,repeat('c',64))
     is distinct from '{"status":"limited"}'::jsonb
  then raise exception 'Global cap failed'; end if;
  reset role;
  if (select count(*) from showdown_private.interest) <> 4 then raise exception 'Unexpected writes'; end if;
  update showdown_private.interest_limits set slot = slot - interval '15 minutes';
  set local role anon;
  if public.submit_showdown_interest('DJ','Melbourne','dj@example.com',true,bucket)
     is distinct from '{"status":"duplicate"}'::jsonb
  then raise exception 'Previous slot still counted'; end if;
  reset role;
  if (select count(*) from showdown_private.interest_limits) <> 1 then raise exception 'Cleanup failed'; end if;

  set local role authenticated;
  begin
    perform public.submit_showdown_interest('DJ','Perth','dj@example.com',true,bucket);
    raise exception 'Authenticated role can submit';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.mark_showdown_interest_sent(original);
    raise exception 'Authenticated role can mark';
  exception when insufficient_privilege then null;
  end;
  reset role;
  foreach reader in array array['anon','authenticated'] loop
    if exists (select from pg_class where relnamespace = 'showdown_private'::regnamespace
        and relkind = 'r' and (not relrowsecurity or
        has_table_privilege(reader,oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')))
    then raise exception 'Table privileges or RLS unsafe for %', reader; end if;
    -- Simulate accidentally granting table access. RLS must still block every row.
    execute format('grant usage on schema showdown_private to %I',reader);
    execute format('grant select,insert,update,delete on all tables in schema showdown_private to %I',reader);
    execute format('set local role %I',reader);
    if exists (select from showdown_private.interest) or exists (select from showdown_private.interest_gate)
       or exists (select from showdown_private.interest_limits)
    then raise exception 'RLS exposed data to %', reader; end if;
    begin
      insert into showdown_private.interest(artist_name,city,email) values ('X','Y','z@example.com');
      raise exception 'RLS allowed direct insert';
    exception when insufficient_privilege then null;
    end;
    update showdown_private.interest set city = 'X';
    if found then raise exception 'RLS allowed direct update'; end if;
    delete from showdown_private.interest;
    if found then raise exception 'RLS allowed direct delete'; end if;
    reset role;
  end loop;
end;
$test$;
rollback;

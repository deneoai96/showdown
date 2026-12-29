-- Run on an isolated database as the owner, immediately after the migration.
begin;
insert into public.showdown_events
  (slug, city, venue, address, starts_at, ends_at, ticket_url, contestant_count, round_count)
select 'unpublished-test', city, venue, address, starts_at, ends_at, ticket_url, contestant_count, round_count
from public.showdown_events where slug = 'melbourne-2027';

do $checks$
declare
  reader text;
  statement text;
begin
  if not exists (select 1 from public.showdown_events where slug = 'unpublished-test' and not published)
    then raise exception 'Expected a draft fixture'; end if;
  foreach reader in array array['anon', 'authenticated'] loop
    execute format('set local role %I', reader);
    if exists (select 1 from public.showdown_events where slug = 'unpublished-test')
      then raise exception '% can read drafts', reader; end if;
    if not exists (
      select 1 from public.showdown_events where slug = 'melbourne-2027'
        and starts_at = '2027-01-23 06:00:00+00' and ends_at = '2027-01-23 15:00:00+00'
        and contestant_count = 25 and round_count = 5
    ) then raise exception '% cannot see the expected public event', reader; end if;
    foreach statement in array array[
      'insert into public.showdown_events select * from public.showdown_events',
      'update public.showdown_events set published = false',
      'delete from public.showdown_events',
      'truncate public.showdown_events'
    ] loop
      begin
        execute statement;
        raise exception '% permitted for %', statement, reader;
      exception when insufficient_privilege then null;
      end;
    end loop;
    reset role;
  end loop;
end;
$checks$;
rollback;

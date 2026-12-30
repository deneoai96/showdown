-- Run as project owner before migration. A missing events table also stops the check.
-- Only the published Melbourne listing and catalog metadata are inspected.
with event_check as (
  select count(*) = 1 and count(*) filter (where
    city = 'Melbourne' and venue = 'QQQ ST. Park'
    and address = '2 Peel St, Collingwood VIC 3066'
    and starts_at = timestamptz '2027-01-23 17:00:00+11'
    and ends_at = timestamptz '2027-01-24 02:00:00+11'
    and ticket_url = 'https://ra.co/events/2581346'
    and contestant_count = 25 and round_count = 5
  ) = 1 as published_event_ok
  from public.showdown_events where slug = 'melbourne-2027' and published
), checks as (
  select published_event_ok,
    to_regnamespace('showdown_backstage') is null as schema_absent,
    not exists (
      select 1 from pg_catalog.pg_proc
      where pronamespace = 'public'::regnamespace and proname = 'showdown_backstage_v1'
    ) as rpc_name_free,
    to_regrole('anon') is not null and to_regrole('authenticated') is not null as client_roles_present
  from event_check
)
select published_event_ok and schema_absent and rpc_name_free and client_roles_present as ready_to_migrate,
       checks.*
from checks;

-- One public schedule. Keep entrant data, ballots and private notes out of it.
create table public.showdown_events (
  slug text primary key check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  city text not null check (btrim(city) <> ''),
  venue text not null check (btrim(venue) <> ''),
  address text not null check (btrim(address) <> ''),
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  ticket_url text not null check (ticket_url ~ '^https://ra[.]co/events/[0-9]+$'),
  contestant_count integer not null check (contestant_count > 0),
  round_count integer not null check (round_count > 0),
  published boolean not null default false
);

alter table public.showdown_events enable row level security;
revoke all privileges on table public.showdown_events from public, anon, authenticated;
grant select on table public.showdown_events to anon, authenticated;
create policy read_published_events on public.showdown_events
  for select to anon, authenticated using (published);

-- Resident Advisor event 2581346, local Melbourne time including daylight saving.
insert into public.showdown_events
  (slug, city, venue, address, starts_at, ends_at, ticket_url, contestant_count, round_count, published)
values
  ('melbourne-2027', 'Melbourne', 'QQQ ST. Park', '2 Peel St, Collingwood VIC 3066',
   '2027-01-23 17:00:00+11', '2027-01-24 02:00:00+11', 'https://ra.co/events/2581346', 25, 5, true);

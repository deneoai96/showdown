# Backstage deployment

See [the Supabase release guide](../docs/supabase-deploy.md) for the new, separate Backstage schema. On the existing SHOWDOWN project, leave the event and interest migrations below intact.

# SHOWDOWN event schedule

Apply the event migration in `migrations/20261229004752_showdown_events.sql` once to the SHOWDOWN project. Confirm that `public.showdown_events` is unused beforehand. If using the dashboard SQL Editor, execute the complete file as one transaction. The file deliberately stops if a table already exists.

The public Data API must expose the `public` schema. A publishable key can read published listings at `/rest/v1/showdown_events?slug=eq.melbourne-2027`. Keep service keys and database passwords out of the website. Only store public event details in this table.

Edit listings as an administrator. Rows default to unpublished. The initial listing uses the [Melbourne event](https://ra.co/events/2581346) and stores absolute times. Display them in `Australia/Melbourne`. Ticket URLs are limited to Resident Advisor event pages for this release.

For a regression check, run `tests/access.sql` as the owner in a disposable PostgreSQL database with roles `anon` and `authenticated`, immediately after applying the migration. It creates a temporary draft, verifies both roles, and rolls back the fixture.

## Private interest register

Apply `migrations/20261229113500_showdown_interest.sql` once as owner. Keep `showdown_private` out of exposed schemas. In the Dashboard Table Editor select that schema and the `interest` table. The public event snapshot never includes this information.

Generate a fresh 32 byte random value encoded as 64 lowercase hex characters for the encrypted Pages secret `SHOWDOWN_INTEREST_KEY`. Only store the lowercase SHA-256 digest of the ASCII hex string in `showdown_private.interest_gate.key_sha256` on its single row. No credential or digest belongs in source control. Without the corresponding header, both intake functions refuse the request. No service key is needed.

Run `tests/interest.sql` as the owner on an empty disposable database with the migration applied, before provisioning the real digest. It exercises private access, authorisation, consent, duplicate handling, bounded retries and request limits. All fixtures roll back.

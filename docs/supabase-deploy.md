# SHOWDOWN Backstage on Supabase

The website still runs on the existing Cloudflare Pages project. This release uses Supabase PostgreSQL for the Backstage records, publication history and access controls. The public artist links, guest clients, account groups and email sender stay unchanged. No new D1 database is needed.

## Before changing production

Open [the SHOWDOWN SQL Editor](https://supabase.com/dashboard/project/tnagrhznsoieoqozeycw/sql/new) using the signed-in owner session. Check project name SHOWDOWN and reference `tnagrhznsoieoqozeycw` against the website. Confirm that `showdown_backstage` is absent from the exposed Data API schemas. Only the restricted public wrapper needs to be reachable through the existing Data API.

1. Inspect the schema inventory without opening registration rows. Run [the preflight](../supabase/tests/backstage-preflight.sql). Proceed only if the single row says `ready_to_migrate = true`. If there is already a Backstage schema or RPC, inspect the existing deployment first.
2. Run the complete [Backstage migration](../supabase/migrations/20261229112035_showdown_backstage.sql) in a single transaction. Apply only this file in the existing project. The other migrations describe the pre-existing event and DJ interest services. Do not replay them. The migration is additive and fails if the schema exists.
3. Run [the structure check](../supabase/tests/backstage-check.sql). Expect `structure_ready = true`, eight private tables with row level security, zero accessible client tables and both functions correctly restricted. Run [the gate status check](../supabase/tests/backstage-gate.sql). Both flags should be false for a fresh installation. Until provisioned, the gate denies all calls.
4. Generate a new independent 32-byte random secret in an approved secret manager and encode it as 64 lowercase hex characters. In Cloudflare Pages store the text in the encrypted production secret `SHOWDOWN_BACKSTAGE_KEY`. Keep it out of public variables, source, SQL history and conversation. Do not reuse the email, interest, Supabase or R2 credentials. Do not set a D1 binding called BACKSTAGE alongside the new secret.
5. Compute SHA-256 locally over the UTF-8 bytes of the exact lowercase hex text with no newline. Keep only its lowercase hex digest for the database. In Supabase, add one private row to `showdown_backstage.gate` with `singleton` true and `key_sha256` equal to that digest. Keep the private schema unexposed. The raw secret must never be pasted into the SQL editor. Confirm the gate status is true. An existing gate must never be overwritten as a setup step.
6. Before switching the website, run `node tools/check-backstage.mjs` from a trusted server context with the two existing Supabase settings and the new secret supplied securely. This checks only the public projection over the real RPC. Verify the existing `RESEND_API_KEY` and `SHOWDOWN_INTEREST_KEY` remain configured. No service role key, Supabase Auth account changes or DNS edits are required.

## Publish and verify

Deploy the reviewed website and Functions together from the current SHOWDOWN repository. Use the [Melbourne guide](melbourne.md) for build details, an owner sign-in check for each owner group, live smoke checks, rollback and manual publishing. Keep the 25 approved names, 25 Instagram URLs and 16 SoundCloud URLs. Never import the fictional rehearsal schedule.

If the gate or release fails before activation, leave the verified production site serving its current static lineup. The empty private schema can remain in place. Do not delete production tables. If a release was already edited, verify the latest published or withdrawn state before rolling back the public site. Keep the server credential distinct across environments and back up the database. An old D1 instance with data needs a separate, reviewed data migration. This release assumes a fresh Backstage deployment.

## Offline verification

```sh
npm ci
npm test
node --test shared/qa/*.test.mjs
npm run build
npm install --prefix .wrangler/pg --no-save @electric-sql/pglite@0.6.4
npm install --prefix .wrangler/qa --no-save wrangler@4.177.0 miniflare@5.20261217.1
node tools/qa/postgres.mjs
QA_POSTGRES=.wrangler/pg node tools/qa/worker.mjs
```

Use Node 24 and run these commands from the source root. The PostgreSQL harness exercises the actual migration and the Pages request handlers. The worker suite compiles Pages Functions and verifies the old interest schema alongside the new database, RLS, permissions, event checks, authentication, invitations and the guest release. The PostgREST transport and emails are mocked. Local PostgreSQL runs on a single connection. Live routing, multi-connection behaviour, actual inbox delivery and production credentials need separate verification.

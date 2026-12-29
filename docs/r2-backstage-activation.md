# SHOWDOWN R2 · Backstage activation and verification

## What this implementation provides

This is built against the approved Backstage release archive (source commit
`d27c15bbe5c111181e40057d0cc0aa845e152303`), not a speculative Supabase Auth role.
Backstage has an HttpOnly, Secure, SameSite=Strict owner session cookie and a
single-use, artist-scoped review invitation. The private media RPC hashes the
existing credentials and checks their current database records at every action.
An owner can select any artist in the canonical desk roster. An active invitation
can only manage media for the linked artist, and only the files uploaded through
that exact invitation. It cannot see an organiser's private files or another act.

- `showdown-mixes`: direct, private original audio upload.
- `showdown-artist-media`: direct, private portrait, cover, gallery image/video upload.
- Private PostgreSQL ledger, explicit artist association, uploader audit,
  rights-consent version, quotas, owner review, cancellable pending reservations,
  and bounded sealing leases. Approval means **private approval**, never publication.
- `/admin/media/`: media studio for the two owner groups; invite-only artist mode
  uses a fragment token, immediately removed from the address bar. The owner
  opens a mix window individually; no default deadline or open submission rule.
- Same-origin API and direct browser PUTs. No client-side Cloudflare credentials,
  no storage public URLs, no anonymous upload endpoint, no Supabase service-role key.

**Important scope:** the existing Backstage card's legacy compressed portrait
picker and public portrait projection remain unchanged; the new media studio
stores new profile media in R2 and links it privately to the artist. Public
profile publishing needs a sanitised image/derivative and explicit publication
mapping before replacing that legacy picker. The uploaded audio is not judged,
publicly streamed, or checked for duration/codec by this release. General
applicants not yet in the desk and native-app sign-in need a separate identity
and application contract. The media studio button opens a separate tab so
unsaved existing profile edits are preserved.

## Production prerequisite (verified on 29 December 2026)

Cloudflare R2 is configured with two private Standard buckets in Oceania,
bucket-scoped encrypted production secrets, restricted CORS and staging-only
48-hour lifecycle expiry. The current live Supabase project
`tnagrhznsoieoqozeycw` does **not** yet contain the canonical Backstage schema.
Do not apply the media migration, enable the feature, or deploy the Backstage
release over newer main changes until the Backstage owner has landed and
verified their release. The existing Pages site and interest flow remain live
and untouched by this draft.

## Merge safely

1. Integrate the current Backstage release into the latest main preserving
   newer event directions, profiles, and guest/native changes. Verify its
   gate, owner identities, artist review, and existing interest API.
2. Merge this R2 branch only after resolving the package manifest with the
   Backstage version (keep its existing scripts/engine and add exact
   `aws4fetch@1.0.20`, regenerate lockfile). Do not replace the whole checkout
   with the older release archive.
3. The small `docs/r2-backstage-activation.patch` is against the approved
   Backstage release. From the canonical merged source, run
   `git apply --check docs/r2-backstage-activation.patch`; if it passes,
   apply it. If the admin app evolved, make its equivalent changes
   instead: add the media studio button to the owner and artist profile UI,
   allow `/api/media/*` alongside all existing exact Pages routes, and
   update the allowlist regression test. This patch intentionally does not
   overwrite the current main's admin app or routing. Keep the narrow R2
   S3 hostname in `vercel.json` CSP: connect-src, img-src and media-src
   require it. No wildcard R2 origin.
4. Run the Backstage schema preflight and confirm its gate is configured.
   Then apply only `supabase/migrations/20261229120912_showdown_r2_media.sql`
   as an additive migration. Use the project's migration mechanism and check
   that RLS is enabled, no clients have table/sequence grants and the private
   dispatcher is accessible only through the existing server gate. No seed
   inserts, existing schema drops, or role changes are necessary.
5. Deploy the combined source with `SHOWDOWN_MEDIA_ENABLED` unset/false
   (503 kill switch), not to an unverified preview with production keys.
   Recheck public lineup, interest and both owner logins. Verify the new
   migration and existing Backstage gate, in a test environment first.
6. Enable `SHOWDOWN_MEDIA_ENABLED=true` **only after** validation of the
   actual production deployment; Pages settings take effect on the next
   deploy. Use a synthetic upload under an approved temporary fixture/
   invitation, not a real competitor, and no real email dispatch.
   If verification fails, remove the flag and deploy the last verified build.
   Keep buckets and existing media intact.

## Tests

Run from the combined checkout:

```sh
npm ci
npm test
node --test shared/qa/*.test.mjs
npm run build
npm install --prefix .wrangler/pg --no-save @electric-sql/pglite@0.6.4
node tools/qa/postgres.mjs
node tools/qa/r2-postgres.mjs
npm install --prefix .wrangler/qa --no-save wrangler@4.177.0 miniflare@5.20261217.1
QA_POSTGRES=.wrangler/pg node tools/qa/worker.mjs
# optional local Playwright with a real Chromium executable:
CHROMIUM_PATH=/path/to/chromium python tools/qa/r2-browser.py
```

The combined release passed 54 website tests (includes 10 R2 mock tests),
130 shared checks, the original PostgreSQL suite (26 operation types),
41 new PostgreSQL/HTTP checks, the static build, and the compiled Pages Worker
with both owner groups. All data and R2 responses are synthetic/mocked.
The local Chromium executable was unavailable, so the browser smoke ran in
an isolated checkout using installed Chrome on the 4070 Ti. Both desktop
owner (1280px) and mobile artist (390px) passed the direct PUT, private
preview, permission, and horizontal-overflow checks with mocked R2. Do not
represent any of these as live R2 PUT/conditional-copy/Range/Content-Length
or production permission proof.

## Before opening the event

- Confirm actual upload eligibility and mix deadline (currently closed by
  default). Register competitors with the canonical application model if
  not on the 25-artist roster; do not invent new approvals.
- Exercise actual browser PUT and Content-Length signatures, MIME and signed
  origin, 512 MiB boundary, network interruption, HEAD/Range/conditional copy,
  expiry and cancellation. Test R2 errors under both buckets.
- Enforce actual duration and codec with an intake processor; verify consent,
  malware handling, metadata removal/canonical image derivatives, moderation,
  and registered public publication state. Keep files private by default.
- No permanent public R2 links. Private preview URLs can be reused for up to
  15 minutes after issuance; permission changes prevent new links, not an
  already issued signed link. Reconcile expired staging objects and orphan
  sealed objects against the private ledger; no automatic deletion of
  approved or referenced sealed files. Lease and quota limits bound orphan
  attempts but do not remove them. Set budget alerts per owner policy.
- Future mobile apps should adopt an explicit competitor authentication/
  authorization contract, retain only opaque media IDs, upload file bytes
  and resume/complete through the same protected server. Do not place
  Backstage owner cookies or production keys in a client app.

## API (POST JSON, same official origin)

Owner uses existing `__Host-sd-session`; artist uses the exact private review
token in `Authorization: Bearer ...`. Do not send either token to R2.
The endpoint is disabled without the server-only feature flag.

| Endpoint | Request |
|---|---|
| /api/media/context | {} |
| /api/media/list | {artistId} |
| /api/media/windows | {artistId, opensAt, closesAt} or {artistId, close:true} (owner only; milliseconds UTC) |
| /api/media/uploads | {artistId, kind, contentType, bytes, consent:true} |
| /api/media/:id/complete | {} |
| /api/media/:id/read | {} |
| /api/media/:id/cancel | {} |
| /api/media/:id/review | {status:"approved" or "rejected"} (owner only) |

The reserve response includes the exact signed PUT URL, byte count and Content-Type.
Upload raw bytes, then complete. Only the SQL-confirmed ready receipt indicates
accepted bytes; this is not eligibility, a score, or public publication.

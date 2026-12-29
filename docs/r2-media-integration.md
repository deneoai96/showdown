# SHOWDOWN R2 media integration — implementation handoff

**Status:** Locally tested implementation foundation, not deployed. This is an additive package for the Cloudflare Pages + Supabase SHOWDOWN site. The canonical Backstage permissions and contestant/profile ledger were not available to this work session. Do not expose the routes until they are connected to that backend. The two private buckets and production credentials are configured in Cloudflare. No database has been changed, endpoints mounted, or production media uploaded. The four credentials are encrypted Pages production secrets, effective at the next deployment. Preview is not configured.

## Target architecture

| Bucket | Access | Purpose |
|---|---|---|
| showdown-mixes | Private Standard | Competition mix originals |
| showdown-artist-media | Private Standard | Avatar, cover, gallery pictures and clips |

Reserve a media ID in the canonical database, use a signed PUT to upload the file directly from the browser/iOS/Android to the correct bucket, then finalize through the authenticated API. R2 remains the media byte store. The database owns identity, attribution, file status, moderation, publication and event eligibility. Do not put email addresses or personal names in object keys, store presigned URLs in database records, or expose credentials to clients.

R2 object paths:
- `staging/{mediaId}.{extension}`: only the exact size and MIME type may be uploaded using a temporary PUT grant.
- `sealed/{mediaId}/{sealId}.{extension}`: server copies a verified object to a new destination with a source ETag condition; clients never receive PUTs here. This isolates accepted media from later replay of the staging PUT.

The final receipt uses mediaId and sealId. Each concurrent finish attempt creates a different sealId; commit exactly one winner atomically. Clean up unreferenced sealed copies via a reconciliation job, after confirming the database does not refer to them.

## Cloudflare provisioning

1. Sign into the account that owns showdownaus.com and activate **R2 Standard**, with the account owner's approval of usage-based billing. See [R2 pricing](https://developers.cloudflare.com/r2/pricing/). Do not touch DNS, email routing or other accounts.
2. Create the two private buckets listed above. Keep public development URLs and public custom domain access disabled on both.
3. Set the CORS policies from `infra/r2/cors.json` on each newly created bucket. Add any separate verified Backstage origin only if required; do not use a wildcard. The API origin checks in media-api.js also need to match the final deployment. If the admin UI is hosted on another origin, make the API same-origin for that UI or implement a narrowly scoped, tested API CORS policy.
4. Add the staging-only 48-hour lifecycle rule from `infra/r2/lifecycle.json`. **Merge** with any existing lifecycle rules (including default incomplete multipart cleanup); replacing the entire policy would unintentionally remove them. Do not add automatic expiry on sealed mixes or profile media without a retention policy.
5. Create two bucket-scoped Object Read & Write R2 credentials, one for each bucket. Do not use account-wide administration credentials. Add encrypted server-only secrets to the real SHOWDOWN Pages project; configure preview separately using non-production buckets and credentials. Never add actual values to git or chat.
6. Configure usage alerts and reconcile abandoned objects before increasing file caps; R2 is usage-based and alerts are not hard spending limits.

## Files and integration

- Copy `functions/_shared/r2-media.js` and `functions/_shared/media-api.js` into the site's matching folders. These are full modules.
- Add the exact `aws4fetch@1.0.20` dependency to the existing package.json using npm (do not replace the site's package.json or lockfile with this standalone test project's files).
- Copy `public/media-upload.js` and `scripts/r2-media.test.mjs`; the existing site's npm test script will discover the test.
- Set server-side configuration per `infra/r2/env.example`. Actual deployment settings must be encrypted. Static build and frontend environments must not contain the secrets.
- Wire the canonical Backstage authentication, authorization and ledger adapters into `createMediaApi({authenticate, authorize, ledger})`.
- Only after those adapters are implemented and verified, mount the handler under the Pages catch-all for /api/media/*, and extend the existing public/_routes.json includes without removing the interest route. Example wrapper:

```js
import { createMediaApi } from "../../_shared/media-api.js";
import { authenticate, authorize, ledger } from "../../_shared/backstage-media-adapters.js";
export const onRequest = createMediaApi({ authenticate, authorize, ledger });
```

The illustrative wrapper assumes `functions/api/media/[[path]].js`. The adapter filename is a contract, not an existing module: implement it against the actual Backstage schema. Do not create a dummy authorization adapter. The existing interest-only API must keep working.

## API v1 contract

All JSON API requests are authenticated with a verified bearer token; browser requests are same-origin. Native clients may omit Origin. No role or uploader user ID is accepted from a client body. Return no-store responses.

| Method / route | Body | Response |
|---|---|---|
| POST /api/media/uploads | artistId, kind, contentType, bytes | 201: uploadId, URL, PUT method, required Content-Type, bytes, expiresAt (epoch ms) |
| PUT signed R2 URL | raw file, not multipart/form-data; exact Content-Type, actual byte length | R2 2xx |
| POST /api/media/{uploadId}/complete | none | mediaId, ready status |
| POST /api/media/{mediaId}/read | none | URL, expiresIn (seconds), only if authorized and committed |

Web uploads use `uploadFileToR2(file, grant, {signal,onProgress})`. The app must call complete only once R2 returns success. Show upload vs verification as separate progress stages, allow cancel, offer retry within the grant period and create a new reservation if expired. Native clients should PUT file bytes directly, never base64, and avoid logging presigned URL query strings. iOS URLSession uploadTask from file and Android streaming request bodies must preserve the exact Content-Type and length.

A completion receipt means the object was checked, not that a mix was judged, published, or accepted into the competition. Integrate attachment to the actual application/profile in the same durable transaction that selects the successful seal. Subsequent replacement creates a new ID rather than updating an accepted key. Restore a prior approved profile asset if a replacement is rejected.

### Backend adapter requirements (not yet wired)

**authenticate:** validate token signature/issuer/audience/expiry and the real canonical identity, including current administrator role and revoked sessions where required. Do not trust user-editable metadata or aliases sent by clients. Resolve Joel's and Dene's already-approved admin identities with the Backstage identity model, not hardcoded email strings.

**authorize:** given actor/action/artistId/kind/entry, deny by default; enforce artist ownership or active, scoped Backstage admin permission. A mix must have a valid entry, event window and eligibility (including local event deadline). Existing submissions and private profiles remain private. Read access is owner/admin/judge as explicitly permitted; never derive authorization from the existence of an object or UUID. Mixes are never publicly exposed automatically. Treat uploading for another artist as an audited admin action. For public artist images or published mixes, add a separate read endpoint that checks the actual publication state on each request; do not serve raw bucket listings or staging keys.

**ledger.reserve:** atomically persist record, authenticated uploader ID, event/entry association, status pending, expiration, rights/consent version and audit context. Quotas must be enforced on actor + target artist + event, including bytes and concurrent reservations, before returning true. Suggested starting defaults: 3 active reservations per artist, 10 upload attempts/day, 2 GiB/day per artist; use actual event policy and admin override with separate audit/quotas. Store failed/abandoned reservations with expiration; use DB-side uniqueness and transactional quota locks, not in-memory counters. Supabase is authoritative and must use restricted access plus RLS; no service key in a public app.

**ledger.find:** retrieve by exact UUID server-side, returning record, uploaderId, status, receipt and actual ownership/event information. Pending entries must not have a committed receipt. The route authorizes this result again before handing out any URLs.

**ledger.commit:** recheck active authorization, entry date/status, current record state and immutable attributes in the transaction (the authorization can be revoked while upload is in flight); compare-and-set pending to ready, record only first receipt, atomically attach media to the correct artist/entry and audit uploader. Return the committed winner if already committed and still authorized. Reject revoked/cancelled/ineligible records. The endpoint intentionally cannot mark an object published. Publish/approve/reject/deactivate via a distinct Backstage action with audit trail, not the upload API.

DB schema still needs mapping to the in-progress Backstage schema. Do not apply speculative parallel artist tables or grant anonymous database access. Keep the media ledger private and public projections limited to approved asset IDs. Store receipt, not URL; database and R2 reconciliation should validate reference integrity.

### Defaults for review

- Mix: maximum 512 MiB, MP3, WAV, FLAC, M4A and AAC. (A 15-minute stereo uncompressed PCM mix is commonly well below this; length is **not** validated by byte signatures.)
- Avatar: JPEG/PNG/WebP, max 12 MiB.
- Cover: JPEG/PNG/WebP, max 20 MiB.
- Gallery: JPEG/PNG/WebP max 25 MiB; MP4/WebM max 256 MiB.
- Grant lifetime: 30 minutes; finalize grace: 24 hours; private read URL: 15 minutes. Refresh read URL when needed for playback/seek. Single-object PUT, retry starts again. Resumable multipart is a follow-up.
- Staging objects expire after 48 hours even when never finalized. Uncommitted sealed copies require reconciliation.
- Media headers are checked and prefix sniffing rejects common mismatches; neither is a complete codec decoder, image sanitizer, metadata stripper, malware scanner, or duration check. Integrate real processing/quarantine checks, rights consent, moderation and derivatives before publishing. Keep public image delivery on safe content types, preferably sanitized derivatives. Do not publish raw submissions automatically.
- Validate actual event mix duration/format limits with Joel, independent of these technical caps.

## Verification

Run `npm ci && npm test` in this standalone package or run the added test from the real site after installing the dependency. These tests use fake credentials and mock R2 HTTP responses. They do **not** prove that live R2 accepts the signed length or that an actual browser has the correct CORS configuration.

Prior to production enablement:
- Confirm authenticated account, two private bucket names, lifecycle policy and bucket-restricted credentials.
- Run live synthetic (non-copyrighted, non-participant) small audio/image upload from web; prove exact size and MIME-signature enforcement with negative tests, private read denial, CORS, HEAD and range, conditional copy, and read expiration.
- Verify 512 MiB synthetic object and real browser/native HTTP Content-Length signing, timeout, slow connection, cancellation, retry/reservation state, and audio seeking.
- Test owner A cannot upload or read artist B; admin may manage only authorized artists; revoked admin loses access; judge can only read assigned entries; no access for guests or unpublished media. Test simultaneous completion and moderation race, orphan cleanup, no raw credentials/URLs in logs.
- Verify same security model on both Backstage and competitor UI. Ensure public lineup/feed and existing interest registration stay unaffected.
- Publish only after approved public asset processing, abuse prevention, budget controls and operational health checks.

## References

- https://developers.cloudflare.com/r2/api/s3/presigned-urls/
- https://developers.cloudflare.com/r2/examples/aws/aws4fetch/
- https://developers.cloudflare.com/r2/buckets/cors/
- https://developers.cloudflare.com/r2/api/s3/api/
- https://developers.cloudflare.com/r2/buckets/object-lifecycles/

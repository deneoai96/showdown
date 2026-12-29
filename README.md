# SHOWDOWN Australia

The public event site for Beatdown's [Melbourne championship](https://ra.co/events/2581346). The production target is [showdownaus.com](https://showdownaus.com) and the intended repository is [deneoai96/showdown](https://github.com/deneoai96/showdown).

## Build

Use Node.js 22 or 24. The website has no package dependencies.

```sh
npm ci
npm test
npm run build
npm start
```

Open http://127.0.0.1:4173/ for the local build. To make a portable, one-file copy after building, run `npm run preview:file`. The writable source is in `index.template.html`, `public/` and `scripts/`. Only `dist/` goes to the web server.

## Event information

The bundled Melbourne listing in `scripts/event.mjs` lets the page build with no account credentials. It includes the date, the following morning's finish time and the official Resident Advisor link. Verify the listing again before launch. Event data, countdown, calendar, structured data and the public `/event.json` snapshot come from the same record. Times use Australia/Melbourne. The tap pulse uses the Vibration API only where available and skips reduced-motion users.

For the hosted event feed, use the **SHOWDOWN** Supabase project. Inspect the public schema for an existing table before using the migration. Follow [the database instructions](supabase/README.md) and verify that a public reader can retrieve the one published Melbourne record and cannot edit it. Set both build environment variables in the selected hosting project.

- `SUPABASE_URL` is the URL of the SHOWDOWN project in the dashboard.
- `SUPABASE_PUBLISHABLE_KEY` is the project's publishable key. Keep admin credentials and service keys out of this app.

Local previews can use the bundled listing with both variables unset. Cloudflare Pages production builds on `main` require both variables. An incomplete configuration, failed query, malformed record or different Resident Advisor event stops the build and leaves the previous deployment in place.

### Withdraw or restore the Melbourne listing

1. After an authorised withdrawal, set the Melbourne row to unpublished and **rebuild and deploy** on Cloudflare Pages. Editing the database alone leaves the existing site online. Check the build log for `No public Melbourne listing`. A successful empty query means the listing is unavailable. It does not establish that the event is cancelled.
2. Run `npm run check:live -- --expect-unavailable`. Both public origins should withhold ticket links, the calendar and artist data. The separate form for the next competition stays open. If deployment failed, treat the old listing as live until a replacement is verified.
3. To restore, verify the listing and Resident Advisor event 2581346, republish the row, rebuild and deploy. Run `npm run check:live` to verify both sites before directing guests back.

Clients should check for `{"slug":"melbourne-2027","published":false}` before decoding the full event. Disable checkout, calendar and cached lineup on that response. A failed refresh alone cannot confirm a withdrawal. Open web pages recheck on return, reconnect and every five minutes while visible. Previously downloaded calendars, older deployments and offline copies cannot be recalled.

## Venue and travel

The [venue card](https://showdownaus.com/#venue) starts with public transport. Apple Maps and Google Maps receive the selected travel mode and the published address. The visitor chooses a starting point in their maps app. The site requests no location access. Uber gets a suggested destination. DiDi copies the address for pasting in the rider app. The visitor must confirm the trip with the provider.

The local street illustration in `data/qqq-st-park.svg` uses [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) road geometry under the ODbL, projected around the QQQ ST. Park point from the [event directions](https://www.linesapp.co/event/showdown-championship-2027-01-23-qqq-st-park-melbourne) and [venue listing](https://events.humanitix.com/jacknife-melbourne-debut-qqq-sep-28). Keep the attribution visible. The image, Google place ID and Uber drop-off are tied to the exact venue name and address in `scripts/venue.mjs`. If either changes, the build omits the old pin and uses the new address. Verify the new location and replace the map before enabling another pin.

## Melbourne lineup

The [public lineup](https://showdownaus.com/#lineup) and [lineup feed](https://showdownaus.com/lineup.json) come from `data/melbourne-2027.json`. This file contains only names and artist profile links approved for public release. Store no private details or draft assignments in this repository. Run `npm test` and `npm run build` before publishing, then `npm run check:live` after deployment to compare both public origins with the release.

Clients can fetch `/lineup.json` separately from `/event.json`. Require `schema_version` 1, a matching event `slug`, `published` true, a positive integer `revision` and an `artists` array matching the event's contestant count. Each entry has a stable UUID `id` and a `display_name`. Link to a DJ with `https://showdownaus.com/#dj-<id>`. Array order follows the poster. It conveys no set time, round or ranking. If the feed is unavailable, keep the main event information accessible.

From revision 2, artist entries can also include `instagram_url` and `soundcloud_url`. Each is optional. Only publish a direct public artist profile on `https://www.instagram.com/<handle>/` or `https://soundcloud.com/<handle>`. Check linked mixes against the actual uploader. Remove tracking parameters and omit unconfirmed or revoked destinations. Clients should hide missing actions and keep the artist visible. The site uses plain external links without loading third-party widgets.

Keep IDs through spelling or order changes, allocate a new ID to a replacement artist, and increment the revision for each release. Update the poster test alongside an approved lineup change. Republish the site to make corrections effective. The web page stores bookmarks in the visitor's browser only. Saving a DJ has no effect on voting.

## Production release

1. Push the reviewed files to main in the intended repository. For a fresh empty remote, the archive includes all source files needed for the first commit. Confirm the correct GitHub account has write permission. Avoid force-pushing over work added by others.
2. Use a commercial-eligible hosting plan for the ticketed event. On Vercel, import the repository with the Other preset using the supplied `vercel.json`. On Cloudflare Pages, use Git integration, `npm run build` and output directory `dist`. Use a single production origin. Test the preview before routing traffic.
3. Add showdownaus.com to Cloudflare and compare the proposed records to the complete Namecheap zone. Check for active forwarding aliases first. Namecheap's free mail forwarding depends on its DNS service, so active aliases need a replacement routing plan and mail testing. Keep unrelated records. Check DNSSEC status and follow Cloudflare's handover procedure if a DS record is present.
4. For Vercel, add the apex and www to the project. Use the exact dashboard-provided records with Cloudflare set to DNS only. For Pages, add the domains from the Pages project and configure a permanent www-to-apex redirect preserving path and query. Replace the parking configuration only once the new target is ready.
5. Enter only the assigned Cloudflare nameservers for this zone in Namecheap. Verify delegation, certificate issuance, mail, and the canonical redirect. Run `npm run check:live` from a network with DNS access. This read-only smoke test checks the real target and is expected to report pending before launch.

## Assets and scope

Joel supplied both versions of the SHOWDOWN crest. The main logo and the social preview use the original PNGs unchanged. The two install icons are the letter S set in Anton, bundled with its SIL Open Font License.

The only photograph is [Yvette de Wit’s crowd shot at Melt Festival](https://unsplash.com/photos/stage-light-front-of-audience-NYrVisodQ2M), published 3 August 2016 under the [Unsplash License](https://unsplash.com/license). The site displays the [original photograph at 1920px](https://images.unsplash.com/photo-1470229722913-7c0e2dbbafd3?w=1920&q=85&fit=crop) in black and white using CSS. Keep imagery limited to supplied branding and documented real photography. Record the source and update the asset checks when changing a file.

Ticket checkout stays on Resident Advisor. No voter data, competition applications or SubSecta accounts are involved.

## DJ expressions of interest

The public link is [Register interest](https://showdownaus.com/#interest). A signup is for the next competition's entry updates only. No place is reserved. Artist name, city, canonical email, consent time and consent version are held in a private schema. Only the DJ's email goes to Resend. Reply and removal requests go to the organising team at admin@showdownaus.com. Remove the relevant private row on withdrawal. Review and clear the list when the next competition's entry updates finish.

Deploy from the repository root with the Cloudflare Pages Git integration. The Pages Function under `functions/api/` handles just `POST /api/interest`. The local static server and standalone HTML preview show the page but cannot save entries. The production function accepts same-origin JSON from the main site and Pages fallback, with validation, a bot trap and limits on address-independent submission counts. The database sees a rotating network token, never the raw IP from the form.

Follow [the private database setup](supabase/README.md) first. Add the two event feed settings above and encrypted production secrets `SHOWDOWN_INTEREST_KEY` and `RESEND_API_KEY` to Pages. The latter only needs sending permission for showdownaus.com. Set up the domain for sending only. Keep existing inbound routing and DNS independent of Resend.

A committed signup succeeds even if sending is temporarily unavailable. Each address is registered once. The handler retries temporary email failures with the same Resend idempotency key. A repeated submission within 23 hours can retry an unacknowledged send after 60 seconds, up to three submission attempts. Check rows with null `sent_at` against Resend before any manual retry. A timestamp indicates provider acceptance, not inbox delivery. No further campaign runs automatically.

## References

- [Vercel terms, section 4](https://vercel.com/legal/terms)
- [Vercel reverse proxy guidance](https://vercel.com/docs/security/reverse-proxy)
- [Cloudflare DNS setup](https://developers.cloudflare.com/dns/zone-setups/full-setup/setup/)
- [Pages custom domains](https://developers.cloudflare.com/pages/configuration/custom-domains/)
- [Namecheap email forwarding](https://www.namecheap.com/support/knowledgebase/article.aspx/308/2214/how-to-set-up-free-email-forwarding/)
- [Supabase Data API](https://supabase.com/docs/guides/api/securing-your-api)

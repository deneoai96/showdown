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

Both unset selects the bundled listing. Incomplete configuration or a failed configured query stops the build. Review the build log for the event source. Redeploy after edits. Unpublishing the database row does not remove a previously built static listing. To withdraw the event immediately, remove the live deployment or publish a replacement.

## Production release

1. Push the reviewed files to main in the intended repository. For a fresh empty remote, the archive includes all source files needed for the first commit. Confirm the correct GitHub account has write permission. Avoid force-pushing over work added by others.
2. Use a commercial-eligible hosting plan for the ticketed event. On Vercel, import the repository with the Other preset using the supplied `vercel.json`. On Cloudflare Pages, use Git integration, `npm run build` and output directory `dist`. Use a single production origin. Test the preview before routing traffic.
3. Add showdownaus.com to Cloudflare and compare the proposed records to the complete Namecheap zone. Check for active forwarding aliases first. Namecheap's free mail forwarding depends on its DNS service, so active aliases need a replacement routing plan and mail testing. Keep unrelated records. Check DNSSEC status and follow Cloudflare's handover procedure if a DS record is present.
4. For Vercel, add the apex and www to the project. Use the exact dashboard-provided records with Cloudflare set to DNS only. For Pages, add the domains from the Pages project and configure a permanent www-to-apex redirect preserving path and query. Replace the parking configuration only once the new target is ready.
5. Enter only the assigned Cloudflare nameservers for this zone in Namecheap. Verify delegation, certificate issuance, mail, and the canonical redirect. Run `npm run check:live` from a network with DNS access. This read-only smoke test checks the real target and is expected to report pending before launch.

## Assets and scope

Joel supplied both versions of the SHOWDOWN crest. The main logo and the social preview use the original PNGs unchanged. The two install icons are the letter S set in Anton, bundled with its SIL Open Font License.

The only photograph is [Yvette de Wit’s crowd shot at Melt Festival](https://unsplash.com/photos/stage-light-front-of-audience-NYrVisodQ2M), published 3 August 2016 under the [Unsplash License](https://unsplash.com/license). The site displays the [original photograph at 1920px](https://images.unsplash.com/photo-1470229722913-7c0e2dbbafd3?w=1920&q=85&fit=crop) in black and white using CSS. Keep imagery limited to supplied branding and documented real photography. Record the source and update the asset checks when changing a file.

Ticket checkout stays on Resident Advisor. This release collects no entrant or voter details and does not access SubSecta production systems.

## References

- [Vercel terms, section 4](https://vercel.com/legal/terms)
- [Vercel reverse proxy guidance](https://vercel.com/docs/security/reverse-proxy)
- [Cloudflare DNS setup](https://developers.cloudflare.com/dns/zone-setups/full-setup/setup/)
- [Pages custom domains](https://developers.cloudflare.com/pages/configuration/custom-domains/)
- [Namecheap email forwarding](https://www.namecheap.com/support/knowledgebase/article.aspx/308/2214/how-to-set-up-free-email-forwarding/)
- [Supabase Data API](https://supabase.com/docs/guides/api/securing-your-api)

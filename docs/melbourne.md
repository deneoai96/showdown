# SHOWDOWN Backstage · Melbourne

This release gives Joel and Dene a shared publishing desk, a public guest guide, a venue screen and readers for the two guest apps. It starts with the 25 names from the official poster, the same IDs as the existing site and revision 4 of the public artist links. The roster contains 25 Instagram and 16 SoundCloud profiles. MOSHLA BOYS and NUKED each have a card. No group, running order, public biography or photograph has been assumed.

## Try it privately

Use Node 22.13 or newer. From the project root, run the following commands.

```sh
npm ci
npm test
node --test shared/qa/*.test.mjs
npm run rehearse
```

Open [Backstage](http://127.0.0.1:4174/admin/) on the same computer. Use `dene@example.invalid` in one browser and `joel@example.invalid` in another browser profile. The local email code fills itself in. The local database disappears on restart. No production credentials, emails, purchases or writes are involved.

Open [the guest guide](http://127.0.0.1:4174/lineup/) and [the venue screen](http://127.0.0.1:4174/screen/) in separate windows. Use the page controls to switch, pause or advance the venue display. The public guide and homepage share bookmarks in the same browser.

For a single-file demo, run `node tools/portable.mjs` and open `SHOWDOWN-Rehearsal.html` in a browser with JavaScript enabled. It simulates both owners in the same tab. Choose **Try sample times**, **Save draft**, **Publish**, **Rounds**, **Clear selection** and tick two rounds. Review, confirm and open the guest page. Try **Set times** and **Creative studio** next. Reloading clears all changes. Use the local server for sign-in and private artist links. Never host the portable file or feed its fictional slots into a real announcement.

## Run the Melbourne release

1. In **Artists**, filter for cards assigned to you, missing approvals or new replies. The 25 selected acts already exist. Bulk update accepts tab-separated rows with existing name, city, genres and round, in that order. Leave cells empty to preserve their values. Edit a name on its own card to keep bookmarks intact.
   - Select **Preview changes**. Use **Edit row** to jump to an error in the original paste. A duplicate artist, invalid value, locked move or overfull round blocks the whole batch. You can swap artists between full rounds in one paste.
   - Review each before and after value. A changed city or genre clears profile approval. Identical rows and round-only moves keep approval. Confirm any set times that moving rounds will remove. Times show the Melbourne day including Sunday after midnight.
   - **Apply to draft** changes this tab only. Close the preview to cancel. Use **Save draft** separately to share the private draft with the other owner. Publishing remains a separate decision.
   - Under **Bulk update**, use **Artist profile file** with a `showdown-profiles-v1` JSON file. Each row must match the exact saved artist ID and name. Only blank bio, genres, city and website fields can be filled; existing public values and artists with an open review or reply are skipped. File references append to private notes, never public fields or the crew sheet. Review before/after values, then select individual artists or **Select all eligible**. Nothing is selected by default. **Apply selected to draft** rechecks the saved version and artist reviews before applying to this tab. If either changed, preserve local edits, compare or refresh, then preview again. Save separately, review permissions and use the selected-profile release workflow for approved public changes.
   - On one artist card, a name change clears name and profile approval. Replacing or removing a portrait or changing its credit clears image and profile approval. Other public edits clear profile approval. Private notes and the follow-up owner leave permissions alone.
   - Undoing a typo in the same open card restores approval only for the exact details last approved. Unticking a permission revokes it until you tick it again. Applying or leaving the card ends this undo window. Check the permissions before saving.
   - Wait for a selected portrait to finish preparing before navigating, refreshing or creating/replacing a review link. During a request that can replace the open card, its inputs are temporarily locked so late edits cannot disappear when the response arrives. A failed request unlocks the same card with its local values and image intact. The artist's review form likewise locks the submitted values until a reply is received.
2. Use **Create private link** for an optional DJ review. Copy the link once and share it privately with that artist only. It gives the holder access to the saved card for seven days or until one reply. Replacing it revokes the previous link. Artists must reconfirm if they edit the details after ticking the confirmation box. Review each reply against the original card and the latest saved draft. Organiser-only changes are preserved, artist-only changes can be accepted or declined, and conflicts require an explicit choice for each field. Portrait and credit are reviewed together. Applying choices closes the reply and updates only the private draft; existing approvals remain valid only for unchanged approval scopes. Review changed fields and image permission before publishing. Private notes and follow-up owners stay off guest pages.
3. **Save draft** records private work. If someone changed the version, choose **Review changes**. Compare the values you started with, your edits and the saved values. Choose **Use mine** or **Use saved** for each conflicting field. Open **Other changes** to review independent edits. **Combine in this tab** creates a working copy. Review any permissions that need fresh approval, then select **Save draft** again. An artist reply still requires its own review. Closing the comparison leaves your edits in this tab.
   - If both schedules changed, review the orders, times and locks. To combine the other edits, explicitly accept the saved schedule and reapply local timing changes manually. **Download my draft** preserves a reference copy including private notes. Keep it confidential. It does not include image files.
   - Keep the tab open until you save. Unsaved edits are held in memory. A later change can require another comparison. **Discard and reload** discards unsaved edits after confirmation. Publishing still requires a separate preview and confirmation.
   - If the session expires or another owner signs in to the same browser, requests from the old tab are stopped instead of being attributed to the other owner. Keep the tab open, sign in as its original owner in another tab, then choose **Check sign-in and resume**. This only checks access and the saved version; no upload, save or release is repeated automatically. Save to start the usual conflict review if the version advanced. A downloaded draft does not include unapplied editor fields or an unuploaded portrait. Use **Discard and open saved draft** only when you intend to discard the local edits or switch to the currently signed-in owner. Older open Backstage tabs should be reloaded after saving or otherwise preserving their work to get this protection.
4. **Rounds** supports drag, tap, swaps and ordering. Assign only confirmed groups. Moving or unassigning an act clears any time on that slot. Swapping acts or using the arrows exchanges their positions and times. Locked slots cannot be moved or exchanged.
   - If either position has a start or end time, review both days and times in Melbourne time. **Cancel** or Escape leaves the draft untouched. **Clear time and move** or **Swap slots** changes only this tab. Check **Set times** and use **Save draft** separately. Untimed moves need no extra confirmation.
   - When publishing rounds, tick **every group that should remain public**. A checked group needs five acts. Guests see the other names as Round TBA. To hide every group, select Lineup. Unpublished assignments and times stay out of guest data.
5. Under **Set times**, edit the duration, changeover, welcome, round reset and awards allowances. These are editable planning defaults. Lock fixed appearances before choosing **Fit unlocked sets**. Review fixed slots, extra waits and each proposed change in Melbourne time. Cancel or press Escape to leave the draft alone. Applying changes updates only this tab. Use **Save draft** to share privately with the other owner. A matching fit leaves the draft untouched. Check any timing warnings, including the final reset and awards. The venue window runs from 5 pm Saturday 23 January to 2 am Sunday 24 January 2027 in Melbourne. Print the crew sheet privately because it can contain notes.
6. **Publish** shows the current revision, a comparison and an exact guest preview. A set-times release needs all 25 valid, non-overlapping appearances. Confirming publishes immediately. An announcement is public text. A release sends no notifications. Check the guest page and screen after publishing. A correction needs another release.
   - For an artist import or correction, choose **Review selected profile updates** instead of changing the release stage. Select one or more changed cards with approved name, profile and (if present) image and credit. Display-name changes require the full release review. The selection is empty by default; review replacements and removals before confirming. Only selected profile fields and links change. All other artists, public names, announcement, rounds, times, visibility and private draft fields remain as they were. A hidden lineup cannot be revealed this way. If a link is moving between artists, select both affected cards to avoid a duplicate public destination. A new saved draft version requires a fresh review.
   - Expand **Artist links** to compare current and proposed destinations by artist. A profile awaiting approval can remove public links even when the address itself has not changed. Review any removal or replacement separately in the final dialog. Close it to return to the draft. New links still require the normal release confirmation. Withdrawing the entire lineup shows a single count and uses the existing withdrawal confirmation.
   - **Check feeds** compares the saved public revision with the guest guide and app feed at `/api/lineup` and the poster at `/lineup.json`. The poster includes Instagram and SoundCloud links. This check also runs after publishing. If a feed differs or is unavailable, retry the check without publishing again. Refresh Backstage to check for another owner's newer revision after saving any local edits. Matching responses do not confirm that every device has refreshed.
7. **Creative studio** offers artist and announced round artwork, captions and share links. It checks the current public version before export. Review credits and permissions before posting. Guests can filter artists, save a personal schedule, print it or export a calendar. The raw `https://showdownaus.com/showdown.ics` download is generated from the current published event, supports GET and HEAD, and fails closed if the event is withdrawn or the authoritative read is unavailable. Each homepage ticket link opens `/tickets`, including without JavaScript. Pages checks the published event at that moment and redirects only to `https://ra.co/events/2581346`. A hidden roster keeps ticket access. Venue, map and rideshare controls remain inert until the current event snapshot verifies, while the plain address remains visible during outages. A withdrawn event returns 404, and a failed check returns 503 with a retry link. Existing pages from before this change may still contain direct links. A calendar file, screenshot or poster that someone has already downloaded cannot be remotely recalled.
8. Use **Withdraw** to hide the lineup, rounds, profiles and times while keeping the event. Withdrawing the whole event is a separate site operation.
9. To recover specific earlier artist details, open **Activity**, choose its revision and select **Restore selected profile fields**. Compare saved private and earlier public values; nothing is selected by default. A missing earlier value clears the draft field only if selected. Portrait and credit are one choice; unavailable historical portraits block the copy. Only selected fields change, and only their affected profile/portrait approvals reset. Names, other artists, private notes, owners, announcements and the running order (including slot locks) remain unchanged. Copying stays in this tab; review and explicitly save, then use the selected-profile release workflow to publish approved changes. **Cancel** leaves everything as it was.
   - For a deliberate whole-release restore instead, select **Review full draft restore**. Check missing profile details, announcement changes, removed locks and Melbourne set times. A timed release restores the published running order. Other releases clear times and keep only published rounds. Private notes, owners and timing settings stay in place. **Copy to draft for reapproval** clears all approvals in this tab. Check the timing settings and approvals before saving. Publishing is a separate step.

Official judging, voting, draws and winner decisions stay with the event crew. The existing next-edition interest form remains separate. Applications, scoring and live competition management are outside the first two releases.

## Recover guest directions

The homepage marks the saved address until the public event check succeeds. After a disconnect or restored tab, wait for the new check before opening a ride app. Guests can still copy the saved address. Confirm it with the organisers before travelling if the check fails.

If scripts fail, use **Check venue and directions**. The Pages route `/directions` reads the published event on each request. A 503 offers a retry. A 404 means no public listing is available. Neither response offers a map or ride. Hiding only the roster leaves directions available. After a correction or withdrawal, rebuild the static listing as well. Ask anyone with a previously opened directions page to reload before using it.

Rehearse with `node scripts/build.mjs --rehearsal`, `node tools/qa/worker.mjs --homepage` and `python scripts/ride-browser.py` using the local test tools below. The standalone file and local preview servers have no live venue check. At launch, verify GET and HEAD on both origins with `npm run check:live -- --launch`. Check a narrow phone with scripting off and confirm the address and map destinations without ordering a ride.

## Recover the venue screen

Use **Previous** or **Next** to hold a public round. **Pause** stops rotation while release checks continue. **Play** gives the current page 14 seconds before advancing.

If the connection drops, the screen clears all names, times and notices. Leave the tab open. It retries every 20 seconds while visible and checks again on reconnect. Use **Refresh** to retry immediately. Once verified, the same tab returns to the selected round if still announced, otherwise to the first public round. A withdrawn listing or lineup clears the selection. A page reload starts over. If the screen cannot verify a schedule, check with the host before using a paper copy.

## Prepare a paper schedule for the venue

Once set times are public, open **Set times** in the guest guide. Clear the search, select all genres and rounds, then choose **Print schedule**. The button checks the event and lineup again. If anything changed, review the new times and tap again. If the check fails, reconnect and refresh before printing. The browser's own print command only captures the current screen and cannot wait for a fresh check.

In the preview, look for **Full schedule**, 25 DJs and the current public revision. **Filtered schedule** and **My night** are selections. Check Saturday 23 January into Sunday 24 January in Melbourne time. Compare the printed revision and check time when connectivity returns, replace outdated copies and pull withdrawn schedules. Never distribute rehearsal output.

## Connect the live service

The deployment target is the existing SHOWDOWN Cloudflare Pages project. A local rehearsal does not provision a database, activate sign-in or change production. Use the existing hosting and DNS setup.

1. Check out a review branch on the current website repository. Apply the appropriate patch from the release archive and review any newer changes. Keep active interest registrations, email settings, event configuration and DNS intact. Confirm the target project and the previous working deployment before promotion.
2. The SHOWDOWN migration and production gate were provisioned on 29 December 2026. Use the read-only checks in the [Supabase deployment procedure](supabase-deploy.md). Do not repeat setup or rotate the gate for this release. Keep the database separate from any untrusted preview deployments.
3. Retain the existing SHOWDOWN `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` at build and runtime. The event's published flag is checked when serving public data. Keep the existing encrypted `SHOWDOWN_INTEREST_KEY` and `RESEND_API_KEY` for production. Confirm the sender admin@showdownaus.com can send through Resend. The new migration is separate from the existing event and interest setup. It needs no service-role key or inbound mail change. Preserve the site's existing Workers compatibility date and settings for the interest function.
4. Build from the repository root with `npm run build`, using Node 22.13+ and output `dist`. Deploy the root `functions/` through Pages alongside the static output. A static-only deployment will lose the lineup. The first public read serves the original approved release. The first owner load initialises the private draft. A missing database, missing schema or failed event query causes a service error. **Verify storage before switching the live site.**
5. On the first Backstage deployment, run `npm run check:live -- --launch` from the clean checkout that was deployed. It compares both public feeds with the approved lineup, checks GET and HEAD for the event snapshot, calendar and ticket redirect without following it, checks that an unauthenticated request cannot open the desk, and compares the scripts and styles on each host with this checkout. A homepage returned for a missing route fails the check. If the local resolver refuses or times out, the nameserver check reports its public DNS over HTTPS fallback. The check reads only public URLs and sends no sign-in codes.
6. For later releases use `npm run check:live` to allow approved changes to the initial release. Admin requests from a preview domain are intentionally rejected. The authenticated flow requires https://showdownaus.com. Both owners should test sign-in and sign-out in their own browsers and verify the correct owner label. Verify the guest guide, old artist bookmarks and venue view. Keep the existing names and approved links public until new releases are approved.
7. Build and sign each app separately according to the platform guides. Test a physical device, including resume, calendar and the official website fallback. App distribution is separate from deploying the website. Only compatible clients read the new feed.

**Ticket rehearsal.** Run `node tools/qa/worker.mjs --homepage` with the local QA tools after building. It replays compiled responses in Chrome and intercepts successful handoffs before checkout. Local preview servers display a rehearsal message. The standalone preview disables the controls. Never promote a static export without the Pages Functions.

**Listing changes.** Pages serves `/event.json` and `/showdown.ics` from the published Melbourne row on every request. A confirmed empty result returns just the slug and `published: false` in JSON and a 404 for the calendar. Hiding only the roster keeps both available. A missing binding, provider error or invalid row returns 503. Restore the source and retry. Never substitute a bundled file during an outage.

After an approved correction, rebuild the homepage for search engines and guests without JavaScript. After a withdrawal, rebuild the unavailable page and run `npm run check:live -- --expect-unavailable`. Check both domains before relying on a rollback. Previously imported calendars still need manual review.

**Access model.** Five normalised email aliases resolve to two owners on the server. Anyone who can request and receive a code through any forwarded or shared inbox can exercise that owner's permissions. Confirm forwarding recipients and protect those inboxes. The account audit identifies the owner group, not which person used a shared inbox. Codes are valid for ten minutes in the requesting browser, with five guesses and single use. Sessions expire in eight hours. Sign out on shared devices. To remove access, change the server allowlist, revoke that owner's sessions and outstanding challenges, and deploy the reviewed change.

**Recovery.** Preserve the Supabase database. Withdrawing or replacing a public release does not purge source files, approval history or media. Review retention and remove unneeded private data after the event. If deployment fails before the first edit, restore the previous verified site. That site includes the existing static roster and social links. After a withdrawal or correction, check that rollback will not revive an unwanted release. Keep the public feeds hidden until the authoritative state is recovered. Reverify the guest feeds and the event independently.

## Repeat the checks

Run `python tools/qa/screen-recovery.py` after a rehearsal build to simulate venue outages, withdrawals and midnight corrections on local fixtures.

For offline guest export QA, run `node scripts/build.mjs --rehearsal` first, then `python tools/qa/calendar.py` and `python tools/qa/print-schedule.py`. The print check also needs PyMuPDF. Both use synthetic slots and intercepted requests. The A4 files stay in memory.

The website build and core tests have no runtime package dependencies. Optional checks below use a disposable tools directory. Run commands at the repository root with Node 24 and Python with Playwright and Chromium installed. The browser test uses loopback port 4229. CHROMIUM_PATH can select an installed test browser.

```sh
npm run build
node tools/portable.mjs
python tools/qa/browser.py
python tools/qa/draft-recovery.py
python tools/qa/activity.py
python tools/qa/selected-profile-restore.py
python tools/qa/editor-inflight.py
python tools/qa/bulk.py
python tools/qa/permissions.py
python tools/qa/release-links.py
python tools/qa/round-review.py
python tools/qa/portable.py
npm install --prefix .wrangler/qa --no-save wrangler@4.177.0 miniflare@5.20261217.1
node tools/qa/worker.mjs
```

The default worker test checks the original local D1 implementation. Use the Supabase deployment guide for the PostgreSQL and compiled Pages checks. It intercepts outbound requests, uses dummy credentials and checks both public feeds, sign-in, artist reviews, concurrent saves, publication, hidden releases, partial rounds and logout. Its default aliases are synthetic. For an authorised test with the exact allowlist, pass a private TEST_ALIASES environment variable containing a JSON object with Joel and Dene arrays of three and two addresses respectively. Do not commit addresses or secrets. The script still intercepts mail locally. See [native checks](../NATIVE.md) for device-specific verification.

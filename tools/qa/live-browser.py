"""Read-only guest browser check for the Melbourne lineup/profile-only stage.

Run after the Node deployment check, from the repository root. No login,
production mutations, fixture injection, external navigation or checkout.
"""
import base64
import hashlib
import json
import os
import re
import sys
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import Error as PlaywrightError, expect, sync_playwright

HOSTS = ('https://showdownaus.com', 'https://showdownaus.pages.dev')
ROOT = Path(__file__).resolve().parents[2]
IDS = [a['id'] for a in json.loads(
    (ROOT / 'data/melbourne-2027.json').read_text(encoding='utf-8'))['artists']]
FEEDS = ('/event.json', '/lineup.json', '/api/lineup')
PUBLIC_FILES = {'/', '/lineup/', '/screen/', *FEEDS, '/site.js', '/site.css',
                '/bookmarks.js', '/lineup/lineup.js', '/lineup/release.js',
                '/lineup/lineup.css', '/screen/screen.js', '/screen/screen.css',
                '/favicon.ico'}


class SmokeFailure(Exception):
    pass


def require(condition, label):
    if not condition:
        raise SmokeFailure(label)


def permitted(host, url, method):
    parts = urlsplit(url)
    if method != 'GET' or f'{parts.scheme}://{parts.netloc}' != host or host not in HOSTS:
        return False
    if parts.path == '/api/portrait':
        return bool(re.fullmatch(r'id=[0-9a-f]{64}', parts.query))
    if parts.path == '/lineup/' and parts.query:
        return parts.query.startswith('artist=') and parts.query[7:] in IDS
    if parts.path in ('/site.js', '/site.css') and parts.query:
        return bool(re.fullmatch(r'v=[0-9a-f]{16}', parts.query))
    if parts.query:
        return False
    # Cloudflare's public email-obfuscation decoder can be injected only on
    # the custom domain; it is a same-origin static script, not an API.
    if re.fullmatch(r'/cdn-cgi/scripts/[0-9a-f]{8}/cloudflare-static/email-decode\.min\.js', parts.path):
        return True
    return parts.path in PUBLIC_FILES or bool(re.fullmatch(
        r'/assets/[a-zA-Z0-9_.-]+\.(png|jpg|jpeg|webp|svg|woff2|ico)', parts.path))


def portrait_matches(url, content_type, body):
    # Backstage stores SHA-256 of the canonical base64 JPEG text. The guest
    # endpoint serves decoded bytes, so reconstruct the exact upload input.
    return (content_type.split(';')[0].strip().lower() == 'image/jpeg' and
            5 <= len(body) <= 220000 and
            body.startswith(b'\xff\xd8\xff') and body.endswith(b'\xff\xd9') and
            urlsplit(url).query == 'id=' + hashlib.sha256(base64.b64encode(body)).hexdigest())


def check_portrait(photo, artist):
    if not artist.get('photo'):
        expect(photo).to_have_count(0)
        return
    path = urlsplit(artist['photo'])
    expect(photo).to_have_count(1)
    expect(photo).to_have_attribute('src', path.path + '?' + path.query)
    expect(photo).to_be_visible()
    # A broken image can have a visible box, and the guest UI removes it
    # on error. Check the actual element after decoding as well.
    decoded = photo.evaluate("""async img => {
        await img.decode();
        return img.isConnected && img.naturalWidth > 0 && img.naturalHeight > 0;
    }""")
    require(decoded, 'Public portrait failed to render')


def smoke(browser, host, width, height):
    context = browser.new_context(
        viewport={'width': width, 'height': height}, is_mobile=width < 500,
        has_touch=width < 500, timezone_id='Pacific/Honolulu',
        reduced_motion='reduce', service_workers='block', accept_downloads=False)
    page = context.new_page()
    page.set_default_timeout(10000)
    snapshots, errors = {}, []
    page.on('pageerror', lambda _: errors.append('JavaScript error'))

    # Route.fetch cannot follow redirects. Never forward cookies from an
    # operator's browser: the ephemeral context starts empty.
    def intercept(route):
        request = route.request
        if not permitted(host, request.url, request.method):
            parts = urlsplit(request.url)
            # Only print public asset paths; never a query or private URL.
            asset = parts.path if re.fullmatch(r'/assets/[a-zA-Z0-9_.-]+', parts.path) else request.resource_type
            errors.append('Blocked unexpected request: ' + request.method + ' ' + asset)
            return route.abort()
        response = None
        try:
            response = route.fetch(max_redirects=0, timeout=15000)
            if response.status != 200:
                errors.append('Unexpected public HTTP status')
                return route.abort()
            path = urlsplit(request.url).path
            if path in FEEDS:
                data = response.json()
                if path in snapshots and snapshots[path] != data:
                    errors.append('Public release changed during browser check')
                snapshots[path] = data
            if path == '/api/portrait' and not portrait_matches(
                    request.url, response.headers.get('content-type', ''), response.body()):
                errors.append('Portrait type, JPEG bytes or content hash differs')
                return route.abort()
            route.fulfill(response=response)
        except Exception:
            errors.append('Public request or decode failed')
            try:
                route.abort()
            except PlaywrightError:
                pass  # The page may have navigated or closed.
        finally:
            if response:
                try:
                    response.dispose()
                except PlaywrightError:
                    pass  # Context closure also disposes response buffers.

    context.route('**/*', intercept)

    def visit(path, feed):
        # The homepage reads its poster and listing independently. Waiting
        # for the first visible cards alone can race the listing response.
        with page.expect_response(lambda r: r.url == host + '/event.json'):
            with page.expect_response(lambda r: r.url == host + feed):
                page.goto(host + path)

    phase = 'homepage'
    try:
        visit('/', '/lineup.json')
        rows = page.locator('#dj-list .dj')
        expect(rows).to_have_count(25)
        event, poster = snapshots['/event.json'], snapshots['/lineup.json']
        require(event['published'] is True and poster['published'] is True,
                'Expected an active event and lineup')
        require([a['id'] for a in poster['artists']] == IDS, 'Poster IDs or order differ')
        home = rows.evaluate_all("""els => els.map(e => ({
            id:e.id.slice(3), display_name:e.querySelector('.dj-name').textContent,
            href:e.querySelector('.dj-name').getAttribute('href'),
            instagram_url:e.querySelector('a.instagram')?.getAttribute('href') || '',
            soundcloud_url:e.querySelector('a.soundcloud')?.getAttribute('href') || ''
        }))""")
        for actual, artist in zip(home, poster['artists']):
            require(actual == {**{k: artist.get(k, '') for k in
                ('id', 'display_name', 'instagram_url', 'soundcloud_url')},
                'href': '/lineup/?artist=' + artist['id']}, 'Homepage artist/link mismatch')
        names = [a['display_name'] for a in home]
        require(names.count('MOSHLA BOYS') == names.count('NUKED') == 1,
                'MOSHLA BOYS and NUKED must remain separate')
        expect(page.locator('#venue-address')).to_have_text(event['address'])
        expect(page.locator('#listing-notice')).to_be_hidden()

        phase = 'guest guide'
        visit('/lineup/', '/api/lineup')
        cards = page.locator('#artists .card')
        expect(cards).to_have_count(25)
        release = snapshots['/api/lineup']
        require(release['stage'] == 'lineup' and release['revision'] == poster['revision'],
                'Only a matching lineup/profile release is expected')
        require(not release.get('releasedRounds') and all(
            not {'round', 'start', 'end'}.intersection(a) for a in release['artists']),
            'Unexpected round or set-time fields')
        artists = {a['id']: a for a in release['artists']}
        require(len(artists) == 25 and set(artists) == set(IDS), 'Guest roster IDs differ')
        guide = cards.locator('a.open').evaluate_all("""els => els.map(e => [
            e.dataset.artist, e.querySelector('.name').textContent,
            e.getAttribute('href')])""")
        require(len(guide) == 25 and {r[0] for r in guide} == set(IDS) and
                all(name == artists[id]['name'] and href == '/lineup/?artist=' + id
                    for id, name, href in guide), 'Guest card mismatch')
        expect(page.locator('#rounds')).to_be_hidden()
        expect(page.locator('#setTimes')).to_be_hidden()
        expect(page.locator('#print')).to_be_hidden()

        phase = 'public artist profiles'
        for index, id in enumerate(IDS, 1):
            phase = f'lineup thumbnail {index}/25'
            artist = artists[id]
            card = cards.locator(f'a.open[data-artist="{id}"]')
            card.scroll_into_view_if_needed()
            check_portrait(card.locator('.cover img'), artist)
            phase = f'public artist profile {index}/25'
            card.click()
            expect(page.locator('#profile')).to_be_visible()
            expect(page.locator('#artistName')).to_have_text(artist['name'])
            bio = artist.get('bio', '').strip()
            about = page.locator('#details .about')
            if bio:
                require(about.text_content() == bio, 'Public bio differs')
            else:
                expect(about).to_have_count(0)
            expect(page.locator('#details .profileSet .when')).to_have_text('Set times coming soon')
            expect(page.locator('#setCalendar')).to_have_count(0)
            expected = {label: page.evaluate('url => new URL(url).href', artist[field])
                        for field, label in [('instagram', 'Instagram'), ('soundcloud', 'SoundCloud'),
                            ('spotify', 'Spotify'), ('website', 'Website')] if artist.get(field)}
            links = page.locator('#details .links a').evaluate_all(
                'els => Object.fromEntries(els.map(e => [e.textContent, e.href]))')
            require(links == expected, 'Public profile link differs')
            check_portrait(page.locator('#details .profileArt img'), artist)
            page.locator('#close').click()
            expect(page.locator('#profile')).to_be_hidden()

        phase = 'venue screen'
        visit('/screen/', '/api/lineup')
        display = page.locator('#artists .row')
        expect(display).to_have_count(5)
        expect(page.locator('#cycle')).to_have_text('Play')
        header = page.evaluate("""event => event.city + ' \\u00b7 ' +
            new Intl.DateTimeFormat('en-AU', {timeZone:'Australia/Melbourne',
            weekday:'short',day:'numeric',month:'short'}).format(new Date(event.starts_at))
            .replaceAll(',', '') + ' \\u00b7 ' + event.venue""", event)
        expect(page.locator('#edition')).to_have_text(header)
        seen = []
        for group in range(1, 6):
            expect(page.locator('#headline')).to_have_text(
                f'Artists A\u2013Z  /  {group:02} / 05')
            expect(display).to_have_count(5)
            expect(display.locator('small')).to_have_count(0)
            seen += display.locator('.name').all_text_contents()
            if group == 2:
                before = display.locator('.name').all_text_contents()
                with page.expect_response(lambda r: r.url == host + '/api/lineup'):
                    page.locator('#refresh').press('Enter')
                expect(page.locator('#refresh')).to_be_enabled()
                require(display.locator('.name').all_text_contents() == before,
                        'Manual refresh reset the paused screen')
            if group < 5:
                page.locator('#next').press('Enter')
        require(sorted(seen) == sorted(names), 'Venue screen roster differs')
        expect(page.locator('#updated')).to_contain_text(f"Release {release['revision']} ")
        require(not errors, errors[0] if errors else '')
        print(f'PASS {host} {width}x{height}: release {release["revision"]}, '
              f'25 cards and profiles, {len([a for a in artists.values() if a.get("photo")])} portraits in both views, '
              'all venue pages and paused refresh')
        return snapshots
    except Exception as exc:
        # Do not echo unexpected feed values or Playwright DOM excerpts.
        if errors:
            print(f'PENDING {host}: {phase} ({errors[0]})', file=sys.stderr)
        elif isinstance(exc, SmokeFailure):
            print(f'PENDING {host}: {phase} ({exc})', file=sys.stderr)
        else:
            print(f'PENDING {host}: {phase} ({type(exc).__name__})', file=sys.stderr)
        return None
    finally:
        context.close()


def main():
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))
        try:
            results = [smoke(browser, HOSTS[0], 390, 844),
                       smoke(browser, HOSTS[1], 1280, 720)]
        finally:
            browser.close()
    if any(result is None for result in results):
        return 1
    if results[0] != results[1]:
        print('PENDING public browser snapshots differ across origins; repeat after release settles',
              file=sys.stderr)
        return 1
    print('PASS matching guest-browser snapshots on both public hosts')
    return 0


if __name__ == '__main__':
    sys.exit(main())

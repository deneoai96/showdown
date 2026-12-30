"""Read-only synthetic edge responses; no production or real participant records."""
import copy
import json
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

ROOT = Path('dist').resolve()
EVENT = json.loads((ROOT / 'event.json').read_text(encoding='utf-8'))
ORIGIN = 'https://showdown.test'


def fixture(revision, changed=False):
    artists = [dict(id=f'00000000-0000-4000-8000-{i:012d}', name=f'Fixture {i}',
                    instagram=f'https://www.instagram.com/fixture_{i}/',
                    soundcloud=f'https://soundcloud.com/fixture-{i}') for i in range(25)]
    if changed:
        artists[0].update(name='Updated fixture', instagram='https://www.instagram.com/fixture_updated/',
                          bio='Synthetic public bio')
    return dict(schema=1, event=EVENT['slug'], revision=revision, stage='lineup',
                notice='', publishedAt='2026-12-01T00:00:00.000Z', artists=artists)


def poster(feed):
    return dict(schema_version=1, slug=feed['event'], revision=feed['revision'],
                published=True, artists=[dict(id=a['id'], display_name=a['name'],
                instagram_url=a['instagram'], soundcloud_url=a['soundcloud']) for a in feed['artists']])


def check(browser, path, width):
    page = browser.new_page(viewport={'width':width,'height':844},
                            reduced_motion='reduce', service_workers='block')
    page.set_default_timeout(4000)
    page.clock.set_fixed_time('2027-01-01T00:00:00Z')
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    feed = fixture(10)
    home, guide = path == '/', path == '/lineup/'
    rows = page.locator('#dj-list .dj' if home else
                        '#artists [data-artist]' if guide else '#artists .row')
    refresh = page.locator('#retry-lineup' if home else '#refresh')
    target = '/lineup.json' if home else '/api/lineup'
    count = 25 if home or guide else 5

    def intercept(route):
        url = urlsplit(route.request.url)
        if url.hostname != 'showdown.test' or route.request.method != 'GET':
            errors.append('Unexpected request: '+url.path)
            return route.abort()
        if url.path == '/event.json':
            return route.fulfill(json=EVENT)
        if url.path in ('/lineup.json','/api/lineup'):
            if feed is None:
                return route.fulfill(status=503, json={})
            return route.fulfill(json=poster(feed) if url.path == '/lineup.json' else feed)
        file = (ROOT / url.path.lstrip('/')).resolve()
        if file.is_dir():
            file /= 'index.html'
        assert file.is_relative_to(ROOT)
        return route.fulfill(path=file)

    page.route('**/*', intercept)
    page.goto(ORIGIN+path)

    def verify_visible(updated=False):
        expect(refresh).to_be_enabled()
        expect(rows).to_have_count(count)
        if home:
            expected = 'Updated fixture' if updated else 'Fixture 0'
            expect(rows.first.locator('.dj-name')).to_have_text(expected)
            assert page.locator('#dj-list .instagram').count() == 25
            assert page.locator('#dj-list .soundcloud').count() == 25
        elif guide:
            assert page.locator('#explore').is_visible()
            assert rows.filter(has_text='Updated fixture' if updated else 'Fixture 0').count() == 1
        else:
            expect(page.locator('#updated')).to_contain_text(f"Release {feed['revision']} ")

    def verify_cleared():
        expect(refresh).to_be_enabled()
        expect(rows).to_have_count(0)
        if home:
            expect(page.locator('#lineup-status')).to_contain_text('couldn')
            assert not page.locator('#guest-lineup').is_visible()
            assert page.locator('#dj-list a').count() == 0
            assert page.locator('#listing-notice').is_hidden()
        elif guide:
            expect(page.locator('#emptyTitle')).to_have_text('Lineup unavailable')
            assert not page.locator('dialog[open]').count()
            assert page.locator('#artists a').count() == 0
        else:
            expect(page.locator('#headline')).to_have_text('Awaiting update')
            assert not page.locator('#updated').text_content()

    def update(next_feed):
        nonlocal feed
        feed = next_feed
        with page.expect_response(lambda response: urlsplit(response.url).path == target):
            page.evaluate("dispatchEvent(new Event('online'))")
        expect(refresh).to_be_enabled()

    verify_visible()
    # An identical repeat is safe; object key order/irrelevant fields cannot
    # cause a false conflict in the validated public projection.
    equivalent = copy.deepcopy(feed)
    equivalent['unused'] = 'ignored'
    update(equivalent)
    verify_visible()
    if guide:
        rows.filter(has_text='Fixture 0').first.click()
        expect(page.locator('dialog[open]')).to_be_visible()
    # Different public bytes at the same revision must clear earlier cards.
    update(fixture(10, True))
    verify_cleared()
    update(fixture(10))
    verify_cleared()
    update(fixture(11, True))
    verify_visible(True)
    # Neither a failed poll, reconnect nor a cleared DOM loses the identity.
    update(None)
    verify_cleared()
    update(fixture(11))
    verify_cleared()
    update(fixture(11, True))
    verify_cleared()
    update(fixture(12))
    verify_visible()
    assert not errors, errors
    page.close()
    print(path, width, 'passed same-revision conflict, retry, newer release and outage recovery')


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'), args=['--no-proxy-server'])
    try:
        for width in (390, 1440):
            for path in ('/', '/lineup/', '/screen/'):
                check(browser, path, width)
    finally:
        browser.close()

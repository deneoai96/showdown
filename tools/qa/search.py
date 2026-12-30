"""Compare the built guest screens without contacting any live service."""
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path('dist').resolve()
POSTER = json.loads(Path('data/melbourne-2027.json').read_text(encoding='utf-8'))
ARTISTS = [dict(id=a['id'], name=a['display_name'], instagram=a['instagram_url'])
           for a in POSTER['artists']]
FEED = dict(schema=1, event=POSTER['slug'], stage='lineup', notice='',
            revision=POSTER['revision'], publishedAt='2026-12-01T00:00:00.000Z', artists=ARTISTS)
BASE = 'https://showdown.test/'


def exercise(browser, width):
    context = browser.new_context(viewport={'width': width, 'height': 820},
                                  reduced_motion='reduce', service_workers='block')
    context.set_default_timeout(4500)
    page = context.new_page()
    page.clock.set_fixed_time('2027-01-22T12:00:00Z')
    errors, reads = [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    feed = FEED

    def intercept(route):
        req = route.request
        url = urlsplit(req.url)
        if url.hostname != 'showdown.test' or req.method != 'GET':
            errors.append('Unexpected request ' + url.hostname)
            return route.abort()
        if url.path in ('/lineup.json', '/api/lineup'):
            reads.append(req.url)
            return route.fulfill(json=POSTER if url.path == '/lineup.json' else feed)
        path = (ROOT / url.path.lstrip('/')).resolve()
        if path.is_dir():
            path = path / 'index.html'
        assert path.is_relative_to(ROOT)
        return route.fulfill(path=path)

    context.route('**/*', intercept)
    first = ARTISTS[0]
    handle = '@' + first['instagram'].split('/')[3].upper()
    queries = [handle, '@', '@j.', 'callmejosh', 'dj qualitytime', 'which-hazel', 'justkeepwingin',
               ' BÁSS KAT ', 'ca1dz', '@no..match']
    queries += ['@' + a['instagram'].split('/')[3] for a in ARTISTS]

    def compare(home):
        page.goto(BASE if home else BASE + 'lineup/')
        cards = '#dj-list .dj' if home else '#artists [data-artist]'
        expect(page.locator(cards)).to_have_count(25)
        if not home:
            expect(page.locator('#refresh')).to_be_enabled()
        before = reads.copy()
        results = page.evaluate("""({queries, cards, home}) => {
          const input = document.querySelector(home ? '#dj-search' : '#search');
          return queries.map(q => {
            input.value = q;
            input.dispatchEvent(new Event('input', {bubbles:true}));
            return [...document.querySelectorAll(cards)].filter(c => !c.hidden)
              .map(c => home ? c.id.slice(3) : c.dataset.artist).sort();
          });
        }""", dict(queries=queries, cards=cards, home=home))
        assert before == reads and page.url == (BASE if home else BASE + 'lineup/')
        return results

    home, guide = compare(True), compare(False)
    for q, expected, actual in zip(queries, home, guide):
        assert actual == expected, (width, q, expected, actual)
    assert home[0] == [first['id']] and len(home[1]) == 25 and not home[9]
    for artist, result in zip(ARTISTS, guide[-25:]):
        assert artist['id'] in result

    search = page.get_by_role('searchbox', name='Search by artist, Instagram handle, genre or city')
    results = page.locator('#artists [data-artist]')
    expect(search).to_have_attribute('aria-controls', 'artists')
    search.fill('@no..match')
    expect(page.locator('#results')).to_contain_text('0 DJs')
    page.get_by_role('button', name='Clear filters').click()
    expect(search).to_be_focused()
    expect(results).to_have_count(25)
    search.fill(handle)
    page.locator('#artists [data-save]').click()
    expect(page.locator('#total')).to_have_text('1')

    def update(**fields):
        nonlocal feed
        feed = dict(feed, revision=feed['revision'] + 1, **fields)
        if feed['stage'] == 'hidden':
            feed.pop('releasedRounds', None)
        page.evaluate("window.dispatchEvent(new Event('online'))")
        expect(page.locator('#refresh')).to_be_enabled()

    # Correct the public profile while a guest is using the current search.
    results.focus()
    update(notice='Local rehearsal')
    expect(results).to_be_focused()
    update(artists=[dict(first, instagram='')] + ARTISTS[1:])
    expect(results).to_have_count(0)
    expect(search).to_be_focused()
    expect(search).to_have_value(handle)
    search.fill('@')
    expect(results).to_have_count(24)
    page.locator('[data-view="saved"]').click()
    expect(results).to_have_attribute('data-artist', first['id'])
    results.click()
    expect(page.locator('#profile')).to_be_visible()
    expect(page.locator('#profile a[href*="instagram.com"]')).to_have_count(0)
    page.locator('#close').click()
    expect(page.locator('#profile')).not_to_be_visible()
    expect(results).to_be_focused()
    saved = page.locator('#artists [data-save]')
    saved.focus()
    update(notice='')
    expect(saved).to_be_focused()
    saved.press('Enter')
    expect(page.get_by_role('button', name='Explore artists')).to_be_focused()
    page.keyboard.press('Enter')
    expect(search).to_be_focused()
    expect(results).to_have_count(25)

    # Only these local fixtures have genres and an announced round.
    fixtures = [dict(id=f'fixture-{i}', name=f'Fixture {i:02}', round=1 if i < 5 else None,
                     genres='Sample' if i in (0, 8) else 'Other', city='Fixture City')
                for i in range(25)]
    for a in fixtures[5:]:
        del a['round']
    fixtures[0].update(instagram='https://www.instagram.com/fixture.one_/')
    fixtures[8].update(instagram='https://www.instagram.com/fixture.two_/')
    update(stage='rounds', releasedRounds=[1], artists=fixtures)
    search.fill('@fixture.')
    expect(results).to_have_count(2)
    page.locator('#genre').select_option('sample')
    page.locator('[data-round="1"]').click()
    expect(results).to_have_attribute('data-artist', 'fixture-0')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.locator('#genre').select_option('other')
    expect(results).to_have_count(0)
    page.get_by_role('button', name='Clear filters').click()
    expect(results).to_have_count(25)
    search.fill('city sample')
    expect(results).to_have_count(2)
    search.fill('@fixture.')
    update(artists=[dict(fixtures[0], instagram='')] + fixtures[1:])
    expect(search).to_be_focused()
    expect(results).to_have_attribute('data-artist', 'fixture-8')
    update(stage='hidden', artists=[])
    expect(page.locator('#emptyTitle')).to_have_text('Stay tuned')
    expect(page.locator('#explore')).to_be_hidden()
    expect(results).to_have_count(0)
    assert not errors, errors
    context.close()
    print(width, 'passed homepage parity, corrections, saved profiles, filters and withdrawal')


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    try:
        for width in (320, 390, 768, 1440):
            exercise(browser, width)
    finally:
        browser.close()

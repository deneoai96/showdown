"""Venue operator rehearsal using only synthetic, intercepted releases."""
import os
from datetime import datetime, timedelta
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from schedule_fixture import ROOT, EVENT, CROSSING, schedule, iso


def release(revision, *groups):
    data = schedule(revision)
    data.update(stage='rounds' if groups else 'lineup', notice=f'Fixture notice {revision}')
    if groups:
        data['releasedRounds'] = list(groups)
    for artist in data['artists']:
        del artist['start'], artist['end']
        if artist['round'] not in groups:
            del artist['round']
    return data


def check(browser, width, height):
    page = browser.new_page(viewport=dict(width=width, height=height),
                            reduced_motion='reduce', timezone_id='America/Los_Angeles',
                            service_workers='block')
    page.set_default_timeout(4000)
    page.clock.install(time=CROSSING - timedelta(minutes=1))
    page.clock.pause_at(CROSSING)
    errors, reads = [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    feed, event = release(4, 2, 4), EVENT

    def intercept(route):
        url = urlsplit(route.request.url)
        if url.hostname != 'showdown.test' or route.request.method != 'GET':
            errors.append(url.path)
            return route.abort()
        if url.path in ('/event.json', '/api/lineup'):
            reads.append(url.path)
            data = event if url.path == '/event.json' else feed
            if data is None:
                return route.fulfill(status=503, json={})
            return route.fulfill(json=data)
        path = (ROOT / url.path.lstrip('/')).resolve()
        if path.is_dir():
            path = path / 'index.html'
        assert path.is_relative_to(ROOT)
        return route.fulfill(path=path)

    page.route('**/*', intercept)
    page.goto('https://showdown.test/screen/')
    refresh = page.locator('#refresh')
    headline = page.locator('#headline')
    rows = page.locator('#artists .row')
    cycle = page.locator('#cycle')

    def settle():
        expect(refresh).to_be_enabled()

    def expect_group(number, paused=True):
        settle()
        assert headline.text_content() == f'Round {number:02} / 05', (width, headline.text_content(), number)
        assert rows.count() == 5
        expected = [a['name'] for a in feed['artists'] if a.get('round') == number]
        assert rows.locator('.name').all_text_contents() == expected
        expect(cycle).to_have_text('Play' if paused else 'Pause')
        expect(page.locator('#updated')).to_contain_text(f"Release {feed['revision']} ")
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')

    def cleared():
        assert not rows.count() and not page.locator('#artists').text_content()
        assert not page.locator('#notice').text_content() and not page.locator('#updated').text_content()
        assert 'Fixture' not in page.locator('body').text_content()
        for selector in ('#prev', '#cycle', '#next'):
            expect(page.locator(selector)).to_be_disabled()

    def signal(name):
        page.evaluate('name => dispatchEvent(new Event(name))', name)

    def update(data):
        nonlocal feed
        feed = data
        signal('online')
        settle()

    def hold():
        # The older response has left the server but not reached the decoder.
        page.evaluate("""() => {
          const original = window.fetch;
          window.resumeFeed = null;
          window.fetch = async (...args) => {
            const response = await original(...args);
            if (args[0] === '/api/lineup') {
              window.fetch = original;
              const read = response.text.bind(response);
              window.feedRead = new Promise(done => {
                response.text = async () => {
                  const text = await read();
                  done();
                  return text;
                };
              });
              await new Promise(resolve => window.resumeFeed = resolve);
            }
            return response;
          };
        }""")
        signal('online')
        page.wait_for_function('!!window.resumeFeed', polling=20)
        expect(refresh).to_be_disabled()

    def resume():
        page.evaluate('() => { resumeFeed(); return feedRead; }')

    expect_group(2)
    page.locator('#next').click()
    expect_group(4)
    # Event details have their own verified snapshot, not the artist release
    # revision. A correction must update the header without moving or rebuilding
    # the selected group, and must not restart automatic rotation.
    edition = page.locator('#edition')
    expect(edition).to_contain_text('Sat 23 Jan')
    page.evaluate("window.originalRows = [...document.querySelectorAll('#artists .row')]")
    corrected = dict(EVENT, venue='Fixture corrected venue', address='Fixture corrected address',
        starts_at=iso(datetime.fromisoformat(EVENT['starts_at']) + timedelta(days=1)),
        ends_at=iso(datetime.fromisoformat(EVENT['ends_at']) + timedelta(days=1)))
    event = corrected
    update(feed)
    expect(edition).to_contain_text('Sun 24 Jan')
    expect(edition).to_contain_text('Fixture corrected venue')
    expect_group(4)
    assert page.evaluate("[...document.querySelectorAll('#artists .row')].every((row, i) => row === originalRows[i])")
    cycle.evaluate('button => button.click()')
    page.clock.fast_forward(13999)
    event = EVENT
    update(feed)
    expect(edition).to_contain_text('Sat 23 Jan')
    expect(edition).to_contain_text(EVENT['venue'])
    expect_group(4, paused=False)
    assert page.evaluate("[...document.querySelectorAll('#artists .row')].every((row, i) => row === originalRows[i])")
    page.clock.fast_forward(1)
    expect_group(2, paused=False)
    # The idle desktop overlay is intentionally non-clickable until activity.
    # Exercise its keyboard control rather than forcing a hidden pointer click.
    page.locator('#next').press('Enter')
    expect_group(4)
    signal('offline')
    cleared()
    # Inserting an earlier round changes the page index, not the operator's choice.
    update(release(5, 1, 2, 4))
    expect_group(4)
    update(None)
    cleared()
    update(release(4, 2, 4))
    cleared()
    update(release(6, 1, 4, 5))
    expect_group(4)
    page.locator('#next').click()
    expect_group(5)
    hold()
    signal('offline')
    cleared()
    settle()
    feed = schedule(7)
    refresh.click()
    expect_group(5)
    expect(rows.nth(1)).to_contain_text('Sat 23 Jan')
    expect(rows.nth(1)).to_contain_text('Sun 24 Jan')
    resume()
    expect_group(5)
    # With timed cards, use the corrected event day only if every appearance
    # still fits the event. The published slot times must remain unchanged.
    slots = rows.all_text_contents()
    event = dict(EVENT, starts_at=iso(datetime.fromisoformat(EVENT['starts_at']) - timedelta(days=1)))
    update(feed)
    expect(edition).to_contain_text('Fri 22 Jan')
    expect(edition).to_contain_text('Scheduled sets')
    expect_group(5)
    assert rows.all_text_contents() == slots
    event = corrected
    update(feed)
    cleared()
    event = EVENT
    update(feed)
    expect_group(5)
    expect(edition).to_contain_text('Sat 23 Jan')
    assert rows.all_text_contents() == slots

    # A suspended document cannot reveal names in response to an online event.
    page.evaluate("""() => {
      Object.defineProperty(document, 'hidden', {configurable:true, value:true});
      document.dispatchEvent(new Event('visibilitychange'));
    }""")
    cleared()
    before = len(reads)
    signal('online')
    settle()
    assert len(reads) == before
    cleared()
    feed = schedule(8, 2)
    page.evaluate("""() => {
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    }""")
    expect_group(5)
    expect(rows.nth(1)).to_contain_text('11:57 pm')
    if width >= 1280:
        assert page.evaluate('document.documentElement.scrollHeight <= innerHeight')

    # A removed round falls back to the first public one, even if it later returns.
    update(release(9, 2, 3))
    expect_group(2)
    update(release(10, 1, 2, 5))
    expect_group(2)
    page.locator('#next').click()
    expect_group(5)
    hold()
    update(dict(release(11), stage='hidden', artists=[], notice=''))
    cleared()
    resume()
    cleared()
    update(release(10, 1, 2, 5))
    cleared()
    update(release(12, 1, 3, 5))
    expect_group(1)
    page.locator('#prev').click()
    expect_group(5)
    event = dict(slug=EVENT['slug'], published=False)
    update(feed)
    cleared()
    event = EVENT
    update(feed)
    expect_group(1)

    # A poster page must never be interpreted as a round.
    update(release(13))
    page.locator('#next').click()
    expect(headline).to_contain_text('02 / 05')
    signal('offline')
    cleared()
    update(feed)
    expect(headline).to_contain_text('02 / 05')
    update(release(14, 1, 2, 3))
    expect_group(1)
    page.locator('#next').click()
    page.clock.fast_forward(20000)
    expect_group(2)
    # Give each recovered page a complete 14 seconds, including after resuming Play.
    cycle.evaluate('button => button.click()')
    page.clock.fast_forward(13500)
    expect_group(2, paused=False)
    signal('offline')
    cleared()
    page.clock.fast_forward(300)
    update(feed)
    page.clock.fast_forward(13999)
    expect_group(2, paused=False)
    page.clock.fast_forward(1)
    expect_group(3, paused=False)
    # The next automatic poll still applies withdrawals while paused.
    cycle.evaluate('button => button.click()')
    feed = dict(release(15), stage='hidden', artists=[], notice='')
    page.clock.fast_forward(6000)
    settle()
    cleared()
    update(release(16, 2))
    expect_group(2)
    expect(cycle).to_be_disabled()
    # Kiosks may miss an online event. A visible screen should retry on its own.
    signal('offline')
    cleared()
    before = len(reads)
    page.clock.fast_forward(20000)
    settle()
    assert len(reads) == before + 2, 'no automatic recovery after offline'
    expect_group(2)
    assert page.evaluate('!localStorage.length && !sessionStorage.length')
    if width >= 1024:
        # At venue resolutions the maximum announcement must leave room
        # for all five overnight sets and the revision in the footer.
        timed = schedule(17)
        timed['notice'] = ('FIXTURE VENUE INFORMATION. ' * 12)[:280].strip()
        for artist in timed['artists']:
            artist['name'] = artist['name'].replace('Fixture ', 'Fixture Name ')
        update(timed)
        page.locator('#prev').evaluate('b => b.click()')
        # Round 2 was still public. Move back through 1 to the overnight round.
        page.locator('#prev').evaluate('b => b.click()')
        expect_group(5)
        expect(page.locator('#notice')).to_have_text(timed['notice'])
        assert page.evaluate('document.documentElement.scrollHeight <= innerHeight')
    assert not errors, errors
    page.close()
    print(width, height, 'passed live event corrections, rotation, selection, changing rounds, retry, late replies, midnight and withdrawals')


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    try:
        for size in [(320, 720), (390, 844), (768, 1024), (1024, 768), (1280, 720), (1920, 1080)]:
            check(browser, *size)
    finally:
        browser.close()

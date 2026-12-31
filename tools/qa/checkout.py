"""Check guest checkout with local fixtures. No network, account or real checkout."""
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path('dist').resolve()
EVENT = json.loads((ROOT / 'event.json').read_text(encoding='utf-8'))
HOME = 'https://showdown.test/lineup/'
RA = 'https://ra.co/events/2581346'
FEED = dict(schema=1, event=EVENT['slug'], stage='lineup', revision=4, notice='',
            publishedAt='2026-12-01T00:00:00.000Z',
            artists=[dict(id=f'fixture-{n}', name=f'Fixture {n:02d}') for n in range(25)])
HIDDEN = dict(FEED, stage='hidden', revision=5, artists=[])
WITHDRAWN = dict(slug=EVENT['slug'], published=False)


def exercise(browser, width):
    context = browser.new_context(viewport={'width': width, 'height': 820},
                                  timezone_id='America/Los_Angeles', reduced_motion='reduce',
                                  service_workers='block')
    context.set_default_timeout(4000)
    page = context.new_page()
    page.clock.set_fixed_time('2027-01-23T12:55:00Z')
    errors, navigations, reads = [], [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    snapshot, feed = EVENT, FEED

    def intercept(route):
        req = route.request
        url = urlsplit(req.url)
        if req.url == RA and req.method == 'GET' and req.is_navigation_request():
            navigations.append(req.url)
            return route.fulfill(status=204)
        if url.hostname != 'showdown.test' or req.method != 'GET':
            errors.append('Unexpected request ' + url.hostname)
            return route.abort()
        if url.path in ('/event.json', '/api/lineup'):
            reads.append(url.path)
            data = snapshot if url.path == '/event.json' else feed
            if data is None:
                return route.fulfill(status=503, json={})
            return route.fulfill(json=data)
        path = (ROOT / url.path.lstrip('/')).resolve()
        if path.is_dir():
            path = path / 'index.html'
        assert path.is_relative_to(ROOT)
        return route.fulfill(path=path)

    context.route('**/*', intercept)
    top = page.locator('#tickets')
    profile = page.locator('[data-tickets]')
    refresh = page.locator('#refresh')

    def open_guide():
        nonlocal snapshot, feed
        snapshot, feed = EVENT, FEED
        page.goto(HOME)
        expect(top).to_be_visible()
        expect(page.locator('#artists [data-artist]')).to_have_count(25)
        expect(refresh).to_be_enabled()
        reads.clear()
        navigations.clear()

    def hold(start):
        # Suspend the completed event read, leaving the public response intact.
        page.evaluate("""() => {
          const original = window.fetch;
          window.releaseCheck = null;
          window.fetch = async (...args) => {
            const response = await original(...args);
            if (args[0] === '/event.json') {
              window.fetch = original;
              await new Promise(resolve => window.releaseCheck = resolve);
            }
            return response;
          };
        }""")
        start()
        page.wait_for_function('!!window.releaseCheck')
        expect(refresh).to_be_disabled()

    def settle():
        expect(refresh).to_be_enabled()
        page.evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))')
        assert not errors, errors

    def finish():
        page.evaluate('releaseCheck()')
        settle()

    def poll():
        page.evaluate("dispatchEvent(new Event('online'))")

    def allowed(control):
        count = len(navigations)
        before = len(reads)
        with page.expect_request(RA):
            control.click()
        settle()
        assert navigations[count:] == [RA]
        assert sorted(reads[before:]) == ['/api/lineup', '/event.json']

    open_guide()
    page.locator('[data-artist="fixture-0"]').click()
    hold(profile.click)
    page.keyboard.press('Escape')
    expect(page.locator('#profile')).to_be_hidden()
    page.locator('[data-artist="fixture-1"]').click()
    finish()
    assert not navigations, 'checkout continued after closing the first profile'
    allowed(profile)

    open_guide()
    hold(poll)
    snapshot = WITHDRAWN
    top.click()
    finish()
    assert not navigations, 'pre-tap snapshot authorised checkout'
    expect(top).to_be_hidden()
    assert reads.count('/event.json') == 2

    open_guide()
    hold(top.click)
    page.click('[data-view="saved"]')
    page.click('[data-view="artists"]')
    finish()
    assert not navigations, 'checkout continued after leaving the view'
    hold(top.click)
    page.keyboard.press('Escape')
    finish()
    assert not navigations
    expect(top).to_be_enabled()
    hold(top.click)
    expect(top).to_have_attribute('aria-busy', 'true')
    page.keyboard.press('Tab')
    finish()
    assert not navigations, 'ticket handoff followed a keyboard user into another action'
    hold(top.click)
    page.evaluate("""() => {
        Object.defineProperty(document,'hidden',{configurable:true, value:true});
        document.dispatchEvent(new Event('visibilitychange'));
        delete document.hidden;
    }""")
    finish()
    assert not navigations
    expect(top).to_be_enabled()

    open_guide()
    snapshot = dict(EVENT, address='Synthetic correction')
    top.click()
    expect(page.locator('#status')).to_contain_text('changed')
    assert not navigations
    allowed(top)

    open_guide()
    feed = None
    allowed(top)
    expect(page.locator('#tickets')).to_be_visible()
    expect(page.locator('#emptyTitle')).to_have_text('Lineup unavailable')
    feed = HIDDEN
    allowed(top)
    expect(page.locator('#emptyTitle')).to_have_text('Stay tuned')

    # A shared artist link can land during a lineup-only outage. A recovered
    # feed must not open the old modal over an explicit header checkout.
    def shared_outage():
        nonlocal feed, snapshot
        feed, snapshot = None, EVENT
        navigations.clear()
        page.goto(HOME + '?artist=fixture-7&view=saved&private=discard')
        expect(page.locator('#emptyTitle')).to_have_text('Lineup unavailable')
        expect(top).to_be_visible()
        settle()
        feed = FEED
        reads.clear()

    shared_outage()
    allowed(top)
    expect(page.locator('#profile')).to_be_hidden()
    assert page.url == HOME + '?view=saved'

    # A queued poll can recover before the click's own check. Still demand
    # the second snapshot and honour a withdrawal before leaving SHOWDOWN.
    shared_outage()
    hold(poll)
    top.click()
    snapshot = WITHDRAWN
    finish()
    expect(top).to_be_hidden()
    assert not navigations and reads.count('/event.json') == 2
    expect(page.locator('#profile')).to_be_hidden()

    shared_outage()
    snapshot = dict(EVENT, address='Synthetic correction')
    top.click()
    settle()
    expect(page.locator('#status')).to_contain_text('changed')
    expect(page.locator('#profile')).to_be_hidden()
    assert not navigations

    shared_outage()
    hold(top.click)
    page.keyboard.press('Escape')
    finish()
    assert not navigations
    expect(page.locator('#profile')).to_be_hidden()

    for invalid in (None, WITHDRAWN, dict(EVENT, ticket_url=RA + '?unexpected'),
                    dict(EVENT, slug='different-event')):
        open_guide()
        snapshot = invalid
        top.click()
        expect(top).to_be_hidden()
        settle()
        assert not navigations

    open_guide()
    feed = dict(HIDDEN, eventWithdrawn=True)
    top.click()
    expect(top).to_be_hidden()
    feed = None
    poll()
    settle()
    assert not navigations
    expect(top).to_be_hidden()
    # A stale revision must not lift a confirmed withdrawal.
    feed = FEED
    poll()
    settle()
    expect(top).to_be_hidden()
    feed = dict(FEED, revision=HIDDEN['revision'])
    poll()
    expect(top).to_be_visible()
    allowed(top)

    open_guide()
    hold(top.click)
    page.evaluate("dispatchEvent(new Event('offline'))")
    expect(top).to_be_hidden()
    finish()
    assert not navigations
    poll()
    expect(top).to_be_visible()
    allowed(top)

    open_guide()
    hold(top.click)
    page.evaluate("document.querySelector('#tickets').click()")
    with page.expect_request(RA):
        finish()
    assert navigations == [RA] and reads.count('/event.json') == 1

    open_guide()
    page.locator('[data-artist="fixture-0"]').click()
    hold(profile.click)
    page.clock.set_fixed_time(EVENT['ends_at'])
    finish()
    expect(top).to_be_hidden()
    expect(profile).to_be_hidden()
    assert not navigations
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    if width == 390:
        # Local cutoff must also apply without a new network response.
        timer = context.new_page()
        timer.on('pageerror', lambda error: errors.append(str(error)))
        timer.clock.install(time='2027-01-23T14:59:40Z')
        timer.clock.pause_at('2027-01-23T14:59:59Z')
        timer.goto(HOME + '?artist=fixture-2')
        expect(timer.locator('[data-tickets]')).to_be_visible()
        before = len(reads)
        timer.clock.fast_forward(1000)
        expect(timer.locator('[data-tickets]')).to_be_hidden()
        expect(timer.locator('#tickets')).to_be_hidden()
        assert len(reads) == before and not navigations
    assert not errors, errors
    context.close()
    print(width, 'passed intercepted checkout, cancellations, feed faults, corrections and closing time')


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    try:
        for width in (320, 390, 768, 1440):
            exercise(browser, width)
    finally:
        browser.close()

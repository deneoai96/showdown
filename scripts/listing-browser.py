"""Run after npm run build with Python Playwright and Chromium. No network."""
import asyncio
import json
import os
import sys
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.async_api import async_playwright

DIST = Path('dist').resolve()
EVENT = json.loads((DIST / 'event.json').read_text())
COMPILED = json.load(sys.stdin) if '--compiled' in sys.argv else None
POSTER = COMPILED['initial']['body'] if COMPILED else json.loads(
    Path('data/melbourne-2027.json').read_text(encoding='utf-8'))
WITHDRAWN = dict(slug=EVENT['slug'], published=False)
HOME = 'https://showdown.test/'
RA = 'https://ra.co/events/2581346'


async def guarded(page):
    links = await page.locator('[data-ticket-url]').evaluate_all(
        'nodes => nodes.map(a => [a.getAttribute("href"), a.dataset.ticketUrl, a.target, a.rel])')
    return links == [['/tickets', RA, '_blank', 'noopener noreferrer']] * 4


async def exercise(browser, width):
    page = await browser.new_page(viewport={'width': width, 'height': 820},
                                  reduced_motion='reduce', service_workers='block')
    page.set_default_timeout(3500)
    errors, requests = [], []
    page.on('pageerror', lambda err: errors.append(str(err)))
    release = asyncio.Event()

    async def intercept(route):
        url = urlsplit(route.request.url)
        if url.hostname != 'showdown.test' or route.request.method != 'GET':
            errors.append(url.path)
            return await route.abort()
        if url.path == '/event.json':
            requests.append(route.request)
            if len(requests) == 1:
                return await route.fulfill(json=EVENT)
            if len(requests) == 2:
                await asyncio.wait_for(release.wait(), 15)
                return await route.fulfill(json=EVENT)
            return await route.fulfill(json=WITHDRAWN)
        if url.path == '/lineup.json':
            return await route.fulfill(json=POSTER)
        path = (DIST / (url.path[1:] or 'index.html')).resolve()
        assert path.is_relative_to(DIST)
        await route.fulfill(path=path)

    await page.route('**/*', intercept)
    await page.add_init_script("""Object.defineProperty(navigator,'clipboard',{value:{
        writeText: () => new Promise(resolve => window.finishCopy = resolve)
    }});""")
    await page.goto(HOME)
    assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    assert await guarded(page)
    assert await page.locator('.calendar').get_attribute('href') == 'showdown.ics'
    await page.wait_for_selector('.dj', state='attached')
    assert await page.locator('.dj').count() == 25
    assert await page.locator('.dj-profile').count() == 41
    first = page.locator('.dj').first
    first_id = await first.get_attribute('id')
    handle = (await first.locator('.instagram').get_attribute('href')).split('/')[3]
    await page.fill('#dj-search', '@' + handle.upper())
    assert await first.is_visible()
    await first.locator('.save-dj').click()
    await page.click('#saved-only')
    assert await page.locator('.dj:visible').count() == 1
    await page.wait_for_selector('#google-maps[href]')
    await page.evaluate(
        """document.querySelector('[name=travel][value=walking]').click()""")
    assert 'travelmode=walking' in await page.locator('#google-maps').get_attribute('href')
    await page.click('#venue-didi')
    await page.wait_for_function('!!window.finishCopy')
    if width == 390:
        await page.fill('[name=artist_name]', 'Fixture')
    # Hold a complete, newer poster in flight until after event withdrawal.
    await page.evaluate("""() => {
        const original = window.fetch;
        window.lineupRequests = 0;
        window.fetch = async (url, options) => {
            if (url !== '/lineup.json') return original(url, options);
            window.lineupRequests++;
            const result = await original(url, options);
            const data = await result.json();
            data.revision++;
            await new Promise(resolve => window.releasePoster = resolve);
            return Response.json(data);
        };
    }""")
    assert len(requests) == 1
    await page.evaluate("""() => {
        for (const type of ["online","pageshow","pageshow"]) dispatchEvent(new Event(type));
    }""")
    await page.wait_for_function('!!window.releasePoster')
    assert await page.locator('#venue [data-venue-url][href],#continue-ride[href]').count() == 0
    assert await page.locator('#copy-address').is_visible()
    assert await page.locator('#check-directions').is_visible()
    release.set()
    await page.wait_for_selector('#listing-notice:visible')
    assert len(requests) == 3
    assert await page.locator('#venue [data-venue-url][href],#continue-ride[href],#check-directions[href]').count() == 0
    assert await page.locator('.calendar[href], [data-ticket-url][href], a[href^="https://ra.co/"]').count() == 0
    assert not await page.locator('#lineup').is_visible()
    assert not await page.locator('#venue').is_visible()
    assert await page.locator('#interest-form').is_visible()
    if width == 390:
        assert await page.input_value('[name=artist_name]') == 'Fixture'
        assert await page.evaluate('document.activeElement.name') == 'artist_name'
    else:
        assert await page.evaluate('document.activeElement.id') == 'listing-notice'
    await page.evaluate("""id => {
        finishCopy();
        releasePoster();
        dispatchEvent(new Event('online'));
        location.hash = id;
    }""", first_id)
    await page.wait_for_function('location.hash.startsWith("#dj-")')
    await page.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
    assert len(requests) == 3 and page.url.startswith(HOME)
    assert await page.locator('#dj-list .dj, #lineup .dj-profile[href]').count() == 0
    assert await page.input_value('#dj-url') == ''
    assert await page.evaluate('lineupRequests') == 1
    assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    assert not errors, errors
    await page.close()
    print(width, 'guest flow, reconnect, pending ride, focus and withdrawal passed')


async def retries(browser):
    page = await browser.new_page()
    page.set_default_timeout(3500)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    await page.add_init_script("""{
      const original = window.setTimeout.bind(window);
      window.delays = [];
      window.setTimeout = (fn, ms, ...args) => {
        if (fn.name !== 'refreshListing') return original(fn, ms, ...args);
        delays.push(ms);
        window.poll = fn;
        return 0;
      };
    }""")
    snapshots = [
        (503, 'application/json', WITHDRAWN),
        (200, 'application/jsonp', WITHDRAWN),
        (200, 'application/json', dict(WITHDRAWN, slug='another-event')),
        (200, 'application/json', EVENT),
        (200, 'application/json', dict(WITHDRAWN, published='false')),
        (200, 'Application/JSON; charset=UTF-8', WITHDRAWN),
    ]

    async def intercept(route):
        url = urlsplit(route.request.url)
        if url.hostname != 'showdown.test' or route.request.method != 'GET':
            errors.append(url.path)
            return await route.abort()
        if url.path == '/event.json':
            status, mime, data = snapshots.pop(0)
            return await route.fulfill(status=status, content_type=mime, body=json.dumps(data))
        if url.path == '/lineup.json':
            return await route.fulfill(json=POSTER)
        path = (DIST / (url.path[1:] or 'index.html')).resolve()
        assert path.is_relative_to(DIST)
        await route.fulfill(path=path)

    await page.route('**/*', intercept)
    await page.goto(HOME)
    for index, delay in enumerate([15000, 60000, 300000, 300000, 15000]):
        await page.wait_for_function(f'delays.length === {index + 1}')
        assert await page.evaluate('delays.at(-1)') == delay
        assert await page.locator('#venue').is_visible()
        assert await guarded(page)
        verified = index == 3
        assert await page.locator('#venue [data-venue-url][href]').count() == (5 if verified else 0)
        assert await page.locator('#check-directions').is_visible() != verified
        assert await page.locator('#copy-address').is_visible()
        await page.evaluate('poll()')
    await page.wait_for_selector('#listing-notice:visible')
    assert await page.evaluate('delays.length') == 5
    assert not snapshots and not errors, errors
    await page.close()
    print('retry timing, malformed responses, recovery and terminal stop passed')


async def corrections(browser, width):
    page = await browser.new_page(viewport={'width': width, 'height': 850},
                                  timezone_id='America/Los_Angeles', reduced_motion='reduce')
    await page.clock.set_fixed_time('2027-01-23T06:30:00Z')
    page.set_default_timeout(4000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    snapshot = EVENT

    async def intercept(route):
        url = urlsplit(route.request.url)
        if url.hostname != 'showdown.test' or route.request.method != 'GET':
            errors.append(url.path)
            return await route.abort()
        if url.path == '/event.json':
            return await route.fulfill(json=snapshot)
        if url.path == '/lineup.json':
            return await route.fulfill(json=POSTER)
        path = (DIST / (url.path[1:] or 'index.html')).resolve()
        assert path.is_relative_to(DIST)
        await route.fulfill(path=path)

    await page.route('**/*', intercept)
    await page.add_init_script("""Object.defineProperty(navigator,'clipboard',{value:{
        writeText: value => new Promise(resolve => {
            window.lastCopy = value;
            window.finishCopy = resolve;
        })
    }});""")
    await page.goto(HOME)
    await page.wait_for_selector('.dj', state='attached')
    await page.locator('.save-dj').first.click()
    await page.wait_for_selector('#google-maps[href]')
    await page.evaluate("document.querySelector('[name=travel][value=walking]').click()")
    await page.click('#venue-didi')
    await page.fill('[name=artist_name]', 'Fixture')
    assert await page.text_content('#edition') == 'On now'

    async def refresh(data):
        nonlocal snapshot
        snapshot = data
        async with page.expect_response(HOME + 'event.json') as response:
            await page.evaluate("dispatchEvent(new Event('online'))")
        await asyncio.wait_for((await response.value).finished(), 5)
        await page.evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))')

    changed = dict(EVENT, venue='Fixture Hall', address='Fixture A & B',
                   starts_at='2027-01-23T07:00:00Z', ends_at='2027-01-23T16:30:00Z')
    for invalid in [dict(changed, ticket_url=RA + '?invalid'),
                    dict(changed, starts_at='2027-02-30T07:00:00Z', ends_at='2027-03-03T07:00:00Z'),
                    dict(changed, ends_at=EVENT['starts_at']), dict(changed, venue=None),
                    dict(changed, contestant_count=24)]:
        await refresh(invalid)
        assert await page.text_content('#venue-address') == EVENT['address']
        assert await page.text_content('#edition') == 'On now'
    await refresh(dict(EVENT, starts_at=changed['starts_at'], ends_at=changed['ends_at']))
    assert await page.text_content('#edition') == 'Next event'
    assert '6pm' in await page.text_content('.logistics')
    assert '3:30am on Sunday 24 January 2027' in await page.text_content('#faq')
    assert await page.locator('.venue-preview').is_visible()
    await refresh(changed)
    assert await page.text_content('#venue-address') == changed['address']
    assert 'Fixture Hall' in await page.text_content('.when')
    assert not await page.locator('.venue-preview').is_visible()
    await page.evaluate('finishCopy()')
    assert await page.evaluate('document.activeElement.name') == 'artist_name'
    assert await page.input_value('[name=artist_name]') == 'Fixture'
    assert await page.locator('.save-dj').first.get_attribute('aria-pressed') == 'true'
    assert await guarded(page)
    assert (await page.locator('.calendar').get_attribute('href')).startswith('data:text/calendar')
    assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    for selector, key, mode in [('#apple-maps', 'daddr', 'dirflg=w'),
                                ('#google-maps', 'destination', 'travelmode=walking')]:
        href = await page.get_attribute(selector, 'href')
        assert parse_qs(urlsplit(href).query)[key] == [changed['address'] + ', Australia']
        assert mode in href and 'destination_place_id' not in href
    assert 'drop[0]' not in parse_qs(urlsplit(await page.get_attribute('#venue-uber', 'href')).query)
    await page.click('#venue-uber')
    assert await page.evaluate('lastCopy') == changed['address']
    # Hold a correction across a disconnect. It must never re-enable a stale pin,
    # even if the response succeeds after the offline signal and before reconnect.
    snapshot = EVENT
    await page.evaluate("""() => {
        const send=window.fetch;
        const schedule=window.setTimeout;
        window.setTimeout=(fn,ms,...args)=>{
            if(fn.name==='refreshListing') window.venueSettled=true;
            return schedule(fn,ms,...args);
        };
        window.fetch=async (url,opts)=>{
            if(url!=='/event.json') return send(url,opts);
            window.fetch=send;
            const r=await send(url,opts);
            await new Promise(resolve=>window.completeVenue=resolve);
            return r;
        };
        dispatchEvent(new Event('online'));
    }""")
    await page.wait_for_function('!!window.completeVenue')
    await page.evaluate("""() => {
        dispatchEvent(new Event('offline'));
        finishCopy();
        completeVenue();
    }""")
    await page.wait_for_function('window.venueSettled')
    assert await page.locator('#venue [data-venue-url][href],#continue-ride[href]').count() == 0
    assert 'Saved address' in await page.text_content('#venue-status')
    await page.evaluate('navigator.clipboard.writeText = undefined')
    await page.click('#copy-address')
    assert await page.input_value('#address-value') == changed['address']
    assert await page.locator('#manual-address').is_visible()
    await page.evaluate("dispatchEvent(new Event('offline'))")
    assert await page.locator('#manual-address').is_visible()
    await page.focus('#check-directions')
    await refresh(EVENT)
    assert await page.evaluate('document.activeElement.id') == 'apple-maps'
    assert await page.locator('.venue-preview').is_visible()
    assert 'destination_place_id' in await page.get_attribute('#google-maps', 'href')
    assert 'drop[0]' in parse_qs(urlsplit(await page.get_attribute('#venue-uber', 'href')).query)
    await refresh(WITHDRAWN)
    assert await page.locator('#listing-notice').is_visible()
    assert await page.input_value('[name=artist_name]') == 'Fixture'
    assert not errors, errors
    await page.close()
    print(width, 'Melbourne corrections, stale ride, draft and withdrawal passed')



async def poster_recovery(browser, width):
    """Use responses from the compiled Pages handler, including its real headers."""
    page = await browser.new_page(viewport={'width': width, 'height': 840},
                                  reduced_motion='reduce', service_workers='block')
    page.set_default_timeout(5000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    downloads = []
    page.on('download', downloads.append)
    poster = COMPILED['initial']
    delayed = asyncio.Event()
    event_started = asyncio.Event()
    hold_event = False
    confirm_event = False

    async def intercept(route):
        url = urlsplit(route.request.url)
        if url.hostname != 'showdown.test' or route.request.method != 'GET':
            errors.append(url.path)
            return await route.abort()
        if url.path == '/event.json':
            if hold_event:
                event_started.set()
                await asyncio.wait_for(delayed.wait(), 12)
                return await route.fulfill(json=dict(EVENT, venue='Late fixture'))
            if confirm_event:
                return await route.fulfill(json=EVENT)
            return await route.fulfill(status=503, json={})
        if url.path == '/lineup.json':
            return await route.fulfill(status=poster['status'], headers=poster['headers'],
                                       body=json.dumps(poster['body']))
        path = (DIST / (url.path[1:] or 'index.html')).resolve()
        assert path.is_relative_to(DIST)
        await route.fulfill(path=path)

    await page.route('**/*', intercept)
    await page.goto(HOME)
    await page.wait_for_selector('#dj-list .dj', state='attached')
    assert await page.locator('#dj-list .dj').count() == 25
    await page.locator('.save-dj').first.click()
    await page.fill('[name=artist_name]', 'Offline fixture')

    async def update(response, count):
        nonlocal poster
        poster = response
        async with page.expect_response(HOME + 'lineup.json'):
            await page.evaluate("dispatchEvent(new Event('online'))")
        await page.wait_for_function("!document.querySelector('#retry-lineup').disabled")
        actual = await page.locator('#dj-list .dj').count()
        assert actual == count, (poster['body'].get('revision'), actual, count)
        assert await page.locator('#venue').is_visible()
        assert await guarded(page)
        assert await page.locator('.calendar').get_attribute('href') == 'showdown.ics'
        if not count:
            assert await page.locator('#guest-lineup').is_hidden()
            assert await page.locator('.profile-key').is_hidden()
            assert not await page.input_value('#dj-url')

    initial = COMPILED['initial']
    stale = dict(initial, body=dict(initial['body'], revision=COMPILED['hidden']['body']['revision']))
    if width == 390:
        await update(COMPILED['hidden'], 0)
    else:
        # The first response is a withdrawal. A burst of reconnects must not
        # discard it in favour of a conflicting poster at the same revision.
        poster = COMPILED['hidden']
        await page.evaluate("""() => {
            const send = window.fetch;
            window.posterReads = 0;
            window.fetch = async (url, options) => {
                if (url !== '/lineup.json' || ++window.posterReads !== 1) return send(url, options);
                const response = await send(url, options);
                await new Promise(resolve => window.resumePoster = resolve);
                return response;
            };
            dispatchEvent(new Event('online'));
        }""")
        await page.wait_for_function('!!window.resumePoster')
        poster = stale
        async with page.expect_response(HOME + 'lineup.json'):
            await page.evaluate("""() => {
                dispatchEvent(new Event('online'));
                dispatchEvent(new Event('online'));
                resumePoster();
            }""")
        await page.wait_for_function("!document.querySelector('#retry-lineup').disabled")
        assert await page.locator('#dj-list .dj').count() == 0
        assert await page.evaluate('window.posterReads') == 2
    confirm_event = True
    if width == 1440:
        # The stale, contradictory poster above cannot authorise an export.
        await page.evaluate("document.querySelector('.calendar').click()")
        await page.wait_for_selector('#calendar-status:has-text("Could not confirm")')
        assert not downloads
    # Roster privacy does not withdraw the event calendar.
    poster = COMPILED['hidden']
    async with page.expect_download() as saved:
        await page.evaluate("document.querySelector('.calendar').click()")
    assert (await saved.value).suggested_filename == 'SHOWDOWN-Melbourne.ics'
    confirm_event = False
    await update(stale, 0)
    await update(initial, 0)
    await update(COMPILED['failed'], 0)
    if width == 1440:
        await update(COMPILED['republished'], 25)
        assert await page.locator('.save-dj').first.get_attribute('aria-pressed') == 'true'
        # A contradictory or mislabelled poster is not confirmation of event withdrawal.
        bad_headers = dict(COMPILED['withdrawn']['headers'])
        bad_headers['x-showdown-event-withdrawn'] = 'true'
        await update(dict(COMPILED['republished'], headers=bad_headers), 0)
        await update(dict(COMPILED['withdrawn'], headers={**bad_headers, 'content-type':'text/html'}), 0)
        await update(COMPILED['republished'], 25)

    hold_event = width == 1440
    confirm_event = True
    poster = COMPILED['bothHidden'] if width == 390 else COMPILED['withdrawn']
    async with page.expect_response(HOME + 'lineup.json'):
        await page.evaluate("document.querySelector('.calendar').click()")
    if hold_event:
        await asyncio.wait_for(event_started.wait(), 5)
    await page.wait_for_selector('#listing-notice:visible')
    if hold_event:
        async with page.expect_response(HOME + 'event.json') as late:
            delayed.set()
        await asyncio.wait_for((await late.value).finished(), 5)
        await page.evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))')
        assert await page.text_content('.venue-jump') == EVENT['venue']
    assert len(downloads) == 1
    assert await page.locator('.calendar[href], [data-ticket-url][href], a[href^="https://ra.co/"], #dj-list .dj').count() == 0
    assert await page.locator('#venue').is_hidden()
    assert await page.locator('#venue [data-venue-url][href],#check-directions[href],#continue-ride[href]').count() == 0
    assert await page.input_value('[name=artist_name]') == 'Offline fixture'
    assert await page.evaluate('document.activeElement.name') == 'artist_name'
    poster = COMPILED['restored']
    hold_event = False
    await page.click('#listing-notice a')
    await page.wait_for_selector('#dj-list .dj', state='attached')
    assert await page.locator('#dj-list .dj').count() == 25
    assert not errors, errors
    await page.close()
    print(width, 'compiled poster withdrawal, stale responses, event outage and recovery passed')

async def ticket_handoff(browser, width, mode):
    """Replay compiled responses. Record the redirect locally without following it."""
    ctx = await browser.new_context(viewport={'width': width, 'height': 820},
                                    java_script_enabled=mode != 'disabled',
                                    reduced_motion='reduce', service_workers='block')
    ctx.set_default_timeout(5000)
    errors, reads, targets = [], [], []
    directions = []
    responses = COMPILED['tickets']
    outcome = '302'

    async def intercept(route):
        url = urlsplit(route.request.url)
        if url.hostname != 'showdown.test' or route.request.method != 'GET':
            errors.append(url.path)
            return await route.abort()
        if url.path == '/directions':
            if url.query or 'referer' in route.request.headers:
                errors.append('Unexpected venue referral')
            directions.append(outcome)
            return await route.fulfill(**COMPILED['directions'][outcome])
        if url.path == '/tickets':
            reads.append(outcome)
            if url.query or 'referer' in route.request.headers:
                errors.append(('unexpected referral', len(reads)))
            reply = responses[outcome]
            if reply['status'] == 302:
                targets.append(reply['headers']['location'])
                return await route.fulfill(content_type='text/plain', body='Intercepted')
            return await route.fulfill(**reply)
        if url.path == '/event.json':
            if mode == 'outage':
                return await route.fulfill(status=503, body='')
            return await route.fulfill(json=EVENT)
        if url.path == '/lineup.json':
            return await route.fulfill(json=POSTER)
        if url.path == '/site.js' and mode == 'blocked':
            return await route.abort()
        path = (DIST / (url.path[1:] or 'index.html')).resolve()
        assert path.is_relative_to(DIST)
        return await route.fulfill(path=path)

    await ctx.route('**/*', intercept)
    page = await ctx.new_page()
    page.on('pageerror', lambda error: errors.append(str(error)))
    await page.goto(HOME)
    if mode in ('online', 'outage'):
        await page.wait_for_selector('.dj', state='attached')
    assert await guarded(page)
    assert not reads
    links = page.locator('[data-ticket-url]')

    async def activate(index):
        link = links.nth(index)
        if index >= 2:
            await link.locator('xpath=ancestor::details/summary').click()
        assert await link.is_visible()
        async with page.expect_popup() as popup:
            await link.focus()
            await link.press('Enter')
        tab = await popup.value
        await tab.wait_for_load_state('domcontentloaded')
        assert await tab.evaluate('window.opener === null')
        assert await tab.evaluate('document.documentElement.scrollWidth <= innerWidth')
        return tab

    # The HTML stays open as the authoritative state changes between taps.
    opened = await activate(0)
    assert await opened.text_content('body') == 'Intercepted'
    await opened.close()
    outcome = '503'
    retry = await activate(1)
    assert await retry.locator('.retry').is_visible()
    assert await retry.locator('a[href^="https:"]').count() == 0
    assert targets == [RA]
    outcome = '302'
    async with retry.expect_navigation():
        await retry.locator('.retry').press('Enter')
    assert await retry.text_content('body') == 'Intercepted'
    await retry.close()
    outcome = '404'
    for index in [2, 3]:
        stopped = await activate(index)
        assert await stopped.text_content('h1') == 'Listing unavailable'
        assert await stopped.locator('a').count() == 1
        assert await stopped.get_attribute('a', 'href') == '/'
        await stopped.close()
    assert reads == ['302', '503', '302', '404', '404']
    assert targets == [RA, RA]
    assert not directions
    if mode != 'online':
        link = page.locator('#check-directions')
        assert await link.is_visible()
        assert await page.locator('#venue [data-venue-url][href]').count() == 0
        outcome = '503'
        async with page.expect_navigation():
            await link.press('Enter')
        assert await page.locator('a[href^="https:"]').count() == 0
        outcome = '200'
        async with page.expect_navigation():
            await page.locator('a[href="/directions"]').press('Enter')
        assert await page.text_content('h1') == EVENT['venue']
        assert EVENT['address'] in await page.text_content('body')
        assert await page.locator('nav a[href^="https:"]').count() == 4
        assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        outcome = '404'
        await page.reload()
        assert await page.text_content('h1') == 'Listing unavailable'
        assert await page.locator('a').count() == 1
        assert directions == ['503', '200', '404']
        async with page.expect_navigation():
            await page.locator('a[href="/"]').press('Enter')
    assert not errors and page.url == HOME, errors
    assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    await ctx.close()
    print(width, mode, 'ticket and venue controls, retry, stale page and withdrawal passed')


async def main():
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        if COMPILED:
            for width, mode in [(320, 'disabled'), (390, 'blocked'), (768, 'outage'), (1440, 'online')]:
                await asyncio.wait_for(ticket_handoff(browser, width, mode), 25)
            for width in (390, 1440):
                await asyncio.wait_for(poster_recovery(browser, width), 30)
        for width in (320, 390, 768, 1440):
            await corrections(browser, width)
            await exercise(browser, width)
        await retries(browser)
        await browser.close()


asyncio.run(main())

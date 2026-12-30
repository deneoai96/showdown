"""Run against a local built homepage. All requests intercepted, no calendar app."""
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path('dist').resolve()
EVENT = json.loads((ROOT / 'event.json').read_text(encoding='utf-8'))
POSTER = json.loads(Path('data/melbourne-2027.json').read_text(encoding='utf-8'))
HOME = 'https://showdown.test/'
CHANGED = dict(EVENT, venue='Fixture Hall', address='Fixture A, B; C\\D',
               starts_at='2027-01-23T07:00:00Z', ends_at='2027-01-23T16:30:00Z')
WITHDRAWN = dict(slug=EVENT['slug'], published=False)


def exercise(browser, width, zone):
    context = browser.new_context(viewport={'width': width, 'height': 820}, timezone_id=zone,
                                  is_mobile=width < 500, has_touch=width < 500,
                                  reduced_motion='reduce', service_workers='block')
    page = context.new_page()
    page.set_default_timeout(4000)
    page.clock.set_fixed_time('2027-01-23T06:10:00Z')
    errors, downloads, reads, held = [], [], [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('download', downloads.append)
    event = EVENT
    poster = POSTER
    integrated = not (ROOT / 'lineup.json').exists()

    def intercept(route):
        url = urlsplit(route.request.url)
        if url.hostname != 'showdown.test' or route.request.method != 'GET':
            errors.append(url.path)
            return route.abort()
        if url.path == '/event.json':
            reads.append(route.request)
            if event == 'hold':
                held.append(route)
                return
            if event == 'offline':
                return route.abort()
            if event == 'html':
                return route.fulfill(content_type='text/html', body='<title>Fallback</title>')
            return route.fulfill(json=event)
        if url.path == '/lineup.json':
            if poster == 'withdrawn':
                return route.fulfill(headers={'x-showdown-event-withdrawn': 'true'},
                                     json=dict(POSTER, revision=9, published=False, artists=[]))
            if poster == 'html':
                return route.fulfill(content_type='text/html', body='<title>Unavailable</title>')
            return route.fulfill(json=poster)
        if url.path == '/showdown.ics':
            errors.append('Unexpected unverified file request')
            return route.fulfill(content_type='text/html', body='<title>Fallback</title>')
        path = (ROOT / (url.path.lstrip('/') or 'index.html')).resolve()
        assert path.is_relative_to(ROOT)
        return route.fulfill(path=path)

    context.route('**/*', intercept)
    page.goto(HOME)
    link = page.locator('.calendar')
    expect(page.locator('.dj').first).to_be_attached()

    def save():
        with page.expect_download() as saved:
            link.focus()
            link.press('Enter')
        file = saved.value
        assert file.suggested_filename == 'SHOWDOWN-Melbourne.ics'
        content = file.path().read_bytes().decode('utf8')
        assert content.endswith('END:VCALENDAR\r\n')
        assert content.count('BEGIN:VEVENT') == 1
        assert 'UID:melbourne-2027@showdownaus.com\r\n' in content
        assert 'URL:https://ra.co/events/2581346\r\n' in content
        return content

    # Unchanged build with a broken .ics route still exports the verified event.
    assert link.get_attribute('href') == 'showdown.ics'
    assert 'DTSTART:20270123T060000Z' in save()
    downloads.clear()
    event = CHANGED
    page.evaluate("dispatchEvent(new Event('online'))")
    expect(page.locator('#venue-address')).to_have_text(CHANGED['address'])
    assert link.get_attribute('href').startswith('data:text/calendar')
    data = save()
    assert 'DTSTART:20270123T070000Z\r\nDTEND:20270123T163000Z' in data, data
    assert r'LOCATION:Fixture Hall\, Fixture A\, B\; C\\D' in data

    assert len(reads) >= 2
    status = page.locator('#calendar-status')
    assert not status.text_content()
    for invalid in ['html', 'offline', dict(EVENT, slug='unrelated', published=False),
                    dict(EVENT, venue='Invalid\nATTENDEE:fixture'), dict(EVENT, ticket_url=EVENT['ticket_url'] + '?extra')]:
        event = invalid
        with page.expect_request(HOME + 'event.json'):
            link.click()
        expect(status).to_contain_text('Could not confirm')
        assert len(downloads) == 1
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        expect(page.locator('#venue-address')).to_have_text(CHANGED['address'])

    # A correction landing during the save must be reviewed first.
    event = EVENT
    link.click()
    expect(status).to_contain_text('Details changed')
    expect(page.locator('#venue-address')).to_have_text(EVENT['address'])
    assert len(downloads) == 1
    data = save()
    assert 'DTSTART:20270123T060000Z\r\nDTEND:20270123T150000Z' in data
    assert 'LOCATION:QQQ ST. Park' in data

    def start():
        nonlocal event
        event = 'hold'
        with page.expect_request(HOME + 'event.json'):
            link.click()
        expect(link).to_have_attribute('aria-busy', 'true')
        expect(status).to_contain_text('Checking')
        assert len(held) == 1

    for cancel in ['Escape', 'Tab', 'pagehide', 'offline']:
        start()
        if cancel in ('pagehide', 'offline'):
            page.evaluate('type => dispatchEvent(new Event(type))', cancel)
        else:
            page.keyboard.press(cancel)
        if cancel == 'offline':
            expect(status).to_contain_text('offline')
        else:
            expect(status).to_be_empty()
        with page.expect_response(HOME + 'event.json'):
            held.pop().fulfill(json=EVENT)
        assert len(downloads) == 2

    start()
    count = len(reads)
    link.click()
    assert len(reads) == count
    with page.expect_download():
        held.pop().fulfill(json=EVENT)
    assert len(downloads) == 3
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')

    if integrated:
        event = EVENT
        poster = 'html'
        link.click()
        expect(status).to_contain_text('Could not confirm')
        assert len(downloads) == 3
        poster = dict(POSTER, revision=8, published=False, artists=[])
        assert 'DTSTART:20270123T060000Z' in save()
        expect(page.locator('.dj')).to_have_count(0)
        downloads.clear()

    # A second check queued while saving takes priority over a late success.
    if integrated and width in (390, 1440):
        # A published event.json alone cannot override whole-event withdrawal.
        poster = 'withdrawn'
        link.click()
    else:
        start()
        page.evaluate("dispatchEvent(new Event('online'))")
        event = WITHDRAWN
        held.pop().fulfill(json=EVENT)
    expect(page.locator('#listing-notice')).to_be_visible()
    expect(page.locator('.calendar[href]')).to_have_count(0)
    expect(page.locator('#interest-form')).to_be_visible()
    assert not errors, errors
    assert len(downloads) == (0 if integrated else 3)
    context.close()
    print(width, zone, 'calendar corrections, retry, cancellation and withdrawal passed')


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    for width, zone in [(320, 'Australia/Melbourne'), (390, 'Australia/Brisbane'),
                        (768, 'America/Los_Angeles'), (1440, 'UTC')]:
        exercise(browser, width, zone)
    browser.close()

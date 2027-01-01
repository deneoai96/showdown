"""Run after a rehearsal build. The schedule exists only in this intercepted browser."""
from datetime import timedelta
from urllib.parse import urlsplit
import os

from playwright.sync_api import expect, sync_playwright

from schedule_fixture import ROOT, HOME, EVENT, CROSSING, schedule


def exercise(browser, width, zone):
    ctx = browser.new_context(viewport={'width': width, 'height': 840}, timezone_id=zone,
                              reduced_motion='reduce', accept_downloads=True, service_workers='block')
    page = ctx.new_page()
    page.set_default_timeout(4500)
    errors, downloads, reads = [], [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('download', downloads.append)
    feed = schedule(4)

    def intercept(route):
        url = urlsplit(route.request.url)
        if url.hostname != 'showdown.test' or route.request.method != 'GET':
            errors.append(url.path)
            return route.abort()
        if url.path == '/api/lineup':
            reads.append(url.path)
            if feed is None:
                return route.fulfill(status=503, json={})
            return route.fulfill(json=feed)
        if url.path == '/event.json':
            reads.append(url.path)
            return route.fulfill(json=EVENT)
        path = (ROOT / url.path.lstrip('/')).resolve()
        if path.is_dir():
            path = path / 'index.html'
        assert path.is_relative_to(ROOT)
        return route.fulfill(path=path)

    # Delay the first feed requests on the saved-view navigation. Browser
    # load completion does not imply the asynchronous feed read is complete.
    page.add_init_script("""(() => {
      if(location.search!=='?view=saved')return;
      const fetch=window.fetch,seen=new Set();
      window.fetch=async (...args)=>{
        if(['/api/lineup','/event.json'].includes(args[0])&&!seen.has(args[0])){
          seen.add(args[0]);
          await new Promise(resolve=>setTimeout(resolve,300));
        }
        return fetch(...args);
      };
    })()""")
    ctx.route('**/*', intercept)
    page.clock.set_fixed_time(CROSSING - timedelta(minutes=20))
    page.goto(HOME + '?artist=fixture-21')
    single = page.locator('.profileSet button')
    batch = page.locator('#export')
    expect(single).to_be_visible()
    expect(page.locator('.profileSet .when')).to_contain_text('Sun 24 Jan')

    def export(control):
        expect(control).to_be_visible()
        expect(page.locator('#refresh')).to_be_enabled()
        before = len(reads)
        with page.expect_download() as event:
            control.click()
        raw = event.value.path().read_bytes()
        assert raw.endswith(b'END:VCALENDAR\r\n') and b'\r\n' in raw
        assert sorted(reads[before:]) == ['/api/lineup', '/event.json'], f'stale export without both reads: {reads[before:]} (before={before})'
        return raw.decode('utf-8').replace('\r\n ', '')

    # Hold a genuine intercepted response while the user changes context.
    def hold(control):
        page.evaluate("""() => {
            const fetch = window.fetch;
            window.resumeRead = null;
            window.fetch = async (...args) => {
                const response = await fetch(...args);
                if (args[0] === '/api/lineup') {
                    window.fetch = fetch;
                    await new Promise(resolve => window.resumeRead = resolve);
                }
                return response;
            };
        }""")
        control.click()
        page.wait_for_function('!!window.resumeRead')
        expect(control).to_have_attribute('aria-busy', 'true')

    def resume():
        page.evaluate('resumeRead()')
        expect(page.locator('#refresh')).to_be_enabled()
        expect(page.locator('[aria-busy=true]')).to_have_count(0)

    hold(single)
    page.keyboard.press('Escape')
    expect(page.locator('#profile')).not_to_be_visible()
    resume()
    page.goto(HOME + '?artist=fixture-21')
    expect(single).to_be_visible()
    assert not downloads

    original = export(single)
    assert 'DTSTART:20270123T125500Z\r\nDTEND:20270123T131000Z' in original
    assert 'TRIGGER:-PT10M' in original and 'SEQUENCE:4' in original
    uid = 'UID:melbourne-2027-fixture-21@showdownaus.com'
    assert uid in original
    feed = schedule(5, 2)
    single.click()
    expect(page.locator('#feedback')).to_contain_text('updated')
    assert len(downloads) == 1
    corrected = export(single)
    assert uid in corrected and 'SEQUENCE:5' in corrected and 'DTSTART:20270123T125700Z' in corrected
    page.clock.set_fixed_time(CROSSING - timedelta(minutes=8))
    page.evaluate("dispatchEvent(new Event('online'))")
    expect(single).to_have_text('Add set to calendar')
    late = export(single)
    assert uid in late and 'VALARM' not in late
    # A set can start while the export check is still in flight.
    hold(single)
    page.clock.set_fixed_time(CROSSING + timedelta(minutes=2))
    resume()
    expect(single).to_be_hidden()
    expect(page.locator('#close')).to_be_focused()
    assert len(downloads) == 3
    page.evaluate("""localStorage.setItem('showdown.saved.melbourne-2027',
        JSON.stringify(['dj-fixture-21','dj-fixture-22','dj-fixture-23']))""")
    page.clock.set_fixed_time(CROSSING + timedelta(minutes=16))
    page.goto(HOME + '?view=saved')
    mixed = export(batch)
    assert 'fixture-21' not in mixed and 'fixture-22' in mixed and 'fixture-23' in mixed
    assert mixed.count('BEGIN:VEVENT') == 2 and mixed.count('BEGIN:VALARM') == 1
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    hold(batch)
    page.click('[data-view=artists]')
    page.click('[data-view=saved]')
    resume()
    hold(batch)
    page.click('[data-save="fixture-22"]')
    expect(page.locator('#total')).to_have_text('2')
    resume()
    expect(page.locator('#status')).to_contain_text('upcoming sets changed')
    assert len(downloads) == 4
    # A new time under the same revision must not silently replace the old one.
    feed = schedule(5, 1)
    batch.click()
    expect(page.locator('#emptyTitle')).to_have_text('Lineup unavailable')
    feed = schedule(6)
    page.click('#retry')
    expect(batch).to_be_visible()
    feed = None
    batch.click()
    expect(page.locator('#emptyTitle')).to_have_text('Lineup unavailable')
    expect(page.locator('#tickets')).to_be_visible()
    feed = schedule(6)
    page.click('#retry')
    expect(batch).to_be_visible()
    feed = dict(feed, stage='hidden', artists=[], revision=7)
    batch.click()
    expect(page.locator('#emptyTitle')).to_have_text('Stay tuned')
    assert len(downloads) == 4 and not errors, (downloads, errors)
    if width == 390:
        # Check the local ten-minute boundary without an intervening network poll.
        feed = schedule(8)
        timer = ctx.new_page()
        timer.clock.install(time=CROSSING - timedelta(minutes=11))
        timer.clock.pause_at(CROSSING - timedelta(minutes=10, seconds=1))
        timer.goto(HOME + '?artist=fixture-21')
        expect(timer.locator('#setCalendar')).to_have_text('Get set reminder')
        before = len(reads)
        timer.clock.fast_forward(1000)
        expect(timer.locator('#setCalendar')).to_have_text('Add set to calendar')
        assert len(reads) == before
    ctx.close()
    print(width, zone, 'passed calendar files, rollover, expiry, correction, outage and withdrawal')


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    try:
        for width, zone in [(320, 'America/Los_Angeles'), (390, 'Australia/Brisbane'),
                            (768, 'UTC'), (1440, 'Australia/Melbourne')]:
            exercise(browser, width, zone)
    finally:
        browser.close()

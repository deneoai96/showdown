"""Run with Playwright and PyMuPDF after the rehearsal build. No real printing."""
import os
import re
from urllib.parse import urlsplit

import pymupdf
from playwright.sync_api import expect, sync_playwright

from schedule_fixture import ROOT, EVENT, HOME, CROSSING, schedule


def exercise(browser, width, zone):
    ctx = browser.new_context(viewport={'width': width, 'height': 840}, timezone_id=zone,
                              reduced_motion='reduce', service_workers='block')
    page = ctx.new_page()
    page.set_default_timeout(4500)
    page.clock.set_fixed_time(CROSSING)
    errors, reads = [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    feed, event = schedule(4), EVENT

    def intercept(route):
        url = urlsplit(route.request.url)
        if url.hostname != 'showdown.test' or route.request.method != 'GET':
            errors.append(url.path)
            return route.abort()
        if url.path in ('/api/lineup', '/event.json'):
            reads.append(url.path)
            data = feed if url.path == '/api/lineup' else event
            if data is None:
                return route.fulfill(status=503, json={})
            return route.fulfill(json=data)
        path = (ROOT / url.path.lstrip('/')).resolve()
        if path.is_dir():
            path = path / 'index.html'
        assert path.is_relative_to(ROOT)
        return route.fulfill(path=path)

    ctx.route('**/*', intercept)
    page.add_init_script("""window.calls = [];
        window.print = () => calls.push([...document.querySelectorAll('#artists [data-artist]')]
          .map(a => a.dataset.artist));""")
    page.goto(HOME + '?view=times')
    control = page.locator('#print')
    expect(control).to_be_visible()
    expect(page.locator('#refresh')).to_be_enabled()

    def settle():
        expect(page.locator('#refresh')).to_be_enabled()
        expect(page.locator('[aria-busy=true]')).to_have_count(0)

    def attempt(expected=None):
        before = len(reads)
        control.click()
        settle()
        calls = page.evaluate('calls.splice(0)')
        assert calls == ([] if expected is None else [[f'fixture-{i}' for i in expected]]), calls
        assert sorted(reads[before:]) == ['/api/lineup', '/event.json']

    def pdf(label, ids):
        page.evaluate('document.fonts.ready.then(() => true)')
        with pymupdf.open(stream=page.pdf(format='A4'), filetype='pdf') as doc:
            text = ' '.join(' '.join(sheet.get_text() for sheet in doc).lower().split())
            assert 'checked sat 23 jan at 11:55 pm' in text and '?' not in text, text
            assert label in text and 'revision 5' in text and 'showdownaus.com/lineup/' in text, text
            assert 'sat 23 jan' in text and 'ends sun 24 jan' in text, text
            assert '11:57 pm' in text and '12:12 am' in text and 'melbourne' in text, text
            assert re.findall(r'fixture (\d+)', text) == list(map(str, ids)), text
            assert 'checking' not in text and 'print schedule' not in text
            for sheet in doc:
                for x0, y0, x1, y1, *_ in sheet.get_text('words'):
                    assert x0 >= 0 and y0 >= 0 and x1 <= sheet.rect.width and y1 <= sheet.rect.height

    # Changed schedules need a second deliberate tap. The first cannot print stale slots.
    feed = schedule(5, 2)
    attempt()
    expect(page.locator('#status')).to_contain_text('updated')
    expect(control).to_be_focused()
    attempt(range(25))
    pdf('full schedule', range(25))
    page.locator('[data-round="5"]').click()
    attempt(range(20, 25))
    pdf('filtered schedule', range(20, 25))
    page.locator('[data-save="fixture-21"]').click()
    expect(page.locator('#total')).to_have_text('1')
    page.locator('[data-view=saved]').click()
    attempt([21])
    pdf('my night', [21])
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')

    def hold(poll=False):
        page.evaluate("""() => {
          const original = window.fetch;
          window.resumeRead = null;
          window.fetch = async (...args) => {
            const response = await original(...args);
            if (args[0] === '/api/lineup') {
              window.fetch = original;
              await new Promise(resolve => window.resumeRead = resolve);
            }
            return response;
          };
        }""")
        if poll:
            page.evaluate("dispatchEvent(new Event('online'))")
        else:
            control.click()
        page.wait_for_function('!!window.resumeRead')

    def resume():
        page.evaluate('resumeRead()')
        settle()
        assert not page.evaluate('calls')

    hold()
    page.keyboard.press('Tab')
    resume()
    hold()
    page.locator('[data-view=times]').click()
    page.locator('[data-view=saved]').click()
    resume()
    hold()
    page.locator('[data-save="fixture-21"]').click()
    expect(control).to_be_hidden()
    resume()
    page.locator('[data-view=times]').click()
    hold()
    page.locator('#search').fill('fixture 21')
    resume()
    hold()
    page.keyboard.press('Escape')
    resume()
    hold()
    expect(control).to_have_attribute('aria-disabled', 'true')
    control.evaluate('button => button.click()')
    page.evaluate('resumeRead()')
    settle()
    assert page.evaluate('calls.splice(0)') == [['fixture-21']]

    hold()
    page.evaluate("dispatchEvent(new Event('offline'))")
    resume()
    expect(page.locator('#emptyTitle')).to_have_text('Lineup unavailable')
    page.evaluate("dispatchEvent(new Event('online'))")
    expect(control).to_be_visible()
    feed = schedule(5, 1)
    attempt()
    expect(page.locator('#emptyTitle')).to_have_text('Lineup unavailable')
    feed = schedule(6)
    page.locator('#retry').click()
    expect(control).to_be_visible()
    feed = None
    attempt()
    expect(page.locator('#emptyTitle')).to_have_text('Lineup unavailable')
    expect(page.locator('#tickets')).to_be_visible()
    feed = schedule(7)
    page.locator('#retry').click()
    expect(control).to_be_visible()
    hold(poll=True)
    feed = dict(feed, revision=8, stage='hidden', artists=[])
    control.click()
    resume()
    expect(page.locator('#emptyTitle')).to_have_text('Stay tuned')
    expect(page.locator('#artists [data-artist]')).to_have_count(0)
    feed = schedule(9)
    page.locator('#refresh').click()
    expect(control).to_be_visible()
    scheduled = feed
    feed = dict(feed, revision=10, stage='lineup',
                artists=[dict(id=a['id'], name=a['name']) for a in scheduled['artists']])
    attempt()
    expect(control).to_be_hidden()
    expect(page.locator('[data-view=artists]')).to_be_focused()
    feed = schedule(11)
    page.locator('#refresh').click()
    page.locator('[data-view=times]').click()
    expect(control).to_be_visible()
    event = dict(slug=EVENT['slug'], published=False)
    attempt()
    expect(page.locator('#emptyTitle')).to_have_text('Event unavailable')
    expect(page.locator('#tickets')).to_be_hidden()
    assert not errors, errors
    ctx.close()
    print(width, zone, 'passed fresh schedule, cancellations, A4, midnight, corrections and withdrawal')


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    try:
        for width, zone in [(320, 'America/Los_Angeles'), (390, 'Australia/Brisbane'),
                            (768, 'UTC'), (1440, 'Australia/Melbourne')]:
            exercise(browser, width, zone)
    finally:
        browser.close()

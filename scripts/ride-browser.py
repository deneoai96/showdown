"""Exercise the built homepage with local fixtures. Never write to a real clipboard or open ride apps."""
import json
import os
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path('dist').resolve()
EVENT = json.loads((ROOT / 'event.json').read_text(encoding='utf-8'))
POSTER = json.loads(Path('data/melbourne-2027.json').read_text(encoding='utf-8'))
HOME = 'https://showdown.test/'
MOBILE = 'https://global-rides-passenger.onelink.me/xNlo/globalhomepage'
DESKTOP = 'https://web.didiglobal.com/au/rider/'


def exercise(browser, width, device):
    mobile = device in ('Android', 'iPhone')
    context = browser.new_context(is_mobile=mobile, has_touch=mobile, viewport={'width': width, 'height': 820},
                                  user_agent=device, reduced_motion='reduce', service_workers='block')
    page = context.new_page()
    page.set_default_timeout(4500)
    page.clock.install(time='2027-01-23T05:59:00Z')
    page.clock.pause_at('2027-01-23T06:00:00Z')
    event = EVENT
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))

    def intercept(route):
        url = urlsplit(route.request.url)
        if url.hostname != 'showdown.test' or route.request.method != 'GET':
            errors.append('Unexpected outbound request ' + url.hostname)
            return route.abort()
        if url.path == '/event.json':
            return route.fulfill(json=event)
        if url.path == '/lineup.json':
            return route.fulfill(json=POSTER)
        path = (ROOT / (url.path.lstrip('/') or 'index.html')).resolve()
        assert path.is_relative_to(ROOT)
        return route.fulfill(path=path)

    context.route('**/*', intercept)
    page.add_init_script("""{
      window.writes = [];
      window.rides = [];
      Object.defineProperty(navigator, 'clipboard', {value: {
        writeText: text => new Promise((resolve, reject) => writes.push({text, resolve, reject}))
      }});
      // Capture navigation synchronously, before any external request.
      navigation.addEventListener('navigate', e => {
        if (new URL(e.destination.url).origin !== location.origin) {
          e.preventDefault();
          rides.push(e.destination.url);
        }
      });
    }""")
    page.goto(HOME)
    didi = page.locator('#venue-didi')
    uber = page.locator('#venue-uber')
    copy = page.locator('#copy-address')
    address = page.locator('#address-value')
    manual = page.locator('#manual-address')
    onward = page.locator('#continue-ride')
    status = page.locator('#address-status')
    cancel = page.locator('#cancel-ride')
    maps = page.locator('#google-maps')
    destination = MOBILE if mobile else DESKTOP
    expect(didi).to_have_attribute('href', destination)
    pinned = uber.get_attribute('href')
    assert 'drop[0]' in parse_qs(urlsplit(pinned).query)
    expect(page.locator('.dj')).to_have_count(25)

    def start(control=didi):
        index = page.evaluate('writes.length')
        control.click()
        assert page.evaluate('writes.length') == index + 1
        assert page.evaluate('i => writes[i].text', index) == event['address']
        return index

    def finish(index, success=True, ride=None):
        page.evaluate('([i, ok]) => writes[i][ok ? "resolve" : "reject"]()', [index, success])
        actual = page.evaluate('rides.splice(0)')
        assert actual == ([ride] if ride else []), (width, index, actual)

    def quiet():
        expect(manual).to_be_hidden()
        expect(cancel).to_be_hidden()
        expect(status).to_be_empty()
        expect(page.locator('#venue [aria-busy=true]')).to_have_count(0)

    def native(link, options):
        # Let the page handle a click, then stop the browser's default action.
        return link.evaluate("""(el, options) => {
          let intercepted;
          window.addEventListener('click', event => {
            intercepted = event.defaultPrevented;
            event.preventDefault();
          }, {once:true});
          el.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true, ...options}));
          return !intercepted;
        }""", options)

    first = start()
    page.keyboard.press('Escape')
    finish(first)
    quiet()
    original_hint = page.locator('#ride-hint').text_content()
    # A visible cancel action for a stalled handoff, including keyboard activation.
    for method in ('click', 'keyboard'):
        pending = start()
        expect(cancel).to_be_hidden()
        page.clock.fast_forward(500)
        expect(cancel).to_be_visible()
        expect(cancel).to_have_text('Cancel opening DiDi')
        expect(page.locator('#ride-hint')).to_contain_text('Copying')
        assert cancel.bounding_box()['height'] >= 44
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        if method == 'click':
            if mobile:
                cancel.tap()
            else:
                cancel.click()
        else:
            cancel.press('Enter')
        expect(didi).to_be_focused()
        expect(page.locator('#ride-hint')).to_have_text(original_hint)
        finish(pending)
        quiet()

    for reason in ('tab', 'focus', 'pointer', 'maps', 'mode', 'history', 'hidden', 'pagehide', 'offline'):
        for success in (True, False):
            pending = start()
            if reason == 'tab':
                page.keyboard.press('Tab')
            elif reason == 'focus':
                maps.focus()
            elif reason == 'pointer':
                page.locator('#ride-hint').dispatch_event('pointerdown')
            elif reason == 'maps':
                assert native(maps, {})
            elif reason == 'mode':
                page.locator('input[value=walking]').dispatch_event('change')
            elif reason == 'offline':
                page.evaluate("dispatchEvent(new Event('offline'))")
            elif reason == 'history':
                page.evaluate("dispatchEvent(new PopStateEvent('popstate'))")
            elif reason == 'hidden':
                page.evaluate("""() => {
                  Object.defineProperty(document, 'hidden', {configurable:true, value:true});
                  document.dispatchEvent(new Event('visibilitychange'));
                  delete document.hidden;
                  document.dispatchEvent(new Event('visibilitychange'));
                }""")
            elif reason == 'pagehide':
                page.evaluate("""() => {
                  dispatchEvent(new PageTransitionEvent('pagehide', {persisted:true}));
                  dispatchEvent(new PageTransitionEvent('pageshow', {persisted:true}));
                }""")
            active = page.evaluate('document.activeElement.id')
            finish(pending, success)
            quiet()
            assert page.evaluate('document.activeElement.id') == active, reason
            if reason == 'offline':
                expect(page.locator('#venue [data-venue-url][href],#continue-ride[href]')).to_have_count(0)
                expect(page.locator('#venue-status')).to_contain_text('Saved address')
                finish(start(copy))
                expect(status).to_have_text('Address copied')
                page.evaluate("dispatchEvent(new Event('online'))")
            expect(didi).to_have_attribute('href', destination)

    # A direct link or modified click stays native and cancels an older handoff.
    for link, options in [(uber, {}), (didi, {'ctrlKey': True}), (didi, {'metaKey': True}),
                          (didi, {'altKey': True}), (didi, {'shiftKey': True}), (didi, {'button': 1})]:
        older = start()
        assert native(link, options)
        assert page.evaluate('writes.length') == older + 1
        finish(older)
        quiet()

    older = start()
    latest = start(copy)
    finish(latest)
    finish(older, False)
    expect(status).to_have_text('Address copied')
    expect(manual).to_be_hidden()
    page.clock.fast_forward(2500)
    quiet()

    # A clipboard permission prompt can blur the window without abandoning the ride.
    duplicated = start()
    page.evaluate("dispatchEvent(new Event('blur'))")
    didi.evaluate('a => a.click()')
    assert page.evaluate('writes.length') == duplicated + 1
    finish(duplicated, ride=destination)
    expect(status).to_have_text('Address copied')

    def fallback(href):
        expect(address).to_be_focused()
        assert address.evaluate('el => el.value.slice(el.selectionStart,el.selectionEnd)') == event['address']
        if href:
            expect(onward).to_be_visible()
            expect(onward).to_have_attribute('href', href)
            assert onward.bounding_box()['height'] >= 44
        else:
            expect(onward).to_be_hidden()
            assert not onward.get_attribute('href')
        expect(page.locator('#venue [aria-busy=true]')).to_have_count(0)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')

    finish(start(), False)
    fallback(destination)
    onward.click()
    assert page.evaluate('rides.splice(0)') == [destination]
    finish(start(copy), False)
    fallback(None)
    stalled = start()
    expect(didi).to_have_attribute('aria-busy', 'true')
    page.clock.fast_forward(8000)
    fallback(destination)
    finish(stalled)
    fallback(destination)

    count = page.evaluate('writes.length')
    didi.focus()
    page.keyboard.press('Enter')
    assert page.evaluate('writes.length') == count + 1
    finish(page.evaluate('writes.length - 1'), ride=destination)
    expect(manual).to_be_hidden()
    if page.locator('#event-update').count():
        # The correction-capable guest branch also copies for unpinned Uber.
        old = start()
        event = dict(EVENT, venue='Fixture venue', address='Fixture address')
        page.evaluate("dispatchEvent(new Event('online'))")
        expect(page.locator('#venue-address')).to_have_text(event['address'])
        finish(old)
        quiet()
        unpinned = uber.get_attribute('href')
        assert 'drop[0]' not in parse_qs(urlsplit(unpinned).query)
        first = start()
        second = start(uber)
        page.clock.fast_forward(500)
        expect(cancel).to_have_text('Cancel opening Uber')
        finish(first)
        finish(second, False)
        fallback(unpinned)
        finish(start(uber), ride=unpinned)
        old = start(uber)
        event = EVENT
        page.evaluate("dispatchEvent(new Event('online'))")
        expect(uber).to_have_attribute('href', pinned)
        finish(old, False)
        quiet()

    # Some browsers expose no clipboard API. The link must still be usable.
    page.evaluate("() => { navigator.clipboard.writeText = undefined; }")
    didi.click()
    fallback(destination)
    page.evaluate("""() => {
      navigator.clipboard.writeText = text => new Promise((resolve, reject) =>
        writes.push({text,resolve,reject}));
    }""")
    old = start()
    event = dict(slug=EVENT['slug'], published=False)
    page.evaluate("dispatchEvent(new Event('online'))")
    expect(page.locator('#listing-notice')).to_be_visible()
    finish(old)
    expect(page.locator('#listing-notice')).to_be_focused()
    quiet()
    assert not errors, errors
    context.close()
    print(width, device, 'passed abandoned rides, direct links, ordering, manual recovery and withdrawal')


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    try:
        for width, device in ((320, 'Android'), (390, 'iPhone'), (768, 'Tablet'), (1440, 'Desktop')):
            exercise(browser, width, device)
    finally:
        browser.close()

"""Run after the guest build. Intercept every request, including both public feeds."""
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

root = Path('dist').resolve()
home = 'https://showdown.test/'
poster = json.loads(Path('data/melbourne-2027.json').read_text(encoding='utf-8'))
key = 'showdown.saved.' + poster['slug']
ids = ['dj-' + a['id'] for a in poster['artists']]
guide = (root / 'lineup/index.html').is_file()
release = dict(schema=1, event=poster['slug'], stage='lineup', notice='',
               revision=poster['revision'], publishedAt='2026-12-01T00:00:00.000Z',
               artists=[dict(id=a['id'], name=a['display_name']) for a in poster['artists']])


def exercise(browser, width):
    context = browser.new_context(viewport={'width': width, 'height': 840},
                                  reduced_motion='reduce', service_workers='block')
    context.set_default_timeout(4500)
    errors = []

    def serve(route):
        url = urlsplit(route.request.url)
        if url.hostname != 'showdown.test' or route.request.method != 'GET':
            errors.append(url.path)
            return route.abort()
        if url.path == '/lineup.json':
            return route.fulfill(json=poster)
        if url.path == '/api/lineup':
            return route.fulfill(json=release)
        path = (root / url.path.lstrip('/')).resolve()
        if path.is_dir():
            path = path / 'index.html'
        assert path.is_relative_to(root)
        return route.fulfill(path=path)

    context.route('**/*', serve)
    context.on('weberror', lambda error: errors.append(str(error.error)))
    context.add_init_script("""{
      const get = Storage.prototype.getItem, set = Storage.prototype.setItem;
      Storage.prototype.getItem = function(k) {
        if (window.failRead) throw new Error('read blocked');
        return get.call(this,k);
      };
      Storage.prototype.setItem = function(k,v) {
        if (window.failWrite) throw new Error('quota');
        return set.call(this,k,v);
      };
      window.addEventListener('storage', e => {
        if (window.missSync) e.stopImmediatePropagation();
      }, true);
    }""")
    a, b = context.new_page(), context.new_page()
    a.goto(home)
    b.goto(home + ('lineup/' if guide else ''))
    def button(page, i):
        if guide and page == b:
            return page.locator('#artists [data-save="' + ids[i][3:] + '"]')
        return page.locator('#' + ids[i] + ' .save-dj')

    def press(page, i, active=True):
        item = button(page, i)
        item.click()
        expect(item).to_have_attribute('aria-pressed', str(active).lower())

    def stored(*indices):
        a.wait_for_function("""([key, ids]) =>
            JSON.stringify(JSON.parse(localStorage.getItem(key) || '[]').sort()) === JSON.stringify(ids.sort())""",
            arg=[key, [ids[i] for i in indices]])

    button(b, 0).wait_for()
    b.evaluate('window.missSync=true')
    press(a, 0)
    stored(0)
    press(b, 1)
    stored(0, 1)
    b.evaluate('window.missSync=false')
    b.evaluate('window.failRead=true')
    press(b, 2)
    stored(0, 1)
    if guide:
        expect(b.locator('#status')).to_contain_text('only applies')
    else:
        expect(b.locator('#save-note')).to_contain_text('temporary')
    b.evaluate('window.failRead=false; window.failWrite=true')
    press(b, 1, False)
    press(a, 3)
    stored(0, 1, 3)
    b.wait_for_function("() => document.querySelectorAll('[aria-pressed=true][data-save], .save-dj[aria-pressed=true]').length === 3")
    assert button(b, 2).get_attribute('aria-pressed') == 'true'
    assert button(b, 1).get_attribute('aria-pressed') == 'false'
    b.evaluate('window.failWrite=false')
    press(b, 4)
    stored(0, 2, 3, 4)
    if guide:
        expect(b.locator('#status')).to_have_text('Saved to My night.')
    else:
        expect(b.locator('#save-note')).not_to_contain_text('temporary')
    a.reload()
    a.wait_for_function("document.querySelector('#saved-only span').textContent === '4'")
    a.click('#saved-only')
    assert a.locator('.dj:visible').count() == 4
    if guide:
        b.click('[data-view=saved]')
        assert b.locator('#artists [data-save]').count() == 4
    for page in (a, b):
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    a.evaluate('localStorage.clear()')
    b.wait_for_function("!document.querySelector('[aria-pressed=true][data-save], .save-dj[aria-pressed=true]')")
    assert not errors, errors
    context.close()
    print(width, 'passed stale tab, blocked reads, quota, recovery, reload and explicit clear')


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    try:
        for width in [320, 390, 768, 1440]:
            exercise(browser, width)
    finally:
        browser.close()

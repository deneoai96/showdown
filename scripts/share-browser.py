"""Run after the static or rehearsal build. No external shares or clipboard access."""
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

root = Path('dist').resolve()
home = 'https://showdown.test/'
guide = (root / 'lineup/index.html').is_file()
poster = json.loads(Path('data/melbourne-2027.json').read_text(encoding='utf-8'))
ids = [a['id'] for a in poster['artists']]
release = dict(schema=1, event=poster['slug'], stage='lineup', notice='',
               revision=poster['revision'], publishedAt='2026-12-01T00:00:00.000Z',
               artists=[dict(id=a['id'], name=a['display_name']) for a in poster['artists']])


def link(index):
    return 'https://showdownaus.com/' + ('lineup/?artist=' if guide else '#dj-') + ids[index]


def exercise(browser, width):
    context = browser.new_context(viewport={'width': width, 'height': 820},
                                  reduced_motion='reduce', service_workers='block')
    context.set_default_timeout(4000)
    errors = []
    state = dict(poster=poster, release=release)

    def serve(route):
        url = urlsplit(route.request.url)
        if url.hostname != 'showdown.test' or route.request.method != 'GET':
            errors.append(url.path)
            return route.abort()
        if url.path == '/lineup.json':
            return route.fulfill(json=state['poster'])
        if url.path == '/api/lineup':
            return route.fulfill(json=state['release'])
        if url.path == '/event.json' and state.get('withdrawn'):
            return route.fulfill(json=dict(slug=poster['slug'], published=False))
        path = (root / url.path.lstrip('/')).resolve()
        if path.is_dir():
            path = path / 'index.html'
        assert path.is_relative_to(root)
        return route.fulfill(path=path)

    context.route('**/*', serve)
    context.on('weberror', lambda error: errors.append(str(error.error)))
    context.add_init_script("""{
      window.shared=[]; window.copied=[]; window.attempts=[];
      Object.defineProperty(navigator,'share',{value: data => {
        shared.push(data.url);
        return new Promise((ok,fail)=>attempts.push({ok,fail}));
      }});
      Object.defineProperty(navigator,'clipboard',{value:{writeText: url => {
        copied.push(url);
        return new Promise((ok,fail)=>attempts.push({ok,fail}));
      }}});
    }""")
    page = context.new_page()

    def reject(index, name='NotAllowedError'):
        page.wait_for_function('n=>attempts.length>n', arg=index)
        page.evaluate("([i,name])=>attempts[i].fail(new DOMException('mock',name))", [index, name])

    def refresh():
        page.evaluate("dispatchEvent(new Event('online'))")

    if guide:
        page.goto(home + 'lineup/')
        first = page.locator('[data-artist="' + ids[0] + '"]')
        second = page.locator('[data-artist="' + ids[1] + '"]')
        share = page.get_by_role('button', name='Share', exact=True)
        first.click()
        share.click()
        page.keyboard.press('Escape')
        expect(first).to_be_focused()
        second.click()
        reject(0)
        assert page.evaluate('copied') == [], 'closed profile attempted to copy'
        share.click()
        reject(1)
        page.wait_for_function('attempts.length === 3')
        page.keyboard.press('Escape')
        expect(second).to_be_focused()
        second.click()
        reject(2)
        expect(page.locator('#feedback input')).to_have_count(0)
        share.click()
        reject(3)
        reject(4)
        field = page.locator('#feedback input')
        expect(field).to_have_value(link(1))
        expect(field).to_be_focused()
        page.keyboard.press('Escape')
        expect(second).to_be_focused()
        page.goto(home + 'lineup/?artist=' + ids[-1])
        expect(share).to_be_visible()
        page.keyboard.press('Escape')
        last = page.locator('[data-artist="' + ids[-1] + '"]')
        expect(last).to_be_focused()
        expect(last).to_be_in_viewport()
        page.goto(home + 'lineup/?artist=' + ids[0])
        share.click()
        state['release'] = dict(release, revision=release['revision'] + 1)
        refresh()
        expect(page.locator('#feedback')).to_contain_text('updated')
        expect(page.locator('#close')).to_be_focused()
        reject(0)
        assert page.evaluate('copied') == []
        share.click()
        state['release'] = dict(release, revision=release['revision'] + 2, stage='hidden', artists=[])
        refresh()
        expect(page.locator('#emptyTitle')).to_have_text('Stay tuned')
        expect(page.locator('#emptyTitle')).to_be_focused()
        reject(1)
        assert page.evaluate('copied') == []
        expect(page.locator('#details')).to_be_empty()

    page.goto(home)
    buttons = page.locator('.share-dj')
    search = page.locator('#dj-search')
    field = page.locator('#dj-url')
    buttons.first.click()
    search.fill('xxxx-no-match')
    reject(0)
    assert page.evaluate('copied') == [], 'filtered artist attempted to copy'
    expect(search).to_be_focused()
    search.fill('')
    buttons.first.click()
    reject(1)
    page.wait_for_function('attempts.length === 3')
    buttons.nth(1).click()
    reject(3)
    reject(4)
    expect(field).to_have_value(link(1))
    expect(field).to_be_focused()
    reject(2)
    expect(field).to_have_value(link(1))
    assert page.evaluate('shared') == [link(0), link(0), link(1)]
    assert page.evaluate('copied') == [link(0), link(1)]
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.keyboard.press('Escape')
    expect(buttons.nth(1)).to_be_focused()
    expect(field).to_have_value('')
    buttons.first.click()
    reject(5, 'AbortError')
    expect(field).to_be_hidden()
    buttons.first.click()
    reject(6)
    page.wait_for_function('attempts.length === 8')
    search.fill('xxxx-no-match')
    reject(7)
    expect(search).to_be_focused()
    expect(field).to_be_hidden()
    search.fill('')
    buttons.first.click()
    page.keyboard.press('Escape')
    reject(8)
    assert page.evaluate('copied.length') == 3
    buttons.first.click()
    page.evaluate('attempts[9].ok()')
    assert page.evaluate('copied.length') == 3
    buttons.first.click()
    reject(10)
    page.wait_for_function('attempts.length === 12')
    page.evaluate('attempts[11].ok()')
    expect(page.locator('#dj-message')).to_contain_text('Link copied')
    if guide:
        buttons.nth(1).click()
        reject(12)
        reject(13)
        expect(field).to_be_focused()
        state['poster'] = dict(poster, revision=poster['revision'] + 1)
        refresh()
        expect(field).to_be_hidden()
        expect(buttons.nth(1)).to_be_focused()
        state['poster'] = dict(poster, revision=poster['revision'] + 2, published=False, artists=[])
        refresh()
        expect(page.locator('#lineup-status')).to_be_focused()
        state['poster'] = dict(poster, revision=poster['revision'] + 3)
        refresh()
        expect(search).to_be_focused()
    buttons.first.click()
    count = page.evaluate('copied.length')
    state['withdrawn'] = True
    refresh()
    expect(page.locator('#listing-notice')).to_be_focused()
    reject(14 if guide else 12)
    assert page.evaluate('copied.length') == count
    expect(field).to_have_value('')
    assert not errors, errors
    context.close()
    print(width, 'passed delayed shares, focus, cancellation, recovery and withdrawal')


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    try:
        for width in [320, 390, 768, 1440]:
            exercise(browser, width)
    finally:
        browser.close()

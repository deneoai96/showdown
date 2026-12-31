"""Keyboard and touch regression for long Backstage reviews (offline only)."""
import copy
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path('dist').resolve()
BASE = 'https://showdown.test/admin/'


def exercise(browser, width, height, actor, touch):
    artists = [dict(id=f'fixture-{i}', name=f'Synthetic {i:02}', city='Fixture city',
                    genres='Fixture genre', owner=actor, nameOK=True, profileOK=True,
                    photoOK=False, photo='', instagram=f'https://www.instagram.com/fixture_{i}/')
               for i in range(25)]
    saved = dict(actor=actor, version=2, initialRevision=1,
                 draft=dict(artists=artists, notice='', length=10, change=2,
                            reset=5, welcome=10, awards=10),
                 published=dict(schema=1, event='melbourne-2027', notice='', stage='lineup',
                                revision=7, publishedAt='2026-12-29T00:00:00Z',
                                artists=[dict(id=a['id'], name=a['name']) for a in artists]),
                 invites=[], history=[])
    original = copy.deepcopy(saved)
    calls, errors, pending, failures = [], [], [], []
    defer = False
    context = browser.new_context(viewport=dict(width=width, height=height), has_touch=touch,
                                  is_mobile=touch, reduced_motion='reduce', service_workers='block')
    page = context.new_page()
    page.set_default_timeout(4000)
    page.on('pageerror', lambda error: errors.append(str(error)))

    def intercept(route):
        req = route.request
        url = urlsplit(req.url)
        if url.hostname != 'showdown.test':
            errors.append('Unexpected host: ' + url.hostname)
            return route.abort()
        if url.path == '/api/backstage':
            payload = json.loads(req.post_data)
            calls.append(payload['action'])
            assert payload['action'] == 'load', payload['action']
            if defer:
                pending.append(route)
                return
            return route.fulfill(json=saved)
        assert req.method == 'GET'
        file = (ROOT / url.path.lstrip('/')).resolve()
        if file.is_dir():
            file /= 'index.html'
        assert file.is_relative_to(ROOT)
        return route.fulfill(path=file)

    context.route('**/*', intercept)

    def button(action):
        return page.locator(f'[data-act="{action}"]:visible').first

    def activate(locator):
        if touch:
            locator.tap()
        else:
            locator.focus()
            locator.press('Enter')

    def check(condition, message):
        if not condition:
            failures.append(message)
            print('FAIL', width, height, actor, message, flush=True)

    def focus_id(locator):
        return locator.evaluate('el => el === document.activeElement')

    def visible_hit(locator):
        return locator.evaluate("""el => {
          const r=el.getBoundingClientRect(), x=r.x+r.width/2, y=r.y+r.height/2;
          return x>=0 && y>=0 && x<innerWidth && y<innerHeight &&
            el.contains(document.elementFromPoint(x,y));
        }""")

    try:
        page.goto(BASE)
        expect(page.locator('.dashboard-hero')).to_be_visible()
        activate(page.locator('nav [data-val=artists]'))
        title = page.locator('#view h1')
        expect(title).to_have_text('Artists')
        check(focus_id(title), 'navigation must focus the new page heading')
        check(visible_hit(title), 'new page heading must remain visible')
        page.locator('#find').fill('Synthetic 2')
        expect(page.locator('#rosterCount')).to_have_text('5 of 25 artists')
        activate(button('clearArtists'))
        expect(page.locator('#find')).to_be_focused()
        expect(page.locator('#rosterCount')).to_have_text('25 of 25 artists')

        # A long, realistic bulk review. All 25 edits are synthetic and stay local.
        activate(button('paste'))
        expect(page.locator('#paste')).to_be_focused()
        page.locator('#paste').fill('\n'.join(f'{a["name"]}\tNew fixture city {i}' for i, a in enumerate(artists)))
        activate(button('import'))
        expect(page.locator('#dlgtitle')).to_have_text('Review bulk update')
        expect(page.locator('#bulkCount')).to_have_text('25 / 25')
        expect(page.locator('#dlgtitle')).to_be_focused()
        close = page.locator('#pop > div').first.locator('[data-act=close]')
        expect(close).to_be_visible()
        dimensions = page.locator('#pop').evaluate('el => [el.scrollHeight, el.clientHeight, el.scrollWidth, el.clientWidth]')
        check(dimensions[2] <= dimensions[3] + 1, 'dialog must not scroll horizontally')
        print(f'MEASURE {width}x{height} {actor}: review {dimensions[0]}px tall, viewport {dimensions[1]}px', flush=True)
        apply = button('applyBulk')
        apply.scroll_into_view_if_needed()
        offset = page.locator('#pop').evaluate('el => el.scrollTop')
        check(visible_hit(close), f'cancel must be reachable without scrolling back {offset}px')
        check(visible_hit(apply), 'apply must remain reachable within scroll area')
        # Backwards keyboard traversal and forward focus must not be obscured.
        apply.focus()
        for _ in range(28):
            page.keyboard.press('Shift+Tab')
            page.evaluate('new Promise(requestAnimationFrame)')
            obscured = page.evaluate("""() => {
              const el=document.activeElement;
              if(!el || el===document.body || !el.closest('#pop')) return false;
              const r=el.getBoundingClientRect(), x=r.x+r.width/2, y=r.y+r.height/2;
              return y<0 || y>=innerHeight || !el.contains(document.elementFromPoint(x,y));
            }""")
            if obscured:
                check(False, 'keyboard focus must not be covered by sticky chrome or clipped: ' + str(page.evaluate("""() => ({target:document.activeElement.outerHTML.slice(0,200), rect:document.activeElement.getBoundingClientRect().toJSON(), header:document.querySelector('#pop > div').getBoundingClientRect().toJSON(), dialog:document.querySelector('#pop').getBoundingClientRect().toJSON()})""")))
                break
        # A read-only preflight can be cancelled from the bottom of this review.
        apply.scroll_into_view_if_needed()
        defer = True
        activate(apply)
        expect(page.locator('#modalmsg')).to_contain_text('Checking the latest')
        page.wait_for_function("document.querySelector('#bulkSelection').inert")
        check(visible_hit(close), 'touch cancel must remain available during the pending read')
        if visible_hit(close):
            if touch:
                close.tap()
            else:
                close.press('Enter')
        else:
            page.keyboard.press('Escape')
        expect(page.locator('#pop')).not_to_be_visible()
        expect(button('paste')).to_be_focused()
        assert len(pending) == 1
        pending.pop().fulfill(json=saved)
        defer = False
        expect(page.locator('[data-act=save]')).to_have_count(0)
        expect(page.locator('#rosterCount')).to_have_text('25 of 25 artists')

        # A non-bulk modal must restore its own opener as well.
        activate(page.locator('nav [data-val=publish]'))
        expect(page.locator('#view h1')).to_have_text('Publisher')
        check(focus_id(page.locator('#view h1')), 'publish navigation lost keyboard focus')
        opener = button('confirmRelease')
        activate(opener)
        expect(page.locator('#dlgtitle')).to_contain_text('Check release')
        check(focus_id(page.locator('#dlgtitle')), 'release review must announce the heading')
        page.keyboard.press('Escape')
        expect(page.locator('#pop')).not_to_be_visible()
        page.wait_for_timeout(100)
        check(focus_id(opener), 'release cancel must restore focus to the review opener')
        activate(page.locator('nav [data-val=history]'))
        page.locator('#activitySearch').fill('fixture')
        activate(button('clearActivity'))
        expect(page.locator('#activitySearch')).to_have_value('')
        check(focus_id(page.locator('#activitySearch')), 'activity filter reset lost focus')
        check(saved == original and calls == ['load', 'load'] and not errors,
              f'fixture or request isolation failed: {calls}, {errors}')
        assert not failures, failures
        print(f'PASS {width}x{height} {actor}: navigation, long review, pending cancellation, release focus')
    finally:
        context.close()


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    try:
        failed = []
        for width, height, actor, touch in [(320, 568, 'Dene', True), (390, 844, 'Joel', True),
                                            (667, 375, 'Joel', True), (768, 1024, 'Dene', False), (1440, 720, 'Joel', False)]:
            try:
                exercise(browser, width, height, actor, touch)
            except AssertionError as exc:
                failed.append(str(exc))
        assert not failed, failed
    finally:
        browser.close()

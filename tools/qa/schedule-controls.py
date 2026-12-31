"""Private timetable controls: no live API, no real assignments or publication."""
import copy
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path('dist').resolve()
BASE = 'https://showdown.test/admin/'


def exercise(browser, width, height, owner, touch):
    acts = [dict(id=f'fixture-{i}', name=f'Synthetic {i:02}', city='', genres='',
                 owner=owner, nameOK=True, profileOK=True, photoOK=True,
                 notes='Synthetic private note', credit='', bio='', listen='',
                 instagram='', soundcloud='', spotify='', website='', photo='',
                 round=1+i//5, start=8+i*20, end=23+i*20, locked=False)
            for i in range(25)]
    # One separate overlapping row keeps the diagnostics open during editing.
    acts[2].update(start=42, end=57)
    state = dict(actor=owner, version=2, initialRevision=1,
                 draft=dict(artists=acts, notice='', length=15, change=3, reset=5,
                            welcome=8, awards=10),
                 published=dict(schema=1, event='melbourne-2027', notice='', stage='lineup',
                                revision=7, publishedAt='2026-12-29T00:00:00Z',
                                artists=[dict(id=a['id'], name=a['name']) for a in acts]),
                 invites=[], history=[])
    original = copy.deepcopy(state)
    requests, errors, writes = [], [], []
    context = browser.new_context(viewport=dict(width=width, height=height),
                                  has_touch=touch, is_mobile=touch,
                                  reduced_motion='reduce', service_workers='block')
    page = context.new_page()
    page.set_default_timeout(5000)
    page.on('pageerror', lambda error: errors.append(str(error)))

    def intercept(route):
        request = route.request
        url = urlsplit(request.url)
        assert url.hostname == 'showdown.test', url
        if url.path == '/api/backstage':
            body = json.loads(request.post_data)
            action = body['action']
            requests.append(action)
            assert body.get('expectedOwner', owner) == owner
            if action == 'load':
                return route.fulfill(json=state)
            assert action == 'save', body
            assert body['version'] == state['version']
            writes.append(body['draft'])
            state['draft'] = body['draft']
            state['version'] += 1
            return route.fulfill(json=state)
        assert request.method == 'GET'
        file = (ROOT / url.path.lstrip('/')).resolve()
        if file.is_dir():
            file /= 'index.html'
        assert file.is_relative_to(ROOT)
        return route.fulfill(path=file)

    def act(key, val=''):
        suffix = f'[data-val="{val}"]' if val else ''
        page.locator(f'[data-act="{key}"]{suffix}:visible').first.click()

    def row(i):
        return page.locator(f'[data-set=fixture-{i}]')

    def time(i, key):
        return row(i).locator(f'[data-time={key}]')

    def lock(i):
        return row(i).get_by_role('checkbox')

    try:
        context.route('**/*', intercept)
        page.goto(BASE)
        act('go', 'times')
        assert row(20).locator('small').inner_text() == '11:48 pm Sat to 12:03 am Sun'
        check = page.locator('#checks details')
        check.locator('summary').click()
        assert 'Synthetic 01' in check.inner_text()
        # Keep the actual DOM nodes, not only locators that re-resolve after a render.
        page.evaluate("""() => {
            window.fixtureNodes = {
                row:document.querySelector('[data-set=fixture-20]'),
                other:document.querySelector('[data-set=fixture-21]'),
                fit:document.querySelector('[data-act=arrange]'),
                checks:document.querySelector('#checks details')
            };
        }""")
        lock(20).scroll_into_view_if_needed()
        lock(20).focus()
        before = page.evaluate('scrollY')
        page.keyboard.press('Space')
        expect(lock(20)).to_be_checked()
        expect(time(20, 'start')).to_be_disabled()
        expect(time(20, 'end')).to_be_disabled()
        after = page.evaluate('scrollY')
        focused = page.evaluate("document.activeElement.getAttribute('aria-label')")
        print(f'MEASURE {width}x{height} {owner} lock focus: {focused}; scroll {before} -> {after}', flush=True)
        expect(lock(20)).to_be_focused()
        assert abs(after-before) <= 3
        page.keyboard.press('Tab')
        expect(time(21, 'start')).to_be_focused()
        assert page.evaluate('scrollY') > 0, 'Next Tab unexpectedly jumped to top'
        expect(check).to_have_attribute('open', '')
        # Keyboard unlock; touch lock/unlock on the same checkbox, no second render.
        lock(20).focus()
        page.keyboard.press('Space')
        expect(lock(20)).not_to_be_checked()
        expect(time(20, 'start')).to_be_enabled()
        expect(lock(20)).to_be_focused()
        if touch:
            lock(20).tap()
            expect(lock(20)).to_be_checked()
            expect(time(20, 'end')).to_be_disabled()
            lock(20).tap()
            expect(lock(20)).not_to_be_checked()
        # Cross midnight and keep the next row untouched.
        time(20, 'start').fill('23:55')
        time(20, 'end').fill('00:10')
        expect(row(20).locator('small')).to_have_text('11:55 pm Sat to 12:10 am Sun')
        expect(time(21, 'start')).to_have_value('00:08')
        expect(check).to_have_attribute('open', '')
        assert 'Synthetic 20' in check.inner_text() and 'Synthetic 21' in check.inner_text()
        # Explicitly invalid timing and invalid budget must not appear valid.
        time(20, 'end').fill('02:01')
        expect(time(20, 'end')).to_have_attribute('aria-invalid', 'true')
        expect(row(20).locator('small')).to_contain_text('Outside venue hours')
        expect(check).to_contain_text('Synthetic 20 needs a valid set inside venue hours')
        expect(page.locator('#scheduleSets')).to_have_text('24 / 25')
        act('save')
        assert requests == ['load'], requests
        time(20, 'end').fill('23:47')
        expect(time(20, 'end')).to_have_attribute('aria-invalid', 'true')
        expect(row(20).locator('small')).to_contain_text('End must be after start')
        time(20, 'end').fill('')
        expect(row(20).locator('small')).to_contain_text('Unset')
        expect(page.locator('#scheduleSets')).to_have_text('24 / 25')
        time(20, 'end').fill('00:10')
        expect(time(20, 'end')).not_to_have_attribute('aria-invalid', 'true')
        page.locator('[name=length]').fill('')
        expect(page.locator('[name=length]')).to_have_attribute('aria-invalid', 'true')
        expect(page.locator('#budget')).to_contain_text('Check timing inputs')
        assert 'NaN' not in page.locator('#budget').inner_text()
        page.locator('[name=length]').fill('0')
        expect(page.locator('[name=length]')).to_have_attribute('aria-invalid', 'true')
        expect(page.locator('#budget')).to_contain_text('Check timing inputs')
        expect(check).to_contain_text('Set length')
        expect(check).to_have_attribute('open', '')
        assert 'NaN' not in page.locator('#budget').inner_text()
        act('save')
        assert requests == ['load'], requests
        page.locator('[name=length]').fill('15')
        expect(page.locator('[name=length]')).not_to_have_attribute('aria-invalid', 'true')
        # Repair both overlaps, diagnostics transition to valid. Leave lock set for save.
        time(2, 'start').fill('17:48')
        time(2, 'end').fill('18:03')
        time(20, 'start').fill('23:48')
        time(20, 'end').fill('00:03')
        expect(page.locator('#checks')).to_contain_text('Timetable fits')
        expect(check).to_be_hidden()
        lock(20).check()
        expect(time(20, 'end')).to_be_disabled()
        assert page.evaluate("""() => {
            const n=window.fixtureNodes;
            return n.row===document.querySelector('[data-set=fixture-20]') &&
              n.other===document.querySelector('[data-set=fixture-21]') &&
              n.fit===document.querySelector('[data-act=arrange]') &&
              n.checks===document.querySelector('#checks details');
        }"""), 'Schedule controls were recreated'
        assert requests == ['load'], requests
        assert state == original, 'Local timing changes escaped before save'
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
        # The only synthetic write is the explicit private draft save.
        act('save')
        expect(page.locator('[data-act=refresh]')).to_be_visible()
        assert requests == ['load', 'save'] and len(writes) == 1, requests
        assert state['version'] == 3 and state['published'] == original['published']
        updated = state['draft']['artists']
        for i, before_row in enumerate(original['draft']['artists']):
            expected = dict(before_row)
            if i == 2:
                expected.update(start=48, end=63)
            if i == 20:
                expected['locked'] = True
            assert updated[i] == expected, (i, updated[i], expected)
        expect(lock(20)).to_be_checked()
        expect(time(20, 'end')).to_have_value('00:03')
        assert not errors, errors
        print(f'PASS {width}x{height} {owner}: lock/Tab, stable rows and diagnostics, midnight, invalid times and budget, explicit private save; no publication')
    finally:
        context.close()


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    try:
        for width, height, owner, touch in [
            (320, 568, 'Dene', True), (390, 844, 'Joel', True),
            (667, 375, 'Dene', True), (768, 1024, 'Joel', False),
            (1440, 820, 'Dene', False)
        ]:
            exercise(browser, width, height, owner, touch)
    finally:
        browser.close()

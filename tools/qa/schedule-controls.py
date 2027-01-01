"""Private timetable controls: no live API, no real assignments or publication."""
import copy
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path('dist').resolve()
BASE = 'https://showdown.test/admin/'


def exercise(browser, width, height, owner, touch, scenario='controls'):
    acts = [dict(id=f'fixture-{i}', name=f'Synthetic {i:02}', city='', genres='',
                 owner=owner, nameOK=True, profileOK=True, photoOK=True,
                 notes='Synthetic private note', credit='', bio='', listen='',
                 instagram='', soundcloud='', spotify='', website='', photo='',
                 round=1+i//5, start=8+i*20, end=23+i*20, locked=False)
            for i in range(25)]
    # One separate overlapping row keeps the diagnostics open during editing.
    acts[2].update(start=42, end=57)
    if scenario in ('targets','publisher'):
        acts[3].update(round=None, end=None, nameOK=False)
        acts[23].update(start=520, end=539)
        acts[24].update(start=540, end=540, locked=True)
    elif scenario == 'stress':
        for a in acts:
            a.update(start=420,end=435)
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
        if scenario == 'publisher':
            def choose(text,label):
                issue=page.locator('#releaseCheck li').filter(has_text=text)
                button=issue.get_by_role('button',name=label,exact=True)
                if touch:
                    button.tap()
                else:
                    button.focus()
                    page.keyboard.press('Enter')
            def go_publish():
                act('go','publish')
                expect(page.locator('#releaseList')).to_be_hidden()
                assert page.locator('[data-act=confirmRelease]').count()==0
            act('go','publish')
            act('stage','rounds')
            for n in (1,3,4,5):
                page.locator(f'[data-reveal="{n}"]').uncheck()
            expect(page.locator('#releaseCheck')).not_to_contain_text('Round 1 has')
            choose('Confirm display name','Review name: Synthetic 03')
            expect(page.locator('#reviewArtistTitle')).to_be_focused()
            expect(page.locator('[name=nameOK]')).not_to_be_checked()
            go_publish()
            expect(page.locator('[data-reveal]:checked')).to_have_count(1)
            expect(page.locator('[data-reveal="2"]')).to_be_checked()
            act('stage','times')
            expect(page.locator('#releaseCheck')).to_contain_text('Round 1 has')
            choose('Round 1 has','Edit groups')
            expect(page.get_by_role('heading',name='Round builder')).to_be_focused()
            go_publish()
            expect(page.locator('[data-act=stage][data-val=times]')).to_have_class('selected')
            choose('Synthetic 01','End: Synthetic 01')
            expect(time(1,'end')).to_be_focused()
            time(1,'end').fill('17:45')
            page.locator('[name=length]').fill('0')
            go_publish()
            choose('Set length','Timing: Set length')
            expect(page.locator('[name=length]')).to_be_focused()
            page.locator('[name=length]').fill('15')
            go_publish()
            choose('Synthetic 24 needs a valid set','Locked slot: Synthetic 24')
            expect(lock(24)).to_be_focused()
            expect(lock(24)).to_be_checked()
            expect(time(24,'end')).to_be_disabled()
            go_publish()
            choose('Synthetic 03 needs a valid set','Assign group: Synthetic 03')
            expect(page.locator('[data-dj=fixture-3]')).to_be_focused()
            go_publish()
            choose('Final checks and awards','Timing: Awards')
            expect(page.locator('[name=awards]')).to_be_focused()
            expect(time(1,'end')).to_have_value('17:45')
            go_publish()
            act('stage','rounds')
            expect(page.locator('[data-reveal="2"]')).to_be_checked()
            expect(page.locator('[data-reveal]:checked')).to_have_count(1)
            # Correct a name explicitly; a partial rounds preview is permitted
            # without completing other groups or showing any private times.
            choose('Confirm display name','Review name: Synthetic 03')
            page.locator('[name=nameOK]').check()
            act('go','publish')
            expect(page.locator('#releaseList')).to_be_visible()
            expect(page.locator('#releaseList details')).to_have_count(25)
            expect(page.locator('#releaseList summary').filter(has_text='Round 2')).to_have_count(5)
            expect(page.locator('#releaseList summary').filter(has_text='Round 1')).to_have_count(0)
            expect(page.locator('#releaseList summary').filter(has_text='Times hidden')).to_have_count(25)
            expect(page.locator('#releaseCheck [data-act=save]')).to_be_visible()
            assert page.locator('[data-act=confirmRelease]').count()==0
            # A raw out-of-venue value is rejected by sanitise even in a
            # rounds-only release; lead back to the private time control.
            act('go','times')
            time(20,'end').fill('02:01')
            go_publish()
            choose('Synthetic 20 needs a valid set','End: Synthetic 20')
            expect(time(20,'end')).to_be_focused()
            time(20,'end').fill('00:03')
            act('go','publish')
            expect(page.locator('#releaseList')).to_be_visible()
            expect(page.locator('[data-reveal="2"]')).to_be_checked()
            act('stage','times')
            expect(page.locator('#releaseList')).to_be_hidden()
            assert page.locator('[data-act=confirmRelease]').count()==0
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
            assert state == original and requests == ['load'] and not writes and not errors
            print(f'PASS {width}x{height} {owner}: publisher corrections, selected groups, locked endpoint, budget, partial preview, local draft retained; no writes')
            return
        act('go', 'times')
        if scenario == 'targets':
            checks=page.locator('#scheduleErrors')
            checks.locator('summary').click()
            def warning(text):
                return page.locator('#scheduleErrorList li').filter(has_text=text)
            def target(text, label):
                warning(text).get_by_role('button',name=label,exact=True).click()
            target('Final checks and awards','End: Synthetic 23')
            expect(time(23,'end')).to_be_focused()
            target('Final checks and awards','Timing: Awards')
            expect(page.locator('[name=awards]')).to_be_focused()
            target('Synthetic 24 needs a valid set','Locked slot: Synthetic 24')
            expect(lock(24)).to_be_focused()
            expect(lock(24)).to_be_checked()
            expect(time(24,'end')).to_be_disabled()
            target('Synthetic 03 needs a valid set','Assign group: Synthetic 03')
            expect(page.locator('[data-dj=fixture-3]')).to_be_focused()
            act('go','times')
            checks.locator('summary').click()
            target('Round 1 has','Edit groups')
            expect(page.get_by_role('heading',name='Round builder')).to_be_focused()
            act('go','times')
            checks.locator('summary').click()
            target('Confirm display name for Synthetic 03','Review name: Synthetic 03')
            expect(page.locator('#reviewArtistTitle')).to_have_text('Synthetic 03')
            expect(page.locator('#reviewArtistTitle')).to_be_focused()
            assert state == original and requests == ['load'] and not writes
            assert not errors, errors
            print(f'PASS {width}x{height} {owner}: closing, knob, locked invalid row, missing round and name approval destinations')
            return
        if scenario == 'stress':
            checks=page.locator('#scheduleErrors')
            checks.locator('summary').click()
            expect(page.locator('#scheduleErrorList li')).to_have_count(300)
            for i in [0,12,24]:
                expect(row(i).locator('[data-schedule-warning]')).to_contain_text('24 checks')
            row(24).get_by_role('button',name='Review set checks for Synthetic 24',exact=True).click()
            warning=page.locator('#scheduleErrorList li:focus')
            expect(warning).to_contain_text('Synthetic 24')
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
            time(24,'end').fill('00:16')
            expect(page.locator('#scheduleErrorList li')).to_have_count(300)
            assert state == original and requests == ['load'] and not writes
            assert not errors, errors
            print(f'PASS {width}x{height} {owner}: 300 issues, bounded local cues and navigation')
            return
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
        # Warnings identify both ends of the conflict; local controls link to the exact issue.
        expect(time(20,'end')).to_have_attribute('aria-invalid','true')
        expect(time(21,'start')).to_have_attribute('aria-invalid','true')
        expect(row(20).locator('[data-schedule-warning]')).to_contain_text('Synthetic 20')
        expect(row(21).locator('[data-schedule-warning]')).to_contain_text('Synthetic 21')
        assert 'schedule-warning-fixture-20' in time(20,'end').get_attribute('aria-describedby')
        expect(page.locator('#scheduleStatus')).to_have_attribute('role','status')
        # From the later conflicted row, open the right warning and focus the other endpoint.
        row(21).get_by_role('button',name='Review set checks for Synthetic 21',exact=True).click()
        expect(check).to_have_attribute('open','')
        issue=page.locator('#scheduleErrorList li').filter(has_text='Synthetic 20').filter(has_text='Synthetic 21')
        expect(issue).to_be_focused()
        jump=issue.get_by_role('button',name='End: Synthetic 20',exact=True)
        page.keyboard.press('Tab')
        expect(jump).to_be_focused()
        page.keyboard.press('Enter')
        expect(time(20,'end')).to_be_focused()
        assert time(20,'end').evaluate('(el) => {const r=el.getBoundingClientRect();return r.top>=0 && r.bottom<=innerHeight}')
        # Keep summary jump nodes mounted when only the overlap duration changes.
        page.evaluate("window.jumpNode=[...document.querySelectorAll('#scheduleErrorList button')].find(b=>b.textContent==='End: Synthetic 20')")
        time(20,'end').fill('00:11')
        expect(issue).to_contain_text('3 min overlap')
        assert page.evaluate("window.jumpNode===[...document.querySelectorAll('#scheduleErrorList button')].find(b=>b.textContent==='End: Synthetic 20')")
        time(20,'end').fill('00:10')
        # The locked end remains disabled; jumping targets Lock without changing it.
        lock(20).check()
        expect(time(20,'end')).to_be_disabled()
        row(21).get_by_role('button',name='Review set checks for Synthetic 21',exact=True).click()
        locked=issue.get_by_role('button',name='Locked slot: Synthetic 20',exact=True)
        if touch:
            locked.tap()
        else:
            locked.click()
        expect(lock(20)).to_be_focused()
        expect(lock(20)).to_be_checked()
        expect(time(20,'end')).to_be_disabled()
        lock(20).uncheck()
        expect(time(20,'end')).to_be_enabled()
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
        expect(time(20, 'end')).to_have_attribute('aria-invalid', 'true')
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
        expect(row(20).locator('[data-schedule-warning]')).to_be_hidden()
        expect(row(21).locator('[data-schedule-warning]')).to_be_hidden()
        expect(time(20,'end')).not_to_have_attribute('aria-invalid','true')
        expect(time(21,'start')).not_to_have_attribute('aria-invalid','true')
        assert time(20,'end').get_attribute('aria-describedby') == 'schedule-fixture-20'
        expect(page.locator('#scheduleStatus')).to_contain_text('No timing or approval checks')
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
        for width,height,owner,touch in [(390,844,'Joel',True),(1440,820,'Dene',False)]:
            for scenario in ['targets','stress','publisher']:
                exercise(browser,width,height,owner,touch,scenario)
    finally:
        browser.close()

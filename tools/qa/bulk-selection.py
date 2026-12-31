"""Synthetic Chrome regression for selected TSV rows, atomic swaps and stale review."""
import copy
import json
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

ROOT = Path('dist').resolve()
BASE = 'https://showdown.test/admin/'


def exercise(browser, width, actor):
    artists = [dict(
        id=f'fixture-{i}', name=f'Synthetic {i:02}', owner=actor if i % 2 == 0 else ('Joel' if actor == 'Dene' else 'Dene'),
        nameOK=True, profileOK=True, photoOK=False, photo='', credit='', city='Private city',
        bio='Synthetic bio', genres='Private genre', notes=f'Private note {i}',
        instagram=f'https://www.instagram.com/fixture_{i}/', soundcloud='', website='', spotify='', listen='',
        round=i // 5 + 1, locked=i == 2,
        **({'start': 425, 'end': 435} if i == 0 else {'start': 415, 'end': 425} if i == 2 else {})
    ) for i in range(25)]
    published = dict(schema=1, event='melbourne-2027', notice='', stage='lineup', revision=4, publishedAt='2026-12-29T00:00:00Z',
                     artists=[dict(id=a['id'], name=a['name'], instagram=a['instagram']) for a in artists])
    published['artists'][3]['city'] = 'Released city'
    state = dict(actor=actor, version=8, initialRevision=1, draft=dict(artists=copy.deepcopy(artists), notice='',
                 length=10, change=2, reset=5, welcome=10, awards=10),
                 published=copy.deepcopy(published), invites=[
                     dict(artist='fixture-1', expires=9999999999999),
                     dict(artist='fixture-2', suggestion=dict(genres='Waiting reply'), expires=9999999999999),
                     dict(artist='fixture-5', expires=9999999999999),
                 ], history=[])
    initial = copy.deepcopy(state)
    requests, errors, pending = [], [], []
    defer = False
    context = browser.new_context(viewport=dict(width=width, height=900),
                                  reduced_motion='reduce', service_workers='block')
    page = context.new_page()
    page.set_default_timeout(6000)
    page.on('pageerror', lambda error: errors.append(str(error)))

    def intercept(route):
        req = route.request
        url = urlsplit(req.url)
        if url.hostname != 'showdown.test':
            errors.append('External request: ' + url.hostname)
            return route.abort()
        if url.path == '/api/backstage':
            payload = json.loads(req.post_data)
            action = payload['action']
            requests.append(action)
            if action == 'load' and defer:
                pending.append(route)
                return
            if action == 'save':
                assert payload['expectedOwner'] == actor
                assert payload['version'] == state['version']
                state['version'] += 1
                state['draft'] = payload['draft']
            else:
                assert action == 'load', action
            return route.fulfill(json=state)
        assert req.method == 'GET'
        file = (ROOT / url.path.lstrip('/')).resolve()
        if file.is_dir():
            file /= 'index.html'
        assert file.is_relative_to(ROOT)
        return route.fulfill(path=file)

    context.route('**/*', intercept)
    page.goto(BASE)
    page.locator('nav [data-val=artists]').click()

    def button(action):
        return page.locator(f'[data-act="{action}"]:visible').first

    def row(i, columns):
        return '\t'.join([artists[i]['name'], *columns])

    rows = '\n'.join([
        row(0, ['', '', '2']), row(5, ['', '', '1']),
        row(1, ['Do not replace review']), row(2, ['', 'Do not replace reply']),
        row(3, ['<em>Reviewed city</em>']), row(4, ['', 'Unselected genre']),
        row(6, ['Not yet reviewed']),
    ])

    def preview(text=rows):
        button('paste').click()
        page.fill('#paste', text)
        button('import').click()
        expect(page.locator('#dlgtitle')).to_have_text('Review bulk update')

    def choice(i):
        return page.locator(f'[name=bulkArtist][value="fixture-{i}"]')

    def close(touch=False):
        if touch:
            button('close').click()
        else:
            page.keyboard.press('Escape')
        expect(page.locator('#pop')).not_to_be_visible()
        expect(button('paste')).to_be_focused()

    preview()
    expect(page.locator('#dlgtitle')).to_be_focused()
    expect(page.locator('#bulkCount')).to_have_text('5 / 7')
    expect(page.locator('#bulkResets')).to_have_text('3')
    expect(page.locator('#bulkSlots')).to_have_text('1')
    expect(choice(1)).to_be_disabled()
    expect(choice(2)).to_be_disabled()
    expect(choice(5)).to_be_checked()
    expect(page.locator('#pop')).to_contain_text('Currently public')
    expect(page.locator('#pop')).to_contain_text('Released city')
    expect(page.locator('#pop')).to_contain_text('12:05 am Sun')
    expect(page.locator('#pop')).to_contain_text('<em>Reviewed city</em>')
    expect(page.locator('#pop em')).to_have_count(0)
    assert page.evaluate("document.querySelector('#pop').scrollWidth <= document.querySelector('#pop').clientWidth + 1")
    assert not page.evaluate("document.documentElement.scrollWidth > innerWidth+1")

    # The consent is for the exact selection; removing a swap counterpart
    # must invalidate both the overfull plan and any prior timing consent.
    page.check('#confirmClears')
    choice(5).uncheck()
    expect(page.locator('#bulkSelectionErrors')).to_contain_text('Round 2 would have 6 artists')
    expect(button('applyBulk')).to_be_disabled()
    expect(page.locator('#confirmClears')).not_to_be_checked()
    choice(5).check()
    expect(page.locator('#bulkSelectionErrors')).to_have_text('')
    button('bulkSelectNone').click()
    expect(button('applyBulk')).to_be_disabled()
    expect(page.locator('#bulkClearWarning')).to_be_hidden()
    button('bulkSelectAll').click()
    expect(choice(1)).not_to_be_checked()
    expect(choice(2)).not_to_be_checked()
    assert requests == ['load'] and state == initial
    button('editBulk').click()
    expect(page.locator('#paste')).to_have_value(rows)
    button('import').click()
    close()
    assert requests == ['load'] and state == initial

    if width == 390:
        # A newer owner save cannot be applied to a stale preview.
        preview(row(6, ['Stale owner edit']))
        state['version'] += 1
        state['draft']['artists'][8]['notes'] = 'Newest private notes'
        button('applyBulk').click()
        expect(page.locator('#modalmsg')).to_contain_text('saved draft or artist reviews changed')
        close()
        expect(button('refresh')).to_be_visible()
        button('refresh').click()
        expect(button('refresh')).to_be_enabled()
        # Preserve an already-applied local edit across blocked preflight.
        preview(row(7, ['Earlier unsaved edit']))
        button('applyBulk').click()
        expect(page.locator('#pop')).not_to_be_visible()
        expect(button('save')).to_be_visible()
        preview(row(6, ['Racing reply']))
        state['invites'].append(dict(artist='fixture-6', suggestion={'city': 'New reply'}, expires=9999999999999))
        button('applyBulk').click()
        expect(page.locator('#modalmsg')).to_contain_text('saved draft or artist reviews changed')
        close()
        expect(button('save')).to_be_visible()
        assert 'save' not in requests
        state['invites'].pop()
        # A published value changing without a revision bump also needs re-review.
        preview(row(3, ['Recheck current public']))
        state['published']['artists'][3]['city'] = 'Changed public value'
        button('applyBulk').click()
        expect(page.locator('#modalmsg')).to_contain_text('saved draft or artist reviews changed')
        close()
        state['published']['artists'][3]['city'] = 'Released city'
        # Touch users can close a delayed read, and its late result cannot apply.
        preview(row(6, ['Cancel this edit']))
        defer = True
        button('applyBulk').click()
        expect(page.locator('#bulkSelection')).to_have_attribute('inert', '')
        close(touch=True)
        assert len(pending) == 1
        defer = False
        pending.pop().fulfill(json=state)
        expect(button('save')).to_be_visible()
        expect(page.locator('#pop')).not_to_be_visible()
        page.wait_for_timeout(150)

    before = copy.deepcopy(state)
    preview()
    choice(4).uncheck()
    choice(6).uncheck()
    expect(page.locator('#bulkCount')).to_have_text('3 / 7')
    expect(page.locator('#bulkSlots')).to_have_text('1')
    expect(page.locator('#bulkResets')).to_have_text('1')
    count = len(requests)
    button('applyBulk').click()
    expect(page.locator('#pop')).to_be_visible()
    assert len(requests) == count
    page.check('#confirmClears')
    button('applyBulk').click()
    expect(page.locator('#pop')).not_to_be_visible()
    expect(button('save')).to_be_visible()
    assert state == before and 'save' not in requests
    button('save').click()
    expect(button('refresh')).to_be_visible()
    assert requests.count('save') == 1
    assert state['version'] == before['version'] + 1
    expected = copy.deepcopy(before['draft'])
    expected['artists'][0]['round'] = 2
    expected['artists'][0].pop('start')
    expected['artists'][0].pop('end')
    expected['artists'][5]['round'] = 1
    expected['artists'][3].update(city='<em>Reviewed city</em>', profileOK=False)
    if width == 390:
        expected['artists'][7].update(city='Earlier unsaved edit', profileOK=False)
    assert state['draft'] == expected
    assert state['published'] == published and state['invites'] == before['invites']
    assert not errors, errors
    context.close()
    print(f'PASS {width}px {actor}: atomic swaps, selected approvals/slots, reviewed fields, read-only preflight, one explicit save')


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    try:
        for width, actor in [(320, 'Dene'), (390, 'Joel'), (768, 'Dene'), (1440, 'Joel')]:
            exercise(browser, width, actor)
    finally:
        browser.close()

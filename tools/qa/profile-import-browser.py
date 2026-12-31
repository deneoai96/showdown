"""Actual Backstage UI with synthetic, isolated owner and artist-review fixtures."""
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
        nameOK=True, profileOK=True, photoOK=False, photo='', credit='', city='',
        bio='', genres='', notes='Existing note', instagram=f'https://www.instagram.com/fixture_{i}/',
        soundcloud='', website='', spotify='', listen='', locked=i == 0,
        **({'round': 1, 'start': 425, 'end': 435} if i == 0 else {})
    ) for i in range(25)]
    artists[3]['bio'] = 'Existing private bio'
    published = dict(schema=1, event='melbourne-2027', notice='', stage='lineup', revision=4, publishedAt='2026-12-29T00:00:00Z',
                     artists=[dict(id=a['id'], name=a['name'], instagram=a['instagram']) for a in artists])
    published['artists'][0]['bio'] = 'Existing released bio'
    state = dict(actor=actor, version=8, initialRevision=1, draft=dict(artists=copy.deepcopy(artists), notice='',
                 length=10, change=2, reset=5, welcome=10, awards=10),
                 published=copy.deepcopy(published), invites=[
                     dict(artist='fixture-1', expires=9999999999999),
                     dict(artist='fixture-2', suggestion=dict(bio='Waiting reply'), expires=9999999999999),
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

    rows = [dict(id=a['id'], name=a['name'], bio='<em>Fixture bio</em>',
                 notes='Press kit https://drive.google.com/synthetic') for a in artists[:6]]
    rows[0]['genres'] = 'Fixture genre'
    # Existing private bio on fixture 3 and both invite rows have no eligible edits.
    rows[3].pop('notes')

    def preview(data=rows):
        button('paste').click()
        payload = json.dumps(dict(format='showdown-profiles-v1', artists=data)).encode()
        page.locator('#profiles').set_input_files(dict(name='fixture.json', mimeType='application/json', buffer=payload))
        button('previewProfiles').click()

    def select(i):
        page.locator(f'[name=profileImportArtist][value="fixture-{i}"]').check()

    def close():
        page.keyboard.press('Escape')
        expect(page.locator('#pop')).not_to_be_visible()
        expect(button('paste')).to_be_focused()

    preview()
    expect(page.locator('#dlgtitle')).to_have_text('Review artist profile import')
    expect(page.locator('#dlgtitle')).to_be_focused()
    expect(page.locator('[name=profileImportArtist]')).to_have_count(3)
    expect(page.locator('[name=profileImportArtist]:checked')).to_have_count(0)
    expect(button('confirmProfileImport')).to_be_disabled()
    expect(page.locator('#pop')).to_contain_text('already public')
    expect(page.locator('#pop')).to_contain_text('already filled')
    expect(page.locator('#pop')).to_contain_text('open artist review or reply')
    expect(page.locator('#pop')).to_contain_text('<em>Fixture bio</em>')
    expect(page.locator('#pop em')).to_have_count(0)
    assert page.evaluate("document.querySelector('#pop').scrollWidth <= document.querySelector('#pop').clientWidth + 1")
    assert not page.evaluate("document.documentElement.scrollWidth > innerWidth+1")
    button('profileImportAll').click()
    expect(page.locator('#profileImportStatus')).to_contain_text('3 of 3')
    button('profileImportNone').click()
    expect(button('confirmProfileImport')).to_be_disabled()
    select(4)
    close()
    assert requests == ['load'] and state == initial

    if width == 390:
        # A reply arriving without a version bump must still invalidate eligibility.
        preview()
        select(4)
        state['invites'].append(dict(artist='fixture-4', expires=9999999999999))
        button('confirmProfileImport').click()
        expect(page.locator('#modalmsg')).to_contain_text('saved draft or artist reviews changed')
        assert 'save' not in requests
        close()
        state['invites'].pop()
        preview()
        select(5)
        state['version'] += 1
        state['draft']['artists'][7]['bio'] = 'Newest owner edit'
        button('confirmProfileImport').click()
        expect(page.locator('#modalmsg')).to_contain_text('saved draft or artist reviews changed')
        close()
        expect(button('refresh')).to_be_visible()
        button('refresh').click()
        expect(button('refresh')).to_be_enabled()
        # Cancel during the read-only preflight; a late response must not apply.
        preview()
        select(5)
        defer = True
        button('confirmProfileImport').click()
        expect(page.locator('#profileImport')).to_have_attribute('inert', '')
        close()
        assert len(pending) == 1
        defer = False
        pending.pop().fulfill(json=state)
        expect(button('refresh')).to_be_visible()
        expect(page.locator('#pop')).not_to_be_visible()
        assert 'save' not in requests

    before = copy.deepcopy(state)
    preview()
    select(0)
    select(4)
    expect(page.locator('#profileImportStatus')).to_contain_text('2 of 3')
    button('confirmProfileImport').click()
    expect(page.locator('#pop')).not_to_be_visible()
    expect(button('save')).to_be_visible()
    assert state == before and 'save' not in requests
    button('save').click()
    expect(button('refresh')).to_be_visible()
    assert requests.count('save') == 1
    assert state['version'] == before['version'] + 1
    expected = copy.deepcopy(before['draft'])
    for i in (0, 4):
        a = expected['artists'][i]
        a['profileOK'] = False
        a['notes'] += ' [Profile files] Press kit https://drive.google.com/synthetic [/Profile files]'
    expected['artists'][0]['genres'] = 'Fixture genre'
    expected['artists'][4]['bio'] = '<em>Fixture bio</em>'
    assert state['draft'] == expected
    assert state['published'] == published and state['invites'] == before['invites']
    assert not errors, errors
    context.close()
    print(f'PASS {width}px {actor}: selected import, protected fields/replies, private save only, unchanged public release')


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    try:
        for width, actor in [(320, 'Dene'), (390, 'Joel'), (768, 'Dene'), (1440, 'Joel')]:
            exercise(browser, width, actor)
    finally:
        browser.close()

"""Synthetic offline browser regression for the sequential artist review queue."""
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
        id=f'fixture-{i}', name=f'Fixture {i:02}', city='Fixture city',
        genres='Fixture sound', bio=f'Bio {i}', owner=actor if i < 6 else ('Joel' if actor == 'Dene' else 'Dene'),
        nameOK=True, profileOK=i not in [0, 2, 4], photoOK=False, photo='',
        instagram=f'https://www.instagram.com/fixture_{i}/', soundcloud='',
        notes='Existing owner note' if i == 2 else '', locked=i == 0,
        **({'round': 1, 'start': 425, 'end': 435} if i == 0 else {})
    ) for i in range(25)]
    published = dict(schema=1, event='melbourne-2027', notice='', stage='lineup', revision=4, publishedAt='2026-12-29T00:00:00Z',
                     artists=[dict(id=a['id'], name=a['name'], instagram=a['instagram']) for a in artists])
    state = dict(actor=actor, version=8, initialRevision=1, draft=dict(artists=copy.deepcopy(artists),
                 notice='', length=10, change=2, reset=5, welcome=10, awards=10),
                 published=copy.deepcopy(published), invites=[], history=[])
    before = copy.deepcopy(state)
    requests, errors, choices = [], [], []
    context = browser.new_context(viewport=dict(width=width, height=900),
                                  reduced_motion='reduce', service_workers='block')
    page = context.new_page()
    page.set_default_timeout(5000)
    page.on('pageerror', lambda error: errors.append(str(error)))
    def dialog(d):
        assert d.type == 'confirm'
        assert 'Discard unsaved changes' in d.message
        assert choices
        if choices.pop(0):
            d.accept()
        else:
            d.dismiss()
    page.on('dialog', dialog)

    def intercept(route):
        req = route.request
        u = urlsplit(req.url)
        if u.hostname != 'showdown.test':
            errors.append('External request: ' + u.hostname)
            return route.abort()
        if u.path == '/api/backstage':
            payload = json.loads(req.post_data)
            action = payload['action']
            requests.append(action)
            if action == 'save':
                assert payload['version'] == state['version']
                state['version'] += 1
                state['draft'] = payload['draft']
            else:
                assert action == 'load'
            return route.fulfill(json=state)
        assert req.method == 'GET'
        file = (ROOT / u.path.lstrip('/')).resolve()
        if file.is_dir():
            file /= 'index.html'
        assert file.is_relative_to(ROOT)
        return route.fulfill(path=file)

    context.route('**/*', intercept)
    page.goto(BASE)
    page.locator('.dash-action').filter(has_text='Complete profile review').click()
    page.locator('[name=ownerQueue]').select_option('mine')
    page.locator('#find').fill('Fixture')
    def button(action, value=None):
        return page.locator(f'[data-act="{action}"]' + (f'[data-val="{value}"]' if value else '') + ':visible').first
    def artist(i, position):
        expect(page.locator('#reviewArtistTitle')).to_have_text(f'Fixture {i:02}')
        expect(page.locator('#reviewArtistTitle')).to_be_focused()
        expect(page.locator('#view > .row .tag').first).to_have_text(position)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    def queue(length):
        expect(page.locator('#rosterCount')).to_have_text(f'{length} of 25 artists')
        expect(page.locator('[name=filter]')).to_have_value('profile')
        expect(page.locator('[name=ownerQueue]')).to_have_value('mine')
        expect(page.locator('#find')).to_have_value('Fixture')
    queue(3)
    button('edit', 'fixture-0').click()
    artist(0, '1 of 3 in queue')
    expect(page.get_by_role('button', name='← Previous')).to_be_disabled()
    page.locator('[name=profileOK]').check()
    button('applyNext').click()
    artist(2, '1 of 2 in queue')
    expect(button('save')).to_be_visible()
    assert requests == ['load'] and state == before

    # Invalid changes must stay in the editor. No accidental navigation or save.
    page.locator('[name=instagram]').fill('https://www.instagram.com/fixture_0/')
    button('applyNext').click()
    expect(page.locator('#alert')).to_contain_text('Duplicate artist link')
    expect(page.locator('#reviewArtistTitle')).to_have_text('Fixture 02')

    # Cancel the navigation, then discard only the current un-applied form.
    choices.append(False)
    button('reviewMove', 'fixture-4').click()
    expect(page.locator('[name=instagram]')).to_have_value('https://www.instagram.com/fixture_0/')
    choices.append(True)
    button('reviewMove', 'fixture-4').click()
    artist(4, '2 of 2 in queue')
    expect(button('applyNext')).to_have_count(0)
    expect(page.get_by_role('button', name='Next →')).to_be_disabled()
    expect(button('save')).to_be_visible()
    button('reviewMove', 'fixture-2').click()
    artist(2, '1 of 2 in queue')
    expect(page.locator('[name=instagram]')).to_have_value('https://www.instagram.com/fixture_2/')
    expect(page.locator('[name=notes]')).to_have_value('Existing owner note')

    # Returning from a completed review focuses the next matching roster card.
    page.locator('[name=profileOK]').check()
    button('apply').click()
    queue(1)
    expect(button('edit', 'fixture-4')).to_be_focused()
    button('edit', 'fixture-4').click()
    artist(4, '1 of 1 in queue')
    button('back').click()
    queue(1)
    expect(button('edit', 'fixture-4')).to_be_focused()
    button('edit', 'fixture-4').click()
    page.locator('[name=profileOK]').check()
    assert requests == ['load'] and state == before
    button('save').click()
    queue(0)
    expect(page.locator('#find')).to_be_focused()
    expect(button('refresh')).to_be_visible()

    assert requests == ['load', 'save']
    assert state['version'] == 9 and state['published'] == published
    for saved, original in zip(state['draft']['artists'], artists):
        for key, value in original.items():
            assert saved.get(key) == (True if key == 'profileOK' else value), (saved['id'], key)
    assert not errors and not choices, (errors, choices)
    context.close()
    print(f'PASS {width}px {actor}: filtered sequential review, cancel, invalid edit, focus and explicit save')

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    try:
        for width, actor in [(320, 'Dene'), (390, 'Joel'), (768, 'Dene'), (1440, 'Joel')]:
            exercise(browser, width, actor)
    finally:
        browser.close()

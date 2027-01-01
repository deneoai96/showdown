"""Synthetic isolated browser checks for all draft/portrait review preflights."""
import copy
import io
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from PIL import Image
from playwright.sync_api import expect, sync_playwright

ROOT = Path('dist').resolve()
BASE = 'https://showdown.test/admin/'


def exercise(browser, width, actor):
    artists = [dict(id=f'fixture-{i}', name=f'Synthetic {i:02}', owner=actor,
                    nameOK=True, profileOK=True, photoOK=False, photo='', credit='',
                    city='Current city', bio='', genres='', notes='Saved private note',
                    instagram=f'https://www.instagram.com/fixture_{i}/', soundcloud='',
                    website='', spotify='', listen='', locked=False) for i in range(25)]
    public = [dict(id=a['id'], name=a['name'], city=a['city'], instagram=a['instagram']) for a in artists]
    published = dict(schema=1, event='melbourne-2027', notice='', stage='lineup',
                     revision=4, publishedAt='2026-12-29T00:00:00.000Z', artists=public)
    past = copy.deepcopy(published)
    past['revision'] = 3
    past['artists'][9]['city'] = 'Earlier public city'
    state = dict(actor=actor, version=8, initialRevision=1, draft=dict(artists=artists, notice='',
                 length=10, change=2, reset=5, welcome=10, awards=10),
                 published=published, invites=[],
                 history=[dict(action='Published lineup', actor=actor, changed='2026-12-29T00:00:00.000Z',
                               revision=3, released=True)])
    original = copy.deepcopy(state)
    partial = {k: state[k] for k in ('actor', 'version', 'published', 'invites', 'draft')}
    contradictory = copy.deepcopy(state)
    contradictory['draft']['artists'][24]['notes'] = 'Contradictory same-version note'
    public_drift = copy.deepcopy(state)
    public_drift['published']['artists'][24]['city'] = 'Contradictory public card'
    wrong = {**state, 'actor': 'Joel' if actor == 'Dene' else 'Dene'}
    faults, requests, errors, pending = [], [], [], []
    ctx = browser.new_context(viewport=dict(width=width, height=900), service_workers='block',
                              reduced_motion='reduce', has_touch=width < 500)
    page = ctx.new_page()
    page.set_default_timeout(5000)
    page.on('pageerror', lambda error: errors.append(str(error)))

    def intercept(route):
        req = route.request
        url = urlsplit(req.url)
        if url.hostname != 'showdown.test':
            errors.append('Unexpected external request')
            return route.abort()
        if url.path == '/api/backstage':
            action = req.post_data_json['action']
            requests.append(action)
            if action == 'load':
                if faults:
                    fault = faults.pop(0)
                    if fault == 'delay':
                        pending.append(route)
                        return
                    return route.fulfill(json=fault)
                return route.fulfill(json=state)
            if action == 'past':
                return route.fulfill(json=past)
            # No mutation is ever forwarded, even on a failing regression.
            errors.append('Unexpected mutation: '+action)
            return route.fulfill(status=503, json={'error': 'Synthetic mutation blocked'})
        assert req.method == 'GET'
        file = (ROOT / url.path.lstrip('/')).resolve()
        if file.is_dir():
            file /= 'index.html'
        assert file.is_relative_to(ROOT)
        return route.fulfill(path=file)

    ctx.route('**/*', intercept)

    def button(action, value=None):
        suffix = f'[data-val="{value}"]' if value is not None else ''
        return page.locator(f'[data-act="{action}"]{suffix}:visible').first

    def act(action, value=None):
        button(action, value).click()

    def start():
        page.goto(BASE)
        expect(page.locator('[data-act=refresh]')).to_be_visible()
        expect(page.locator('[data-act=save]')).to_have_count(0)

    def select_file(selector, data, name='fixture.json', mime='application/json'):
        page.locator(selector).set_input_files(dict(name=name, mimeType=mime, buffer=data))

    def open_review(mode):
        if mode in ('bulk', 'profiles', 'portraits'):
            act('go', 'artists')
        else:
            act('go', 'history')
        if mode == 'bulk':
            act('paste')
            page.fill('#paste', 'Synthetic 06\tProposed city')
            act('import')
            return 'applyBulk', '#bulkSelection'
        if mode == 'profiles':
            act('paste')
            select_file('#profiles', json.dumps(dict(format='showdown-profiles-v1',
                        artists=[dict(id='fixture-7', name='Synthetic 07', bio='Proposed bio')])).encode())
            act('previewProfiles')
            page.locator('[name=profileImportArtist][value="fixture-7"]').check()
            return 'confirmProfileImport', '#profileImport'
        if mode == 'backup':
            old = copy.deepcopy(state['draft'])
            old['artists'][8]['city'] = 'Backup city'
            act('recoverBackup')
            select_file('#backupFile', json.dumps(old).encode())
            act('previewBackup')
            details = page.locator('[data-backup-artist="fixture-8"]')
            if details.get_attribute('open') is None:
                details.locator('summary').click()
            page.locator('[name=backupField][value="fixture-8:city"]').check()
            return 'applyBackup', '#backupReview'
        if mode in ('selected', 'full'):
            act('past', 3)
            if mode == 'selected':
                act('restoreProfiles')
                details = page.locator('[data-profile-restore="fixture-9"]')
                if details.get_attribute('open') is None:
                    details.locator('summary').click()
                page.locator('[name=restoreField][value="fixture-9:city"]').check()
                return 'confirmProfileRestore', '#profileRestore'
            act('restore')
            return 'confirmRestore', '#fullRestore'
        assert mode == 'portraits'
        act('portraitBatch')
        image = io.BytesIO()
        Image.new('RGB', (84, 56), '#888888').save(image, format='PNG')
        select_file('#portraitFiles', image.getvalue(), 'fixture-10.png', 'image/png')
        act('previewPortraitBatch')
        expect(page.locator('#dlgtitle')).to_have_text('Review portrait matches')
        return 'applyPortraitBatch', None

    def close():
        act('close')
        expect(page.locator('#pop')).to_be_hidden()

    for mode in ('bulk', 'profiles', 'backup', 'selected', 'full', 'portraits'):
        for fault in (partial, contradictory, public_drift):
            start()
            action, form = open_review(mode)
            faults.append(fault)
            count = len(requests)
            act(action)
            if mode == 'portraits':
                expect(page.locator('#dlgtitle')).to_have_text('Private portrait upload result')
                expect(page.locator('#pop')).to_contain_text('0 portraits added')
                expect(page.locator('#pop .warn[role=alert]')).to_contain_text('saved draft or release')
            else:
                expect(page.locator('#modalmsg')).to_contain_text('saved draft')
                expect(page.locator(form)).not_to_have_attribute('inert', '')
                expect(button(action)).to_be_enabled()
            assert requests[count:] == ['load'], (mode, requests[count:])
            close()
            expect(page.locator('[data-act=save]')).to_have_count(0)
            assert state == original
        print('PASS invalid preflights', mode, width, actor, flush=True)

    # Cancellation must remain available during read-only checks, not uploading.
    for mode in ('bulk', 'profiles', 'backup', 'selected', 'full', 'portraits'):
        start()
        action, form = open_review(mode)
        faults.append('delay')
        count = len(requests)
        act(action)
        if form:
            expect(page.locator(form)).to_have_attribute('inert', '')
        expect(button('close')).to_be_enabled()
        page.wait_for_timeout(100)
        assert len(pending) == 1
        if width < 500:
            button('close').tap()
        else:
            page.keyboard.press('Escape')
        expect(page.locator('#pop')).to_be_hidden()
        pending.pop().fulfill(json=state if width < 500 else contradictory)
        page.wait_for_timeout(100)
        expect(page.locator('#pop')).to_be_hidden()
        expect(page.locator('[data-act=save]')).to_have_count(0)
        assert requests[count:] == ['load'], (mode, requests[count:])
        assert state == original
        print('PASS cancelled preflight ignores late reply', mode, width, actor, flush=True)

    # Local draft survives an invalid read; a valid retry adds only the reviewed row.
    start()
    action, _ = open_review('bulk')
    act(action)
    expect(page.locator('[data-act=save]')).to_be_visible()
    action, _ = open_review('profiles')
    faults.append(partial)
    act(action)
    expect(page.locator('#modalmsg')).to_contain_text('saved draft')
    expect(button(action)).to_be_enabled()
    act(action)
    expect(page.locator('#pop')).to_be_hidden()
    expect(page.locator('[data-act=save]')).to_be_visible()
    act('edit', 'fixture-6')
    expect(page.locator('[name=city]')).to_have_value('Proposed city')
    act('back')
    act('edit', 'fixture-7')
    expect(page.locator('[name=bio]')).to_have_value('Proposed bio')
    act('back')
    assert state == original
    print('PASS valid retry retains earlier local edit; no server mutation', width, actor, flush=True)

    # Cross-owner read cannot approve a review on the wrong workspace.
    start()
    action, _ = open_review('bulk')
    faults.append(wrong)
    act(action)
    expect(page.locator('#dlgtitle')).to_have_text('Your owner session changed')
    expect(page.locator('[data-act=save]')).to_have_count(0)
    assert state == original
    assert not faults and not pending and not errors, (faults, pending, errors)
    print('PASS wrong owner preflight blocked', width, actor, flush=True)
    ctx.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for width, actor in ((320, 'Dene'), (390, 'Joel'), (768, 'Dene'), (1440, 'Joel')):
                exercise(browser, width, actor)
        finally:
            browser.close()

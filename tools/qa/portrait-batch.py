"""Synthetic offline Chrome checks of the actual private portrait batch workflow."""
import base64
import copy
import hashlib
import io
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from PIL import Image
from playwright.sync_api import expect, sync_playwright

ROOT = Path('dist').resolve()
BASE = 'https://showdown.test/admin/'

def image_file(name, colour):
    out = io.BytesIO()
    Image.new('RGB', (84, 56), colour).save(out, format='PNG')
    return dict(name=name, mimeType='image/png', buffer=out.getvalue())

def exercise(browser, width, actor, fail=False):
    artists = [dict(
        id=f'fixture-{i}', name=f'Synthetic {i:02}', owner=actor if i % 2 == 0 else ('Joel' if actor == 'Dene' else 'Dene'),
        nameOK=True, profileOK=True, photoOK=False, photo='', credit='', city='Fixture city',
        bio='Existing bio', genres='Fixture sound', notes='Existing note',
        instagram=f'https://www.instagram.com/fixture_{i}/', soundcloud='',
        locked=i == 0, **({'round': 1, 'start': 425, 'end': 435} if i == 0 else {})
    ) for i in range(25)]
    artists[1].update(photo='b'*64, credit='Existing credit', photoOK=True)
    artists[3]['credit'] = 'Credit awaiting photo'
    published = dict(schema=1, event='melbourne-2027', notice='', stage='lineup', revision=4, publishedAt='2026-12-29T00:00:00Z',
                     artists=[dict(id=a['id'], name=a['name'], instagram=a['instagram']) for a in artists])
    published['artists'][7]['photo'] = '/api/portrait/synthetic-existing'
    state = dict(actor=actor, version=8, initialRevision=1, draft=dict(artists=copy.deepcopy(artists), notice='',
                 length=10, change=2, reset=5, welcome=10, awards=10),
                 published=copy.deepcopy(published), invites=[
                    dict(artist='fixture-2', expires=9999999999999),
                    dict(artist='fixture-4', suggestion=dict(name='Reply'), expires=9999999999999)
                 ], history=[])
    before = copy.deepcopy(state)
    requests, errors, uploads = [], [], {}
    protected = set([1, 2, 3, 4, 7])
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
            if action == 'upload':
                jpeg = payload['jpeg']
                picture = base64.b64decode(jpeg)
                with Image.open(io.BytesIO(picture)) as im:
                    assert im.format == 'JPEG' and im.size == (56, 56)
                id = hashlib.sha256(jpeg.encode()).hexdigest()
                if fail and requests.count('upload') == 2:
                    return route.fulfill(status=503, json={'error':'Synthetic upload outage'})
                uploads[id] = jpeg
                return route.fulfill(json=dict(id=id))
            if action == 'save':
                if payload['version'] != state['version']:
                    return route.fulfill(status=409, json={'error':'Synthetic version conflict'})
                state['version'] += 1
                state['draft'] = payload['draft']
            elif action == 'photo':
                return route.fulfill(json={'jpeg':uploads[payload['id']]})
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
    def button(action, val=None):
        return page.locator(f'[data-act="{action}"]' + (f'[data-val="{val}"]' if val else '') + ':visible').first
    def open_picker():
        button('portraitBatch').click()
        expect(page.locator('#portraitFiles')).to_be_focused()
    def preview(files):
        page.locator('#portraitFiles').set_input_files(files)
        button('previewPortraitBatch').click()
    def close():
        button('close').click()
        expect(page.locator('#pop')).not_to_be_visible()
        expect(button('portraitBatch')).to_be_focused()

    open_picker()
    if not fail:
        # Reject ambiguous/invalid filenames, repeat artists and same image for two artists.
        preview([image_file('unmatched.png', 'red')])
        expect(page.locator('#modalmsg')).to_contain_text('Cannot match')
        assert requests == ['load']
        preview([image_file('fixture-0.png', 'red'), image_file('Synthetic 00.png', 'blue')])
        expect(page.locator('#modalmsg')).to_contain_text('one image for Synthetic 00')
        preview([image_file('fixture-0.png', 'red'), image_file('fixture-5.png', 'red')])
        expect(page.locator('#modalmsg')).to_contain_text('repeated')
        preview([dict(name='fixture-0.png',mimeType='image/png',buffer=b'bad-image')])
        expect(page.locator('#modalmsg')).to_contain_text('Could not prepare')
        assert requests == ['load'] and state == before

    files = [image_file('fixture-0.png','red'), image_file('Synthetic 05.png','blue'),
             image_file('fixture-6.png','yellow')]
    files += [image_file(f'fixture-{i}.png','green') for i in sorted(protected)]
    preview(files)
    expect(page.locator('#dlgtitle')).to_have_text('Review portrait matches')
    expect(page.locator('#dlgtitle')).to_be_focused()
    expect(page.locator('#pop [data-portrait-choice]')).to_have_count(3)
    expect(page.locator('#pop')).to_contain_text('Already has a portrait')
    expect(page.locator('#pop')).to_contain_text('Has an image credit to review')
    expect(page.locator('#pop')).to_contain_text('Has a published portrait to review')
    expect(page.locator('#pop')).to_contain_text('Has an open artist review or reply')
    assert page.evaluate("document.querySelector('#pop').scrollWidth <= document.querySelector('#pop').clientWidth + 1")
    assert not page.evaluate("document.documentElement.scrollWidth > innerWidth+1")
    assert requests == ['load'] and state == before
    assert len(page.locator('#pop img').all()) == 3
    page.locator('[data-portrait-choice][value="fixture-6"]').uncheck()
    button('applyPortraitBatch').click()
    expect(page.locator('#dlgtitle')).to_have_text('Private portrait upload result')
    expect(page.locator('#pop')).to_contain_text(('1 portrait' if fail else '2 portraits')+' added to this tab.')
    if fail:
        expect(page.locator('#pop')).to_contain_text('Synthetic upload outage')
        expect(page.locator('#pop')).to_contain_text('Not uploaded')
        expect(page.locator('#pop')).to_contain_text('Synthetic 05')
    assert requests == ['load','load','upload','upload']
    assert state == before  # uploaded files are private and separate from the saved draft.
    close()
    expect(button('save')).to_be_visible()

    if fail:
        # Retry must protect a locally added portrait. A newer owner save blocks upload preflight.
        open_picker()
        preview(files[:2])
        expect(page.locator('#pop [data-portrait-choice]')).to_have_count(1)
        expect(page.locator('#pop')).to_contain_text('Already has a portrait')
        state['version'] += 1
        state['draft']['artists'][7]['bio'] = 'Newest owner edit'
        button('applyPortraitBatch').click()
        expect(page.locator('#pop')).to_contain_text('Another owner changed the saved draft')
        expect(page.locator('#pop')).to_contain_text('0 portraits added')
        assert requests.count('upload') == 2
        close()
        expect(button('save')).to_be_visible()
        button('save').click()
        expect(page.locator('#dlgtitle')).to_have_text('Draft changed')
        assert state['draft']['artists'][7]['bio'] == 'Newest owner edit'
        assert state['published'] == published
        assert state['draft']['artists'][0]['photo'] == ''
    else:
        button('edit','fixture-0').click()
        expect(page.locator('#portraitSample')).to_be_visible()
        expect(page.locator('[name=profileOK]')).not_to_be_checked()
        expect(page.locator('[name=photoOK]')).not_to_be_checked()
        expect(page.locator('[name=nameOK]')).to_be_checked()
        button('back').click()
        button('save').click()
        expect(button('refresh')).to_be_visible()
        assert requests == ['load','load','upload','upload','save']
        assert state['version'] == 9 and state['published'] == published
        for a, original in zip(state['draft']['artists'], artists):
            for key, value in original.items():
                if original['id'] in ['fixture-0','fixture-5'] and key == 'photo':
                    assert a[key] in uploads
                elif original['id'] in ['fixture-0','fixture-5'] and key in ['photoOK','profileOK']:
                    assert a[key] is False
                else:
                    assert a.get(key) == value, (a['id'], key)
        assert state['draft']['artists'][0]['locked'] and state['draft']['artists'][0]['start'] == 425
    assert state['published'] == published and 'publish' not in requests
    assert not errors, errors
    context.close()
    print(f'PASS {width}px {actor}: '+('partial upload, retry protection, stale preflight and save conflict' if fail else 'matching, preview, protected edits, explicit save, unchanged release'))

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    try:
        for width, actor in [(320,'Dene'),(390,'Joel'),(768,'Dene'),(1440,'Joel')]:
            exercise(browser,width,actor)
        exercise(browser,390,'Dene',True)
    finally:
        browser.close()

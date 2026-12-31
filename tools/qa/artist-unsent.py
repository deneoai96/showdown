"""Private artist form regression with synthetic material and no live requests."""
import copy
import json
import os
import struct
import zlib
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path('dist').resolve()
BASE = 'https://showdown.test/admin/'
TOKEN = 'a' * 64
PROFILE = dict(name='Synthetic artist', bio='Original synthetic bio', city='Fixture city',
               genres='Fixture sound', listen='', instagram='https://www.instagram.com/fixture_artist/',
               soundcloud='', spotify='', website='', credit='', photo='')


def png():
    def chunk(kind, data):
        return (struct.pack('>I', len(data)) + kind + data +
                struct.pack('>I', zlib.crc32(kind + data)))
    return (b'\x89PNG\r\n\x1a\n' +
            chunk(b'IHDR', struct.pack('>IIBBBBB', 16, 16, 8, 2, 0, 0, 0)) +
            chunk(b'IDAT', zlib.compress((b'\0' + b'\x50\x80\xb0' * 16) * 16)) +
            chunk(b'IEND', b''))


def exercise(browser, width):
    context = browser.new_context(viewport={'width': width, 'height': 850},
                                  reduced_motion='reduce', service_workers='block')
    page = context.new_page()
    page.set_default_timeout(5000)
    errors, actions, submitted = [], [], []
    fixture = copy.deepcopy(PROFILE)
    page.on('pageerror', lambda e: errors.append(str(e)))

    def intercept(route):
        req = route.request
        u = urlsplit(req.url)
        if u.hostname != 'showdown.test':
            errors.append('Unexpected host')
            return route.abort()
        if u.path == '/api/backstage':
            assert req.method == 'POST'
            data = json.loads(req.post_data)
            action = data['action']
            actions.append(action)
            assert data['token'] == TOKEN
            if action == 'artistRead':
                return route.fulfill(json={'profile': fixture, 'jpeg': ''})
            assert action == 'artistSubmit'
            submitted.append(data)
            if len(submitted) == 1:
                return route.fulfill(status=503, json={'error': 'Synthetic temporary failure'})
            if len(submitted) == 2:
                # An unexpected success-shaped response cannot acknowledge receipt.
                return route.fulfill(status=200, json={})
            return route.fulfill(json={'ok': True})
        assert req.method == 'GET'
        path = (ROOT / u.path.lstrip('/')).resolve()
        if path.is_dir():
            path /= 'index.html'
        assert path.is_relative_to(ROOT)
        return route.fulfill(path=path)

    context.route('**/*', intercept)
    page.goto(BASE + '#review=' + TOKEN)
    expect(page.locator('#profile')).to_be_visible()
    bio = page.locator('[name=bio]')
    website = page.locator('[name=website]')
    approve = page.locator('[name=approve]')
    submit = page.locator('[data-act=submitArtist]')
    status = page.locator('#artistDraftStatus')

    def guarded():
        return page.evaluate("!window.dispatchEvent(new Event('beforeunload',{cancelable:true}))")

    assert page.url == BASE
    assert not guarded(), 'An untouched review should not warn'
    bio.fill('Updated synthetic bio')
    assert guarded(), 'An unsent bio must be protected from accidental departure'
    expect(status).to_contain_text('only in this tab')
    bio.fill(PROFILE['bio'])
    assert not guarded(), 'Undoing all edits should remove the warning'
    website.fill('not a valid URL')
    assert guarded(), 'Invalid unsent values still matter'
    website.fill('')
    assert not guarded()
    approve.check()
    assert guarded(), 'Unsent approval is also local work'
    approve.uncheck()
    assert not guarded()

    page.locator('#file').set_input_files({'name': 'fixture.png',
                                           'mimeType': 'image/png', 'buffer': png()})
    expect(page.locator('#portraitNote')).to_contain_text('New photo')
    assert guarded(), 'A selected unsent photo must be protected'
    page.locator('[data-act=clearPhoto]').click()
    assert not guarded(), 'Removing the only local change clears the warning'
    page.locator('#file').set_input_files({'name': 'fixture.png',
                                           'mimeType': 'image/png', 'buffer': png()})
    expect(page.locator('#portraitNote')).to_contain_text('New photo')
    approve.check()
    bio.fill('Verified synthetic replacement bio')
    expect(approve).not_to_be_checked()
    submit.click()
    expect(page.locator('#alert')).to_contain_text('Confirm the current details')
    assert actions == ['artistRead']
    approve.check()

    submit.click()
    expect(page.locator('#alert')).to_contain_text('Synthetic temporary failure')
    expect(bio).to_have_value('Verified synthetic replacement bio')
    expect(page.locator('#portraitNote')).to_contain_text('New photo')
    assert guarded()
    submit.click()
    expect(page.locator('#alert')).to_contain_text('Could not confirm receipt')
    expect(bio).to_have_value('Verified synthetic replacement bio')
    expect(approve).to_be_checked()
    assert guarded()
    submit.click()
    expect(page.get_by_role('heading', name='Details received')).to_be_visible()
    assert not guarded(), 'Only acknowledged submission clears local protection'
    assert len(submitted) == 3 and all(x == submitted[0] for x in submitted)
    assert submitted[0]['approve'] is True
    assert submitted[0]['profile']['bio'] == 'Verified synthetic replacement bio'
    assert submitted[0]['jpeg'].startswith('/9j/')
    assert fixture == PROFILE and not errors
    assert page.evaluate('localStorage.length === 0 && sessionStorage.length === 0')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    context.close()
    print(f'PASS {width}px: unsent edits, undo, photo, approval, failed/malformed response, receipt, no storage')


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    try:
        for width in (320, 390, 768, 1440):
            exercise(browser, width)
    finally:
        browser.close()

"""Publisher portrait traffic, retry and owner isolation with intercepted synthetic API."""
import base64
import copy
import io
import hashlib
import json
import os
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit

from PIL import Image
from playwright.sync_api import Error, expect, sync_playwright

ROOT = Path('dist').resolve()
BASE = 'https://showdown.test/admin/'


def jpeg(colour):
    buf = io.BytesIO()
    Image.new('RGB', (48, 48), colour).save(buf, format='JPEG')
    return base64.b64encode(buf.getvalue()).decode('ascii')


def exercise(browser, width, actor, touch):
    other = 'Joel' if actor == 'Dene' else 'Dene'
    images = [jpeg((i*9, 100, 180)) for i in range(25)]
    # Exact hash of bytes that are not a decodable JPEG: format alone is not enough.
    images[8] = '/9j/AAAA'
    artists = [dict(id=f'fixture-{i}', name=f'Synthetic {i:02}', city='Fixture city',
                    genres='Fixture genre', owner=actor, nameOK=True, profileOK=True,
                    photoOK=True, photo=hashlib.sha256(images[i].encode()).hexdigest(), notes='', credit='', bio='',
                    listen='', instagram='', soundcloud='', spotify='', website='',
                    round=None, start=None, end=None, locked=False)
               for i in range(25)]
    fixture = dict(actor=actor, version=2, initialRevision=1,
                   draft=dict(artists=artists, notice='', length=10, change=2,
                              reset=5, welcome=10, awards=10),
                   published=dict(schema=1, event='melbourne-2027', notice='', stage='lineup',
                                  revision=7, publishedAt='2026-12-29T00:00:00Z',
                                  artists=[dict(id=a['id'], name=a['name'],
                                                photo='https://showdownaus.com/api/portrait?id='+a['photo'])
                                           for a in artists]),
                   invites=[], history=[])
    original = copy.deepcopy(fixture)
    current = actor
    wrong = jpeg('red')
    held, reads, actions, errors = {}, [], [], []
    context = browser.new_context(viewport=dict(width=width, height=820), has_touch=touch,
                                  is_mobile=touch, reduced_motion='reduce', service_workers='block')
    page = context.new_page()
    page.set_default_timeout(5000)
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('dialog', lambda dialog: dialog.accept())

    def intercept(route):
        req = route.request
        url = urlsplit(req.url)
        if url.hostname != 'showdown.test':
            errors.append('Unexpected host: ' + url.hostname)
            return route.abort()
        if url.path == '/api/backstage':
            payload = json.loads(req.post_data)
            action = payload['action']
            actions.append(action)
            if action == 'load':
                if payload.get('expectedOwner', current) != current:
                    return route.fulfill(status=409, json=dict(error='Owner changed.', code='OWNER_CHANGED'))
                return route.fulfill(json={**fixture, 'actor': current})
            assert action == 'photo', payload
            assert payload['expectedOwner'] == current, payload
            key = current, payload['id']
            reads.append(key)
            held.setdefault(key, []).append(route)
            return
        assert req.method == 'GET'
        file = (ROOT / url.path.lstrip('/')).resolve()
        if file.is_dir():
            file /= 'index.html'
        assert file.is_relative_to(ROOT)
        return route.fulfill(path=file)

    context.route('**/*', intercept)

    def key(i, owner=None):
        return owner or actor, artists[i]['photo']

    def finish(i, result=None, *, owner=None, fail=False):
        route = held[key(i, owner)].pop(0)
        if fail:
            route.fulfill(status=503, json={'error': 'Synthetic temporary failure'})
        else:
            route.fulfill(json={'jpeg': images[i] if result is None else result})

    def wait_count(n):
        for _ in range(60):
            if len(reads) >= n:
                break
            page.wait_for_timeout(50)
        assert len(reads) == n, (n, reads)

    def go(view):
        page.locator(f'nav [data-val={view}]').click()

    def card(i):
        return page.locator('#releaseList details').nth(i)

    def picture(i):
        return card(i).locator('img[data-picture]')

    def open_card(i):
        summary = card(i).locator('summary')
        if touch:
            summary.tap()
        else:
            summary.focus()
            summary.press('Enter')
        expect(card(i)).to_have_attribute('open', '')

    def close_card(i):
        card(i).locator('summary').click()
        assert not card(i).evaluate('el => el.open')

    def decoded(img, data):
        expect(img).to_have_attribute('src', 'data:image/jpeg;base64,'+data)
        img.evaluate('img => img.decode()')
        assert img.evaluate('img => img.naturalWidth') == 48

    try:
        page.goto(BASE)
        go('publish')
        expect(page.locator('#releaseList details')).to_have_count(25)
        page.wait_for_timeout(350)
        initial = len(reads)
        page.locator('[name=notice]').press_sequentially('Hello', delay=35)
        page.wait_for_timeout(400)
        print(f'MEASURE {width} {actor}: collapsed initial {initial}; after five characters {len(reads)}', flush=True)
        assert initial == 0 and not reads, 'Collapsed cards issued portrait reads'
        for i in range(6):
            open_card(i)
        wait_count(4)
        assert Counter(reads) == Counter(key(i) for i in range(4))
        # While four requests stall, editing the announcement must retain open cards
        # and their actual nodes, and never amplify the pending portrait reads.
        picture(0).evaluate('img => img._testIdentity = true')
        page.locator('[name=notice]').press_sequentially('World', delay=35)
        page.wait_for_timeout(350)
        expect(page.locator('#releaseList details[open]')).to_have_count(6)
        assert picture(0).evaluate('img => img._testIdentity')
        assert len(reads) == 4, reads
        close_card(4)
        close_card(5)
        finish(0)
        finish(1, fail=True)
        finish(2, '/9j/AAAA')
        finish(3, wrong)
        decoded(picture(0), images[0])
        retry3 = card(3).get_by_role('button', name='Retry Approved portrait')
        try:
            expect(retry3).to_be_visible()
        except AssertionError:
            print('WRONG PUBLISH PREVIEW',width,actor,picture(3).get_attribute('src') == 'data:image/jpeg;base64,'+wrong,flush=True)
            raise
        assert picture(3).get_attribute('src') is None
        page.wait_for_timeout(350)
        assert len(reads) == 4, 'Closed queued portraits must not be fetched'
        retry1 = card(1).get_by_role('button', name='Retry Approved portrait')
        retry2 = card(2).get_by_role('button', name='Retry Approved portrait')
        expect(retry1).to_be_visible()
        expect(retry2).to_be_visible()
        assert picture(1).get_attribute('src') is None
        assert picture(2).get_attribute('src') is None
        page.locator('[name=notice]').fill('Updated fixture')
        page.wait_for_timeout(250)
        assert len(reads) == 4, 'Failure must not cause automatic retry on unrelated edit'
        retry1.focus()
        retry1.press('Enter')
        wait_count(5)
        finish(1)
        decoded(picture(1), images[1])
        expect(retry1).not_to_be_visible()
        expect(picture(1)).to_be_focused()
        retry2.click()
        wait_count(6)
        finish(2)
        decoded(picture(2), images[2])
        # A wrong image must not poison the cache shared with the artist editor.
        go('artists')
        page.locator('#roster [data-val='+artists[3]['id']+']').click()
        wait_count(7)
        finish(3)
        decoded(page.locator('#portraitSample'), images[3])
        page.locator('[data-act=back]').click()
        go('publish')
        open_card(3)
        decoded(picture(3), images[3])
        open_card(0)
        close_card(0)
        open_card(0)
        decoded(picture(0), images[0])
        assert len(reads) == 7

        # Navigate while a read is pending; opening the same card in the editor
        # joins that read and displays only the currently selected portrait.
        open_card(6)
        wait_count(8)
        go('artists')
        page.locator(f'#roster [data-val="{artists[6]["id"]}"]').click()
        expect(page.locator('#portraitNote')).to_contain_text('Loading portrait')
        assert len(reads) == 8
        finish(6)
        decoded(page.locator('#portraitSample'), images[6])
        page.locator('[data-act=back]').click()
        go('publish')
        open_card(0)
        decoded(picture(0), images[0])
        assert len(reads) == 8

        # Reconcile an owner change explicitly through the standard load flow.
        # One cached portrait and one pending read both belong to the old owner.
        open_card(7)
        wait_count(9)
        current = other
        page.locator('[data-act=discard]').click()
        expect(page.locator('#dlgtitle')).to_have_text('Your owner session changed')
        page.locator('[data-act=reload]').click()
        expect(page.locator('.end b').last if width > 840 else page.locator('.mobile button')).to_contain_text(other)
        expect(page.locator('#releaseList details')).to_have_count(25)
        # An old response may be aborted by the new session. Either way it must
        # never fill the new view or populate the new owner's cache.
        try:
            finish(7, owner=actor)
        except Error:
            pass
        open_card(7)
        open_card(0)
        wait_count(11)
        assert reads[-2:] == [key(7, other), key(0, other)], reads
        finish(7, owner=other)
        finish(0, owner=other)
        decoded(picture(7), images[7])
        decoded(picture(0), images[0])
        open_card(8)
        wait_count(12)
        finish(8, owner=other)
        expect(card(8).get_by_role('button', name='Retry Approved portrait')).to_be_visible()
        assert picture(8).get_attribute('src') is None
        assert fixture == original and set(actions) == {'load', 'photo'} and not errors, (actions, errors)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
        print(f'PASS {width} {actor}: 0 collapsed reads, max four concurrent, no edit amplification, retries, coalesced editor read, owner isolation; 12 explicit reads; wrong valid image and exact-hash undecodable JPEG rejected without cache poisoning')
    finally:
        context.close()


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    try:
        for width, actor, touch in [(320, 'Dene', True), (390, 'Joel', True), (768, 'Dene', False), (1440, 'Joel', False)]:
            exercise(browser, width, actor, touch)
    finally:
        browser.close()

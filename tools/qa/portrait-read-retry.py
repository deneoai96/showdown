"""Portrait preview recovery against disposable local Backstage only."""
import os
import socket
import subprocess
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright


def exercise(browser, site, width, owner):
    page = browser.new_page(viewport={'width': width, 'height': 860},
                            service_workers='block', reduced_motion='reduce', has_touch=width<=390)
    page.set_default_timeout(5000)
    errors, reads, writes, held = [], [], [], []
    page.on('pageerror', lambda error: errors.append(str(error)))

    def post(action, **values):
        r = page.request.post(site + '/api/backstage', headers={'Origin': site},
                              data={'action': action, **values})
        assert r.status == 200, (action, r.status)
        return r.json()

    def act(key, value=None):
        selector = f'[data-act="{key}"]' + (f'[data-val="{value}"]' if value is not None else '')
        page.locator(selector + ':visible').first.click()

    def jpeg(colour):
        return page.evaluate("""colour => {
            const c=document.createElement('canvas');c.width=c.height=48;
            const ctx=c.getContext('2d');ctx.fillStyle=colour;
            ctx.fillRect(0,0,48,48);return c.toDataURL('image/jpeg').split(',')[1];
        }""", colour)

    page.goto(site + '/admin/')
    page.fill('[name=email]', owner+'@example.invalid')
    page.click('#access [type=submit]')
    page.wait_for_selector('[name=code]')
    page.click('#access [type=submit]')
    page.wait_for_selector('.hero')
    initial = post('load')
    assert initial['actor'].lower() == owner
    guest = page.request.get(site + '/api/lineup').body()
    a, b = initial['draft']['artists'][:2]
    first, second = jpeg('red'), jpeg('blue')
    a.update(name='Fixture first', photo=post('upload', jpeg=first)['id'], credit='Fixture credit',
             profileOK=True, photoOK=True)
    b.update(name='Fixture second', photo=post('upload', jpeg=second)['id'], credit='Fixture second credit',
             profileOK=True, photoOK=True)
    saved = post('save', version=initial['version'], draft=initial['draft'])
    act('refresh')
    expect(page.locator('[data-act=refresh]')).to_be_enabled()

    def intercept(route):
        if route.request.url != site + '/api/backstage':
            return route.continue_() if urlsplit(route.request.url).netloc == urlsplit(site).netloc else route.abort()
        data = route.request.post_data_json
        if data['action'] == 'photo':
            assert data['expectedOwner'].lower() == owner
            reads.append(data['id'])
            if data['id'] == a['photo']:
                n = reads.count(a['photo'])
                if n == 1:
                    return route.fulfill(status=503, json={'error': 'Fixture temporary failure'})
                if n == 2:
                    return route.fulfill(json={'jpeg': ''})
                if n == 3:
                    return route.fulfill(json={'jpeg': '/9j/AAAA'})
                if n == 4:
                    # A real, decoded JPEG belonging to the other synthetic artist.
                    return route.fulfill(json={'jpeg': second})
            if data['id'] == b['photo']:
                held.append(route)
                return
        elif data['action'] != 'load':
            writes.append(data['action'])
        route.continue_()

    page.route('**/*', intercept)
    act('go', 'artists')
    act('edit', a['id'])
    note = page.locator('#portraitNote')
    retry = page.get_by_role('button', name='Retry portrait')
    expect(note).to_contain_text('still attached')
    expect(retry).to_be_enabled()
    expect(page.locator('[name=photoOK]')).to_be_checked()
    expect(page.locator('#portraitSample')).to_be_hidden()
    page.fill('[name=city]', 'Fixture edited city')
    retry.click()
    expect(note).to_contain_text('still attached')
    expect(retry).to_be_enabled()
    assert len(reads) == 2
    retry.click()
    expect(note).to_contain_text('still attached')
    expect(retry).to_be_enabled()
    assert len(reads) == 3
    retry.focus()
    retry.press('Enter')
    try:
        expect(note).to_contain_text('still attached')
    except AssertionError:
        print('WRONG PORTRAIT DISPLAYED',owner,width,page.locator('#portraitSample').get_attribute('src') == 'data:image/jpeg;base64,'+second,flush=True)
        raise
    expect(retry).to_be_enabled()
    expect(page.locator('#portraitSample')).to_be_hidden()
    expect(retry).to_be_focused()
    assert len(reads) == 4
    assert post('load') == saved
    retry.click()
    expect(note).to_have_text('Current portrait')
    expect(page.locator('#portraitSample')).to_have_attribute('src', 'data:image/jpeg;base64,'+first)
    expect(retry).to_be_hidden()
    expect(page.locator('[name=city]')).to_have_value('Fixture edited city')
    expect(page.locator('[name=credit]')).to_have_value('Fixture credit')
    act('apply')
    assert writes == []
    # A read in progress must not lock the editor or later resurrect a deleted photo.
    act('edit', b['id'])
    expect(note).to_contain_text('Loading portrait')
    for _ in range(40):
        if held:
            break
        page.wait_for_timeout(50)
    assert held
    act('back')
    act('edit', a['id'])
    held.pop().continue_()
    page.wait_for_timeout(250)
    expect(page.locator('#portraitSample')).to_have_attribute('src', 'data:image/jpeg;base64,'+first)
    act('back')
    act('edit', b['id'])
    expect(note).to_contain_text('Loading portrait')
    for _ in range(40):
        if held:
            break
        page.wait_for_timeout(50)
    assert held
    act('clearPhoto')
    expect(note).to_contain_text('No portrait selected')
    held.pop().continue_()
    page.wait_for_timeout(250)
    expect(page.locator('#portraitSample')).to_be_hidden()
    expect(note).to_contain_text('No portrait selected')
    expect(page.locator('[name=photoOK]')).not_to_be_checked()
    act('apply')
    act('edit', a['id'])
    expect(page.locator('#portraitSample')).to_have_attribute('src', 'data:image/jpeg;base64,'+first)
    expect(page.locator('[name=city]')).to_have_value('Fixture edited city')
    assert reads.count(a['photo']) == 5 and not writes
    assert page.request.get(site + '/api/lineup').body() == guest
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    assert not errors
    assert post('load') == saved
    page.close()
    print(f'PASS {width}px {owner}: failed, malformed and wrong-image reads, retry, unchanged edits, cached preview, stale response ignored, no writes')


if __name__ == '__main__':
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        port = str(s.getsockname()[1])
    site = 'http://127.0.0.1:' + port
    server = subprocess.Popen(['node', 'tools/rehearse.mjs'], stdout=subprocess.PIPE,
                              env={**os.environ, 'PORT': port})
    try:
        assert site in server.stdout.readline().decode()
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
            try:
                for width, owner in [(320,'dene'),(390,'joel'),(768,'dene'),(1440,'joel')]:
                    exercise(browser, site, width, owner)
            finally:
                browser.close()
    finally:
        server.terminate()
        server.wait(timeout=10)

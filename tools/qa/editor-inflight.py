"""Synthetic slow requests and image preparation; no production access."""
import base64
import os
import socket
import subprocess
from playwright.sync_api import expect, sync_playwright


def verify(browser, site):
    errors = []
    held = {}
    delay = {}
    requests = []

    def page(label, width):
        p = browser.new_page(viewport={'width': width, 'height': 860},
                             reduced_motion='reduce', service_workers='block')
        p.set_default_timeout(7000)
        p.on('pageerror', lambda exc: errors.append(str(exc)))
        def route(r):
            if not r.request.url.startswith(site + '/'):
                return r.abort()
            if r.request.url == site + '/api/backstage':
                action = r.request.post_data_json['action']
                requests.append((label, action))
                if delay.get(label) == action:
                    assert label not in held
                    held[label] = r
                    return
            r.continue_()
        p.route('**/*', route)
        p.add_init_script("""(() => {
            const decode=window.createImageBitmap.bind(window);
            window.createImageBitmap=async (...args)=>{
                if(window.pauseFixtureImage){
                    window.fixtureImageWaiting=true;
                    await new Promise(resolve=>window.releaseFixtureImage=resolve);
                    window.pauseFixtureImage=false;
                }
                return decode(...args);
            };
        })()""")
        return p

    def act(p, key, value=None):
        selector = f'[data-act="{key}"]' + (f'[data-val="{value}"]' if value is not None else '')
        p.locator(selector + ':visible').first.click()

    def login(p, owner):
        p.goto(site + '/admin/')
        p.fill('[name=email]', owner+'@example.invalid')
        p.click('#access [type=submit]')
        p.wait_for_selector('[name=code]')
        p.click('#access [type=submit]')
        p.wait_for_selector('.hero')

    def load(p):
        r = p.request.post(site + '/api/backstage', headers={'Origin': site}, data={'action': 'load'})
        assert r.status == 200
        return r.json()

    def start(p, label, action, button):
        delay[label] = action
        with p.expect_request(lambda r: r.url == site+'/api/backstage' and r.post_data_json['action'] == action):
            act(p, button)
        # Pump Playwright events until the request route has been intercepted.
        for _ in range(40):
            if label in held:
                break
            p.wait_for_timeout(50)
        assert label in held, (label, action)

    def release(label, fail=False):
        delay.pop(label)
        route = held.pop(label)
        if fail:
            route.fulfill(status=503, json={'error': 'Synthetic connection failure'})
        else:
            route.continue_()

    def cannot_edit(p, selector):
        field = p.locator(selector)
        before = field.input_value()
        # This is a focus/keyboard attempt, not a direct DOM value mutation.
        field.evaluate('el => el.focus()')
        p.keyboard.type('LATE EDIT')
        assert field.input_value() == before, 'Late input accepted before a draft-replacing response'
        assert p.evaluate('document.querySelector("#profile").inert')
        expect(p.locator('#editorOperation')).to_be_visible()

    dene, joel = page('dene', 390), page('joel', 1440)
    login(dene, 'dene')
    login(joel, 'joel')
    initial = load(joel)
    a, b = initial['draft']['artists'][:2]
    guest_before = dene.request.get(site+'/api/lineup').body()
    poster_before = dene.request.get(site+'/lineup.json').body()
    act(dene, 'go', 'artists')
    act(dene, 'edit', a['id'])
    start(dene, 'dene', 'invite', 'invite')
    cannot_edit(dene, '[name=city]')
    release('dene')
    link = dene.locator('#privateLink').input_value()
    assert link.startswith(site+'/admin/#review=')
    act(dene, 'close')
    version = load(joel)['version']
    assert version == initial['version']+1
    assert load(joel)['draft'] == initial['draft']
    expect(dene.locator('#editorOperation')).to_be_hidden()

    artist = page('artist', 320)
    artist.goto(link)
    artist.fill('[name=bio]', 'Artist fixture bio')
    artist.check('[name=approve]')
    start(artist, 'artist', 'artistSubmit', 'submitArtist')
    cannot_edit(artist, '[name=bio]')
    artist.locator('[name=approve]').evaluate('el => el.focus()')
    artist.keyboard.press('Space')
    expect(artist.locator('[name=approve]')).to_be_checked()
    release('artist', fail=True)
    expect(artist.locator('#alert')).to_contain_text('Synthetic connection failure')
    expect(artist.locator('#editorOperation')).to_be_hidden()
    expect(artist.locator('[name=bio]')).to_have_value('Artist fixture bio')
    assert load(joel)['version'] == version
    artist.fill('[name=bio]', 'Artist fixture final bio')
    expect(artist.locator('[name=approve]')).not_to_be_checked()
    artist.check('[name=approve]')
    start(artist, 'artist', 'artistSubmit', 'submitArtist')
    cannot_edit(artist, '[name=bio]')
    release('artist')
    expect(artist.get_by_text('Details received', exact=True)).to_be_visible()
    pending = load(joel)
    assert pending['invites'][0]['suggestion']['bio'] == 'Artist fixture final bio'

    # Refresh replaces the clean editor. It must not accept late input.
    start(dene, 'dene', 'load', 'refresh')
    cannot_edit(dene, '[name=city]')
    release('dene')
    expect(dene.locator('#roster')).to_be_visible()
    act(dene, 'edit', b['id'])
    png = dene.evaluate("""() => {const c=document.createElement('canvas');c.width=c.height=64;
        const x=c.getContext('2d');x.fillStyle='#777';x.fillRect(0,0,64,64);
        return c.toDataURL('image/png').split(',')[1]}""")
    dene.evaluate('window.pauseFixtureImage=true')
    dene.set_input_files('#file', {'name':'fixture.png','mimeType':'image/png','buffer':base64.b64decode(png)})
    dene.wait_for_function('window.fixtureImageWaiting')
    count = len(requests)
    for action,value in [('refresh',None),('back',None),('go','home'),('invite',None),('logout',None)]:
        act(dene, action, value)
        expect(dene.locator('#alert')).to_contain_text('Wait for the image to finish')
        expect(dene.locator('#reviewArtistTitle')).to_have_text(b['name'])
    assert len(requests) == count
    assert dene.evaluate("!window.dispatchEvent(new Event('beforeunload',{cancelable:true}))")
    dene.evaluate('window.releaseFixtureImage()')
    dene.wait_for_selector('#portraitSample:visible')
    dene.fill('[name=city]', 'Owner fixture city')
    dene.set_viewport_size({'width':768,'height':860})
    start(dene, 'dene', 'upload', 'apply')
    cannot_edit(dene, '[name=city]')
    release('dene', fail=True)
    expect(dene.locator('#alert')).to_contain_text('Synthetic connection failure')
    expect(dene.locator('#editorOperation')).to_be_hidden()
    expect(dene.locator('[name=city]')).to_have_value('Owner fixture city')
    expect(dene.locator('#portraitSample')).to_be_visible()
    assert load(joel)['version'] == pending['version']
    dene.set_viewport_size({'width':1440,'height':860})
    start(dene, 'dene', 'upload', 'apply')
    cannot_edit(dene, '[name=city]')
    release('dene')
    expect(dene.locator('#roster')).to_be_visible()
    assert load(joel)['draft'] == pending['draft']
    act(dene, 'save')
    expect(dene.locator('[data-act=refresh]')).to_be_visible()
    saved = load(joel)
    assert saved['draft']['artists'][1]['city'] == 'Owner fixture city'
    assert saved['draft']['artists'][1]['photo']
    assert not saved['draft']['artists'][1]['profileOK'] and not saved['draft']['artists'][1]['photoOK']
    assert saved['invites'] == pending['invites']
    assert dene.request.get(site+'/api/lineup').body() == guest_before
    assert dene.request.get(site+'/lineup.json').body() == poster_before
    assert not errors and not held, (errors, held)
    print('PASS slow invite, artist submit, refresh and portrait upload; failed requests unlock exact inputs; image preparation blocks navigation; explicit private save and unchanged feeds')


if __name__ == '__main__':
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = str(sock.getsockname()[1])
    site = 'http://127.0.0.1:' + port
    server = subprocess.Popen(['node','tools/rehearse.mjs'], stdout=subprocess.PIPE,
                              env={**os.environ, 'PORT':port})
    try:
        assert site+'/admin/' in server.stdout.readline().decode()
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
            try:
                verify(browser, site)
            finally:
                browser.close()
    finally:
        server.terminate()
        server.wait(timeout=10)

"""Private artist portrait integrity with real disposable review links."""
import hashlib
import os
import socket
import subprocess
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


def exercise(browser, site, width, owner):
    def new_page():
        page = browser.new_page(viewport={'width': width, 'height': 860},
                                has_touch=width <= 390, service_workers='block',
                                reduced_motion='reduce')
        page.set_default_timeout(6000)
        page.route('**/*', lambda route: route.continue_()
                   if urlsplit(route.request.url).netloc == urlsplit(site).netloc
                   else route.abort())
        return page

    desk, artist = new_page(), new_page()
    errors, reads, writes = [], [], []
    artist.on('pageerror', lambda e: errors.append(str(e)))

    def post(page, action, **data):
        response = page.request.post(site + '/api/backstage', headers={'Origin': site},
                                     data={'action': action, **data})
        assert response.status == 200, (action, response.status)
        return response.json()

    def jpeg(colour):
        return desk.evaluate("""colour => {
            const c=document.createElement('canvas');c.width=c.height=48;
            const x=c.getContext('2d');x.fillStyle=colour;
            x.fillRect(0,0,48,48);return c.toDataURL('image/jpeg').split(',')[1];
        }""", colour)

    desk.goto(site + '/admin/')
    desk.fill('[name=email]', owner + '@example.invalid')
    desk.click('#access [type=submit]')
    desk.wait_for_selector('[name=code]')
    desk.click('#access [type=submit]')
    desk.wait_for_selector('.hero')
    initial = post(desk, 'load')
    assert initial['actor'].lower() == owner
    guest = desk.request.get(site + '/api/lineup').body()
    a, b = initial['draft']['artists'][:2]
    first, second = jpeg('red'), jpeg('blue')
    own_id = post(desk, 'upload', jpeg=first)['id']
    other_id = post(desk, 'upload', jpeg=second)['id']
    assert own_id != other_id and own_id == hashlib.sha256(first.encode()).hexdigest()
    for fixture in (a, b):
        fixture.update({key: '' for key in ('instagram', 'soundcloud', 'spotify',
                                            'website', 'listen', 'genres', 'notes')})
    a.update(name='Synthetic portrait artist', city='Fixture city', bio='Original fixture bio',
             photo=own_id, credit='Fixture credit', notes='Private fixture note')
    b.update(name='Synthetic no portrait artist', photo='', credit='', photoOK=False)
    saved = post(desk, 'save', version=initial['version'], draft=initial['draft'])
    invite = post(desk, 'invite', artist=a['id'], version=saved['version'])
    token = invite['secret']
    baseline = post(desk, 'load')
    invalid = '/9j/AAAA'

    def intercept(route):
        req = route.request
        if req.url != site + '/api/backstage':
            return route.continue_() if urlsplit(req.url).netloc == urlsplit(site).netloc else route.abort()
        data = req.post_data_json
        assert data['token'] == token and token not in req.url
        if data['action'] != 'artistRead':
            writes.append(data['action'])
            return route.continue_()
        response = route.fetch()
        assert response.status == 200
        result = response.json()
        assert result['profile']['photo'] == own_id and result['jpeg'] == first
        assert 'notes' not in result['profile']
        reads.append(data['action'])
        n = len(reads)
        if n == 1:
            # A well-formed, decodable picture for a different fixture.
            result['jpeg'] = second
        elif n == 2:
            result['jpeg'] = ''
        elif n == 3:
            result['profile']['photo'] = 'not-an-id'
        elif n == 4:
            # Hash is correct for these bytes, but they are not a JPEG.
            result['profile']['photo'] = hashlib.sha256(invalid.encode()).hexdigest()
            result['jpeg'] = invalid
        elif n == 5:
            result['profile']['photo'] = ''
        return route.fulfill(json=result)

    artist.route('**/*', intercept)
    artist.goto(site + '/admin/#review=' + token)
    base = site + '/admin/'
    retry = artist.get_by_role('button', name='Try opening again')
    for n in range(1, 6):
        try:
            expect(retry).to_be_enabled()
        except AssertionError:
            print(f'UNVERIFIED ARTIST CARD: {owner} {width}px read {n}, form visible={artist.locator("#profile").count()}', flush=True)
            raise
        expect(artist.locator('#artistReadError')).to_be_focused()
        expect(artist.locator('#profile')).to_have_count(0)
        expect(artist.locator('#portraitSample')).to_have_count(0)
        assert len(reads) == n and not writes
        assert artist.url == base and token not in artist.content()
        assert post(desk, 'load') == baseline
        if n % 2:
            retry.focus()
            retry.press('Enter')
        elif width <= 390:
            retry.tap()
        else:
            retry.click()

    expect(artist.locator('#profile')).to_be_visible()
    expect(artist.locator('#artistCardTitle')).to_be_focused()
    expect(artist.locator('#portraitSample')).to_have_attribute('src', 'data:image/jpeg;base64,' + first)
    expect(artist.locator('[name=credit]')).to_have_value('Fixture credit')
    expect(artist.locator('[name=bio]')).to_have_value('Original fixture bio')
    assert artist.locator('#portraitSample').evaluate('(img) => img.complete && img.naturalWidth > 0')
    assert len(reads) == 6 and not writes
    assert post(desk, 'load') == baseline
    assert 'Private fixture note' not in artist.content()
    assert artist.evaluate('localStorage.length===0 && sessionStorage.length===0')
    assert artist.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    artist.fill('[name=bio]', 'Synthetic confirmed bio')
    artist.check('[name=approve]')
    artist.locator('[data-act=submitArtist]').click()
    expect(artist.get_by_role('heading', name='Details received')).to_be_visible()
    assert writes == ['artistSubmit']
    assert post(artist, 'artistReceipt', token=token) == {'received': True}
    after = post(desk, 'load')
    assert after['draft'] == baseline['draft']
    reply = next(inv['suggestion'] for inv in after['invites'] if inv['artist'] == a['id'])
    assert reply['photo'] == own_id and reply['credit'] == 'Fixture credit'
    assert reply['bio'] == 'Synthetic confirmed bio'
    assert desk.request.get(site + '/api/lineup').body() == guest

    # Intentionally empty portraits remain editable (no forced replacement).
    empty = post(desk, 'invite', artist=b['id'], version=after['version'])
    empty_page = new_page()
    empty_page.goto(base + '#review=' + empty['secret'])
    expect(empty_page.locator('#profile')).to_be_visible()
    expect(empty_page.locator('#portraitSample')).to_be_hidden()
    assert empty_page.url == base and empty['secret'] not in empty_page.content()
    assert not errors
    for page in (empty_page, artist, desk):
        page.context.close()
    print(f'PASS {width}px {owner}: wrong, missing, invalid ID, undecodable, unexpected JPEG, verified retry, receipt, empty portrait, unchanged guest feed', flush=True)


if __name__ == '__main__':
    # Independent disposable backend per viewport, avoiding shared artist rate limits.
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for width, owner in [(320, 'dene'), (390, 'joel'), (768, 'dene'), (1440, 'joel')]:
                with socket.socket() as sock:
                    sock.bind(('127.0.0.1', 0))
                    port = str(sock.getsockname()[1])
                site = 'http://127.0.0.1:' + port
                server = subprocess.Popen(['node', 'tools/rehearse.mjs'], stdout=subprocess.PIPE,
                                          env={**os.environ, 'PORT': port})
                try:
                    assert site in server.stdout.readline().decode()
                    exercise(browser, site, width, owner)
                finally:
                    server.terminate()
                    server.wait(timeout=10)
        finally:
            browser.close()

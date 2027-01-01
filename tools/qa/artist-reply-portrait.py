"""Artist reply portrait review on disposable Backstage, no production writes."""
import hashlib
import os
import socket
import subprocess
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


def exercise(browser, site, width, owner, keep_saved):
    def new_page():
        p = browser.new_page(viewport={'width': width, 'height': 860},
                             has_touch=width <= 390, service_workers='block',
                             reduced_motion='reduce')
        p.set_default_timeout(6000)
        p.route('**/*', lambda r: r.continue_()
                if urlsplit(r.request.url).netloc == urlsplit(site).netloc else r.abort())
        return p

    desk, artist = new_page(), new_page()
    errors, reads, writes, held = [], [], [], []
    desk.on('pageerror', lambda e: errors.append(str(e)))

    def post(p, action, **data):
        r = p.request.post(site + '/api/backstage', headers={'Origin': site},
                           data={'action': action, **data})
        assert r.status == 200, (action, r.status)
        return r.json()

    def act(key, value=None):
        sel = f'[data-act="{key}"]' + (f'[data-val="{value}"]' if value is not None else '')
        desk.locator(sel + ':visible').first.click()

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
    public = desk.request.get(site + '/api/lineup').body()
    a = initial['draft']['artists'][0]
    aid = a['id']
    first, second = jpeg('red'), jpeg('blue')
    old_id = post(desk, 'upload', jpeg=first)['id']
    new_id = hashlib.sha256(second.encode()).hexdigest()
    assert old_id != new_id
    a.update({key: '' for key in ('instagram', 'soundcloud', 'spotify',
                                 'website', 'listen', 'genres')})
    a.update(name='Synthetic reply artist', bio='Original synthetic bio', city='Fixture city',
             photo=old_id, credit='Original credit', notes='Private fixture note',
             owner='Joel', nameOK=True, profileOK=True, photoOK=True)
    saved = post(desk, 'save', version=initial['version'], draft=initial['draft'])
    invite = post(desk, 'invite', artist=aid, version=saved['version'])
    token = invite['secret']
    base = post(artist, 'artistRead', token=token)['profile']
    assert base['photo'] == old_id and 'notes' not in base
    post(artist, 'artistSubmit', token=token, approve=True, jpeg=second,
         profile={**base, 'bio': 'Artist reply bio', 'credit': 'New fixture credit'})
    # Another organiser edit must survive all recovery choices.
    pending = post(desk, 'load')
    pending['draft']['artists'][0]['city'] = 'Independent organiser city'
    saved_pending = post(desk, 'save', version=pending['version'], draft=pending['draft'])
    assert saved_pending['invites'][0]['suggestion']['photo'] == new_id
    mode = 'preview'

    def intercept(route):
        req = route.request
        if req.url != site + '/api/backstage':
            return route.continue_() if urlsplit(req.url).netloc == urlsplit(site).netloc else route.abort()
        data = req.post_data_json
        assert data['expectedOwner'].lower() == owner
        if data['action'] == 'photo' and data['id'] == new_id:
            reads.append(mode)
            if mode == 'preview':
                return route.fulfill(json={'jpeg': first})
            if mode == 'unavailable':
                return route.fulfill(status=503, json={'error': 'Fixture unavailable'})
            if mode == 'held':
                held.append(route)
                return
            if mode == 'preflight-wrong':
                return route.fulfill(json={'jpeg': first})
        if data['action'] == 'accept':
            writes.append(data)
        route.continue_()

    desk.route('**/*', intercept)

    def review():
        act('refresh')
        act('go', 'artists')
        act('edit', aid)
        act('suggestion')
        expect(desk.locator('#resolveReply')).to_be_visible()

    review()
    form = desk.locator('#resolveReply')
    image = form.locator(f'img[data-picture="{new_id}"]')
    retry = form.get_by_role('button', name='Retry Portrait', exact=True)
    apply = form.get_by_role('button', name='Apply choices privately')
    expect(image).to_have_attribute('alt', 'Image preview unavailable')
    expect(retry).to_be_enabled()
    assert not image.get_attribute('src')
    expect(form.locator('[name=reply-portrait][value=artist]')).to_be_checked()
    apply.click()
    try:
        expect(form).to_be_visible()
        expect(desk.locator('#modalmsg')).to_contain_text('portrait')
        assert not writes
    except AssertionError:
        print(f'UNVERIFIED REPLY ACCEPT: {owner} {width}px writes={len(writes)}', flush=True)
        raise
    assert post(desk, 'load') == saved_pending
    assert desk.request.get(site + '/api/lineup').body() == public

    if keep_saved:
        form.locator('[name=reply-portrait][value=saved]').check()
        apply.click()
    else:
        mode = 'unavailable'
        retry.focus()
        retry.press('Enter')
        expect(retry).to_be_enabled()
        expect(image).to_have_attribute('alt', 'Image preview unavailable')
        assert not writes and reads.count('unavailable') == 1
        mode = 'correct'
        if width <= 390:
            retry.tap()
        else:
            retry.click()
        expect(image).to_have_attribute('src', 'data:image/jpeg;base64,' + second)
        expect(image).to_be_focused()
        assert image.evaluate('(img) => img.complete && img.naturalWidth > 0')
        mode = 'preflight-wrong'
        apply.click()
        expect(desk.locator('#modalmsg')).to_contain_text('portrait')
        expect(form).to_be_visible()
        assert reads.count('preflight-wrong') == 1 and not writes
        assert post(desk, 'load') == saved_pending
        # Close while a fresh read is pending, before any acceptance write.
        mode = 'held'
        apply.click()
        for _ in range(50):
            if held:
                break
            desk.wait_for_timeout(50)
        assert held and not writes
        if width <= 390:
            desk.locator('#pop').get_by_role('button', name='Cancel', exact=True).tap()
        else:
            desk.keyboard.press('Escape')
        expect(desk.locator('#pop')).to_be_hidden()
        held.pop().continue_()
        expect(desk.locator('[data-act=suggestion]')).to_be_enabled()
        desk.wait_for_timeout(200)
        assert post(desk, 'load') == saved_pending and not writes
        mode = 'correct'
        act('suggestion')
        expect(form).to_be_visible()
        expect(image).to_have_attribute('src', 'data:image/jpeg;base64,' + second)
        apply.click()

    expect(desk.locator('#pop')).to_be_hidden()
    expect(desk.locator('[name=bio]')).to_have_value('Artist reply bio')
    assert len(writes) == 1
    after = post(desk, 'load')
    expected_id = old_id if keep_saved else new_id
    expected_credit = 'Original credit' if keep_saved else 'New fixture credit'
    actual = after['draft']['artists'][0]
    assert actual['photo'] == expected_id and actual['credit'] == expected_credit
    assert actual['bio'] == 'Artist reply bio' and actual['city'] == 'Independent organiser city'
    assert actual['notes'] == 'Private fixture note' and actual['owner'] == 'Joel'
    assert actual['photoOK'] == keep_saved and actual['profileOK'] is False
    assert after['version'] == saved_pending['version'] + 1 and not after['invites']
    assert after['draft']['artists'][1:] == saved_pending['draft']['artists'][1:]
    assert desk.request.get(site + '/api/lineup').body() == public
    assert desk.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    assert not errors
    artist.context.close()
    desk.context.close()
    print(f'PASS {width}px {owner} keep_saved={keep_saved}: preview rejection, explicit review, private reply, unchanged public feed', flush=True)


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for width, owner, keep in [(320, 'dene', False), (390, 'joel', True),
                                       (768, 'dene', True), (1440, 'joel', False)]:
                with socket.socket() as sock:
                    sock.bind(('127.0.0.1', 0))
                    port = str(sock.getsockname()[1])
                site = 'http://127.0.0.1:' + port
                server = subprocess.Popen(['node', 'tools/rehearse.mjs'], stdout=subprocess.PIPE,
                                          env={**os.environ, 'PORT': port})
                try:
                    assert site in server.stdout.readline().decode()
                    exercise(browser, site, width, owner, keep)
                finally:
                    server.terminate()
                    server.wait(timeout=10)
        finally:
            browser.close()

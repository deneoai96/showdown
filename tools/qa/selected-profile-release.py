"""Two-owner selected-profile publication, synthetic loopback rehearsal only."""
import os
import socket
import subprocess

from playwright.sync_api import expect, sync_playwright


def verify(browser, site):
    errors = []

    def page(width):
        p = browser.new_context(viewport={'width': width, 'height': 860},
                                service_workers='block', reduced_motion='reduce').new_page()
        p.set_default_timeout(8000)
        p.route('**/*', lambda route: route.continue_() if route.request.url.startswith(site + '/') else route.abort())
        p.on('pageerror', lambda exc: errors.append(str(exc)))
        return p

    def act(p, key, value=None):
        selector = f'[data-act="{key}"]' + (f'[data-val="{value}"]' if value else '')
        p.locator(selector + ':visible').first.click()

    def login(p, owner):
        p.goto(site + '/admin/')
        p.fill('[name=email]', owner + '@example.invalid')
        p.click('#access [type=submit]')
        p.wait_for_selector('[name=code]')
        p.click('#access [type=submit]')
        p.wait_for_selector('.hero')

    def call(p, action, **data):
        res = p.request.post(site + '/api/backstage', headers={'Origin': site},
                             data={'action': action, **data})
        assert res.status == 200, res.json()
        return res.json()

    dene, joel = page(390), page(1440)
    login(dene, 'dene')
    login(joel, 'joel')
    initial = call(joel, 'load')
    draft = initial['draft']
    a, b, c, d = draft['artists'][:4]
    a_id, b_id, c_id, d_id = a['id'], b['id'], c['id'], d['id']
    jpeg = joel.evaluate("""() => {
        const c=document.createElement('canvas');c.width=c.height=128;
        const x=c.getContext('2d');x.fillStyle='#777';x.fillRect(0,0,128,128);
        return c.toDataURL('image/jpeg').split(',')[1]
    }""")
    photo = call(joel, 'upload', jpeg=jpeg)['id']
    a.update(bio='Synthetic approved profile', city='Synthetic city', photo=photo,
             credit='Synthetic credit', profileOK=True, photoOK=True,
             instagram='https://www.instagram.com/fixture_selected/',
             notes='Private note', owner='Joel', round=3, start=430, end=445, locked=True)
    b.update(bio='Private unapproved biography', profileOK=False)
    c.update(bio='Approved but not selected', profileOK=True)
    d.update(name='Synthetic private rename', nameOK=True)
    draft['notice'] = 'Private announcement'
    first = call(joel, 'save', version=initial['version'], draft=draft)
    baseline = dene.request.get(site + '/api/lineup').json()
    poster = dene.request.get(site + '/lineup.json').json()

    def open_picker():
        act(dene, 'refresh')
        act(dene, 'go', 'publish')
        act(dene, 'selectProfiles')
        expect(dene.locator('#selectedProfiles')).to_be_visible()
        expect(dene.locator('[data-act=reviewSelectedProfiles]')).to_be_disabled()
        assert dene.locator('[name=profileArtist]:checked').count() == 0

    def pick():
        dene.check(f'[name=profileArtist][value="{a_id}"]')
        expect(dene.locator('#profileSelectionStatus')).to_contain_text('1 artist selected')
        act(dene, 'reviewSelectedProfiles')
        expect(dene.locator('#pop')).to_contain_text('Check profile release')
        expect(dene.locator('#pop')).not_to_contain_text('Private note')
        expect(dene.locator('#pop')).not_to_contain_text('Private announcement')
        expect(dene.locator('#pop')).not_to_contain_text('Approved but not selected')
        expect(dene.locator('[name=approveLinks]')).to_be_visible()
        expect(dene.locator('[name=approveRelease]')).not_to_be_checked()

    open_picker()
    expect(dene.locator('[name=profileArtist]')).to_have_count(2)
    assert not dene.locator(f'[name=profileArtist][value="{b_id}"]').count()
    assert not dene.locator(f'[name=profileArtist][value="{d_id}"]').count()
    dene.locator('#selectedProfiles details summary').click()
    expect(dene.locator('#selectedProfiles')).to_contain_text('Approve the saved profile')
    expect(dene.locator('#selectedProfiles')).to_contain_text('Display name changed')
    act(dene, 'profileSelectAll')
    expect(dene.locator('[name=profileArtist]:checked')).to_have_count(2)
    act(dene, 'profileSelectNone')
    expect(dene.locator('[name=profileArtist]:checked')).to_have_count(0)
    for width in (320, 390, 768, 1440):
        dene.set_viewport_size({'width': width, 'height': 860})
        assert dene.evaluate("document.querySelector('#pop').scrollWidth <= document.querySelector('#pop').clientWidth + 1")
        pick()
        assert dene.evaluate("document.querySelector('#pop').scrollWidth <= document.querySelector('#pop').clientWidth + 1")
        act(dene, 'profileSelectBack')
        expect(dene.locator(f'[name=profileArtist][value="{a_id}"]')).to_be_checked()
        act(dene, 'profileSelectNone')
    act(dene, 'close')
    assert call(joel, 'load')['version'] == first['version']
    assert dene.request.get(site + '/api/lineup').json() == baseline

    open_picker()
    pick()
    act(dene, 'publishSelectedProfiles')
    expect(dene.locator('#modalmsg')).to_contain_text('Review the public links first')
    dene.check('[name=approveLinks]')
    act(dene, 'publishSelectedProfiles')
    expect(dene.locator('#modalmsg')).to_contain_text('Confirm the public preview first')
    dene.check('[name=approveRelease]')
    latest = call(joel, 'load')
    latest['draft']['artists'][0]['notes'] = 'Later private note'
    saved = call(joel, 'save', version=latest['version'], draft=latest['draft'])
    act(dene, 'publishSelectedProfiles')
    dene.get_by_text('Saved draft changed', exact=True).wait_for()
    assert call(joel, 'load')['version'] == saved['version']
    assert dene.request.get(site + '/api/lineup').json() == baseline
    act(dene, 'reload')
    dene.wait_for_selector('#pop', state='hidden')
    open_picker()
    pick()
    dene.check('[name=approveLinks]')
    dene.check('[name=approveRelease]')
    act(dene, 'publishSelectedProfiles')
    dene.wait_for_selector('#feedResult[data-result=ok]')
    result = call(joel, 'load')
    live = dene.request.get(site + '/api/lineup').json()
    assert live['revision'] == baseline['revision'] + 1
    assert live['stage'] == baseline['stage'] and live['notice'] == baseline['notice']
    assert [x for x in live['artists'] if x['id'] != a_id] == [x for x in baseline['artists'] if x['id'] != a_id]
    public = next(x for x in live['artists'] if x['id'] == a_id)
    assert public['bio'] == a['bio'] and public['credit'] == a['credit'] and public['instagram'] == a['instagram']
    assert not any(key in public for key in ('round', 'start', 'end', 'notes', 'owner', 'locked'))
    expected_poster = [{**x, 'instagram_url': a['instagram']} if x['id'] == a_id else x for x in poster['artists']]
    assert dene.request.get(site + '/lineup.json').json()['artists'] == expected_poster
    assert dene.request.get(site + '/api/portrait?id=' + photo).status == 200
    assert result['draft'] == saved['draft']
    assert result['history'][0]['actor'] == 'Dene' and 'Published profiles' in result['history'][0]['action']
    open_picker()
    expect(dene.locator('[name=profileArtist]')).to_have_count(1)
    assert dene.locator(f'[name=profileArtist][value="{c_id}"]').count() == 1
    act(dene, 'close')
    hidden = call(joel, 'publish', version=result['version'], stage='hidden')
    act(dene, 'refresh')
    expect(dene.locator('[data-act=selectProfiles]')).to_have_count(0)
    assert hidden['published']['stage'] == 'hidden'
    assert not errors, errors
    print('PASS explicit selection, blocked approvals, four widths, cancel/back, stale owner write, link confirmation, verified portrait, retained draft and unselected cards, hidden lineup guard')


if __name__ == '__main__':
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = str(sock.getsockname()[1])
    site = 'http://127.0.0.1:' + port
    server = subprocess.Popen(['node', 'tools/rehearse.mjs'], stdout=subprocess.PIPE,
                              env={**os.environ, 'PORT': port})
    try:
        assert site + '/admin/' in server.stdout.readline().decode()
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
            try:
                verify(browser, site)
            finally:
                browser.close()
    finally:
        server.terminate()
        server.wait(timeout=10)

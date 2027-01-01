"""Synthetic two-owner history recovery in an isolated loopback rehearsal."""
import copy
import os
import socket
import subprocess
from playwright.sync_api import expect, sync_playwright


def verify(browser, site):
    errors = []
    writes = []
    def login(owner, width):
        p = browser.new_page(viewport={'width': width, 'height': 860}, reduced_motion='reduce',
                             service_workers='block')
        p.set_default_timeout(8000)
        p.route('**/*', lambda route: route.continue_() if route.request.url.startswith(site + '/') else route.abort())
        p.on('pageerror', lambda exc: errors.append(str(exc)))
        p.goto(site + '/admin/')
        p.fill('[name=email]', owner + '@example.invalid')
        p.click('#access [type=submit]')
        p.wait_for_selector('[name=code]')
        p.click('#access [type=submit]')
        p.wait_for_selector('.hero')
        return p

    def act(p, key, value=None):
        selector = f'[data-act="{key}"]' + (f'[data-val="{value}"]' if value is not None else '')
        p.locator(selector + ':visible').first.click()

    def call(p, action, **data):
        res = p.request.post(site + '/api/backstage', headers={'Origin': site}, data={'action': action, **data})
        assert res.status == 200, res.json()
        return res.json()

    dene, joel = login('dene', 390), login('joel', 1440)
    def observe(req):
        if req.url == site + '/api/backstage' and req.method == 'POST':
            action = req.post_data_json['action']
            if action not in ('load', 'past', 'photo'):
                writes.append(action)
    dene.on('request', observe)
    initial = call(joel, 'load')
    draft = initial['draft']
    a, b, c = draft['artists'][:3]
    a_id, b_id, c_id = a['id'], b['id'], c['id']
    def photo(color):
        jpeg = joel.evaluate("""color => {
            const c=document.createElement('canvas');c.width=c.height=128;
            const x=c.getContext('2d');x.fillStyle=color;x.fillRect(0,0,128,128);
            return c.toDataURL('image/jpeg').split(',')[1]
        }""", color)
        return call(joel, 'upload', jpeg=jpeg)['id']
    old, new = photo('#444'), photo('#bbb')
    wrong_jpeg = call(joel, 'photo', id=new)['jpeg']
    a.update(city='Earlier city', bio='Earlier bio', photo=old, credit='Earlier credit',
             nameOK=True, profileOK=True, photoOK=True)
    version = call(joel, 'save', version=initial['version'], draft=draft)['version']
    historical = call(joel, 'publish', version=version, stage='lineup')
    revision = historical['published']['revision']
    a.update(city='Current city', bio='Current public bio', photo=new, credit='Current credit')
    version = call(joel, 'save', version=historical['version'], draft=draft)['version']
    latest = call(joel, 'publishProfiles', version=version, artists=[a_id])
    a.update(bio='Unsaved-to-public bio', notes='Private crew note', owner='Joel',
             round=3, start=430, end=445, locked=True)
    b.update(city='Independent private city', owner='Dene', notes='Independent note', profileOK=True)
    c.update(city='Another private city')
    draft['notice'] = 'Private announcement'
    saved = call(joel, 'save', version=latest['version'], draft=draft)
    baseline = dene.request.get(site + '/api/lineup').body()
    poster = dene.request.get(site + '/lineup.json').body()
    assert dene.request.get(site + '/api/portrait?id=' + old).status == 404
    assert dene.request.get(site + '/api/portrait?id=' + new).status == 200
    act(dene, 'refresh')
    act(dene, 'go', 'history')

    def picker():
        act(dene, 'past', revision)
        act(dene, 'restoreProfiles')
        expect(dene.locator('#profileRestore')).to_be_visible()
        expect(dene.locator('[data-act=confirmProfileRestore]')).to_be_disabled()
        assert dene.locator('[name=restoreField]:checked').count() == 0
        assert dene.evaluate('document.activeElement.id') == 'dlgtitle'
        details = dene.locator(f'[data-profile-restore="{a_id}"]')
        if details.get_attribute('open') is None:
            details.locator('summary').click()
        for field in ('city', 'portrait'):
            dene.check(f'[name=restoreField][value="{a_id}:{field}"]')
        expect(dene.locator('#profileRestoreStatus')).to_contain_text('2 fields across 1 artist')
        expect(dene.locator(f'[name=restoreField][value="{a_id}:bio"]')).not_to_be_checked()
        expect(dene.locator('#pop')).not_to_contain_text('Private crew note')
        expect(dene.locator('#pop')).not_to_contain_text('Private announcement')
        assert dene.locator(f'[name=restoreField][value="{a_id}:name"]').count() == 0

    for width in (320, 390, 768, 1440):
        dene.set_viewport_size({'width': width, 'height': 860})
        picker()
        assert dene.evaluate("document.querySelector('#pop').scrollWidth <= document.querySelector('#pop').clientWidth + 1")
        if width == 320:
            dene.keyboard.press('Escape')
        else:
            dene.get_by_role('button', name='Cancel', exact=True).click()
        dene.wait_for_selector(f'[data-act=past][data-val="{revision}"]:focus')
        assert not writes
    dene.set_viewport_size({'width': 390, 'height': 860})
    picker()
    dene.evaluate("document.querySelector('[data-act=refresh]').click()")
    dene.wait_for_selector('[data-act=refresh]:enabled')
    act(dene, 'confirmProfileRestore')
    expect(dene.locator('#modalmsg')).to_contain_text('Draft changed')
    act(dene, 'close')
    picker()

    # Simulate the storage record disappearing after preview, not a public write.
    def missing(route):
        data = route.request.post_data_json
        if data['action'] == 'photo' and data.get('id') == old:
            route.fulfill(status=404, json={'error': 'Synthetic missing image'})
        else:
            route.continue_()
    dene.route(site + '/api/backstage', missing)
    act(dene, 'confirmProfileRestore')
    expect(dene.locator('#modalmsg')).to_contain_text('historical portrait is unavailable')
    assert not writes and not dene.locator('[data-act=save]').count()
    assert call(joel, 'load')['draft'] == saved['draft']
    dene.unroute(site + '/api/backstage', missing)

    # Whole-release restore must also check historical media before applying.
    act(dene, 'close')
    act(dene, 'past', revision)
    act(dene, 'restore')
    dene.route(site + '/api/backstage', missing)
    act(dene, 'confirmRestore')
    expect(dene.locator('#modalmsg')).to_contain_text('historical portrait is unavailable')
    assert not writes and not dene.locator('[data-act=save]').count()
    dene.unroute(site + '/api/backstage', missing)
    act(dene, 'close')
    picker()

    # A cached historical preview cannot substitute for a fresh exact read.
    old_jpeg = call(joel, 'photo', id=old)['jpeg']
    expect(dene.locator('#pop img[data-picture="'+old+'"]').first).to_have_attribute('src','data:image/jpeg;base64,'+old_jpeg)
    def wrong(route):
        data = route.request.post_data_json
        if data['action'] == 'photo' and data.get('id') == old:
            route.fulfill(json={'jpeg': wrong_jpeg})
        else:
            route.continue_()
    for action in ('confirmProfileRestore','confirmRestore'):
        if action == 'confirmRestore':
            act(dene, 'close')
            act(dene, 'past', revision)
            act(dene, 'restore')
        dene.route(site + '/api/backstage', wrong)
        act(dene, action)
        try:
            expect(dene.locator('#modalmsg')).to_contain_text('historical portrait is unavailable')
        except AssertionError:
            print('WRONG HISTORICAL PORTRAIT ACCEPTED',action,flush=True)
            raise
        assert not writes and not dene.locator('[data-act=save]').count()
        assert call(joel, 'load')['draft'] == saved['draft']
        dene.unroute(site + '/api/backstage', wrong)
        print('PASS fresh historical read rejects valid wrong image',action,flush=True)
    act(dene, 'close')
    picker()

    # A real save in Joel's independent owner session after preview blocks the copy.
    newer = copy.deepcopy(saved['draft'])
    newer['artists'][3]['notes'] = 'Joel saved while restore was open'
    saved = call(joel, 'save', version=saved['version'], draft=newer)
    act(dene, 'confirmProfileRestore')
    expect(dene.locator('#modalmsg')).to_contain_text('saved draft or artist reviews changed')
    assert not writes and not dene.locator('[data-act=save]').count()
    act(dene, 'close')
    act(dene, 'refresh')
    dene.wait_for_selector('[data-act=refresh]:enabled')
    picker()

    # A same-version change in review eligibility must also block the copy.
    # This route is entirely local/synthetic; no real user is contacted.
    def racing_review(route):
        if route.request.post_data_json['action'] == 'load':
            res = route.fetch()
            latest = res.json()
            latest['invites'].append({'artist': a_id, 'suggestion': {'city': 'Synthetic reply'}})
            route.fulfill(response=res, json=latest)
        else:
            route.continue_()
    dene.route(site + '/api/backstage', racing_review)
    act(dene, 'confirmProfileRestore')
    expect(dene.locator('#modalmsg')).to_contain_text('saved draft or artist reviews changed')
    dene.unroute(site + '/api/backstage', racing_review)
    assert not writes and not dene.locator('[data-act=save]').count()
    act(dene, 'close')

    # Touch cancellation while the final read is waiting must ignore its result.
    picker()
    pending = []
    def delay_load(route):
        if route.request.post_data_json['action'] == 'load':
            pending.append(route)
        else:
            route.continue_()
    dene.route(site + '/api/backstage', delay_load)
    act(dene, 'confirmProfileRestore')
    expect(dene.locator('#profileRestore')).to_have_attribute('inert', '')
    dene.wait_for_timeout(600)
    assert len(pending) == 1
    dene.get_by_role('button', name='Close', exact=True).click()
    expect(dene.locator('#pop')).not_to_be_visible()
    pending.pop().fulfill(json=call(dene, 'load'))
    dene.unroute(site + '/api/backstage', delay_load)
    dene.wait_for_timeout(100)
    assert not writes and not dene.locator('[data-act=save]').count()

    # Real artist review links in a disposable rehearsal, both awaiting and replied.
    invitation = call(joel, 'invite', version=saved['version'], artist=b_id)
    other = call(joel, 'invite', version=invitation['version'], artist=c_id)
    artist = browser.new_page(service_workers='block')
    artist.route('**/*', lambda route: route.continue_() if route.request.url.startswith(site + '/') else route.abort())
    artist.goto(site + '/admin/#review=' + invitation['secret'])
    artist.fill('[name=city]', 'Artist review city')
    artist.check('[name=approve]')
    act(artist, 'submitArtist')
    artist.get_by_text('Details received').wait_for()
    saved = call(joel, 'load')
    act(dene, 'refresh')
    dene.wait_for_selector('[data-act=refresh]:enabled')
    act(dene, 'past', revision)
    act(dene, 'restore')
    expect(dene.locator('#fullRestore')).to_contain_text('Full restore blocked')
    expect(dene.locator('#fullRestore')).to_contain_text('Artist reply awaiting review')
    expect(dene.locator('#fullRestore')).to_contain_text('Artist review link open')
    expect(dene.locator('[data-act=confirmRestore]')).to_be_disabled()
    act(dene, 'close')
    picker()
    for aid, label in ((b_id, 'Artist reply awaiting review'), (c_id, 'Artist review link open')):
        details = dene.locator(f'[data-profile-restore="{aid}"]')
        if details.get_attribute('open') is None:
            details.locator('summary').click()
        expect(details).to_contain_text(label)
        expect(details.locator('[name=restoreField][value$=":city"]')).to_be_disabled()
    act(dene, 'confirmProfileRestore')
    dene.wait_for_selector('[data-act=save]')
    assert not writes and call(joel, 'load')['draft'] == saved['draft']

    # A concurrent unrelated save must never be overwritten by the restored fields.
    newer = copy.deepcopy(saved['draft'])
    newer['artists'][1]['notes'] = 'Newer Joel note'
    updated = call(joel, 'save', version=saved['version'], draft=newer)
    act(dene, 'save')
    expect(dene.locator('#pop')).to_contain_text('Draft changed')
    act(dene, 'compareDraft')
    expect(dene.locator('#resolveDraft')).to_be_visible()
    assert dene.locator('fieldset.resolve').count() == 0
    act(dene, 'combine')
    act(dene, 'save')
    dene.wait_for_selector('[data-act=refresh]')
    result = call(joel, 'load')
    expected = copy.deepcopy(updated['draft'])
    expected['artists'][0].update(city='Earlier city', photo=old, credit='Earlier credit',
                                  profileOK=False, photoOK=False)
    assert result['draft'] == expected
    assert result['invites'] == saved['invites']
    assert writes == ['save', 'save'], writes
    assert dene.request.get(site + '/api/lineup').body() == baseline
    assert dene.request.get(site + '/lineup.json').body() == poster
    assert dene.request.get(site + '/api/portrait?id=' + old).status == 404
    assert dene.request.get(site + '/api/portrait?id=' + new).status == 200
    assert not errors, errors
    print('PASS historical restore: explicit selection, 4 widths, focus, stale version/reply, touch cancellation, missing portrait in both modes, real invitation/reply protection, independent copy, explicit save and unchanged feeds')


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

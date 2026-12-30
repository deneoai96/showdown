"""Recover a real downloaded local rehearsal draft, never contact production."""
import copy
import json
import os
from pathlib import Path
import socket
import subprocess
from playwright.sync_api import expect, sync_playwright


def verify(browser, site):
    errors, writes = [], []

    def make_page():
        page = browser.new_page(viewport={'width': 390, 'height': 900}, reduced_motion='reduce',
                                service_workers='block', accept_downloads=True)
        page.set_default_timeout(8000)
        page.route('**/*', lambda route: route.continue_() if route.request.url.startswith(site + '/') else route.abort())
        page.on('pageerror', lambda error: errors.append(str(error)))
        return page

    def act(page, key, value=None):
        selector = f'[data-act="{key}"]' + (f'[data-val="{value}"]' if value is not None else '')
        page.locator(selector + ':visible').first.click()

    def login(owner):
        page = make_page()
        page.goto(site + '/admin/')
        page.fill('[name=email]', owner + '@example.invalid')
        page.click('#access [type=submit]')
        page.wait_for_selector('[name=code]')
        page.click('#access [type=submit]')
        page.wait_for_selector('.hero')
        return page

    def call(page, action, **data):
        res = page.request.post(site + '/api/backstage', headers={'Origin': site}, data={'action': action, **data})
        assert res.status == 200, res.json()
        return res.json()

    dene, joel = login('dene'), login('joel')
    def observe(req):
        if req.url == site + '/api/backstage' and req.method == 'POST':
            action = req.post_data_json['action']
            if action != 'load':
                writes.append(action)
    dene.on('request', observe)
    initial = call(joel, 'load')
    draft = initial['draft']
    a, b, c, e, f, g, h = draft['artists'][:7]
    aid, bid, cid, eid, fid, gid, hid = [x['id'] for x in (a,b,c,e,f,g,h)]
    a.update(city='<em>Earlier city</em>', bio='Earlier bio', notes='Earlier note', profileOK=True)
    b.update(city='Earlier city')
    c.update(notes='Earlier private note')
    e.update(instagram='https://www.instagram.com/fixture_old_e/')
    f.update(instagram='https://www.instagram.com/fixture_old_f/')
    g.update(notes='Earlier separate note')
    draft['notice'] = 'Earlier private announcement'
    old = call(joel, 'save', version=initial['version'], draft=draft)
    act(dene, 'refresh')
    act(dene, 'go', 'history')
    with dene.expect_download() as download:
        act(dene, 'backup')
    dl = download.value
    assert dl.suggested_filename == f'Showdown-private-draft-{old["version"]}.json'
    payload = Path(dl.path()).read_bytes()
    assert json.loads(payload) == old['draft']
    jpeg = joel.evaluate("""() => {
        const c=document.createElement('canvas');c.width=c.height=64;
        const x=c.getContext('2d');x.fillStyle='#777';x.fillRect(0,0,64,64);
        return c.toDataURL('image/jpeg').split(',')[1]
    }""")
    portrait = call(joel, 'upload', jpeg=jpeg)['id']
    a.update(city='Current city', bio='Keep current bio', notes='Current private note',
             owner='Joel', round=3, start=430, end=445, locked=True, photo=portrait,
             credit='Current credit', nameOK=True, profileOK=True, photoOK=True)
    b.update(city='Current invited city')
    c.update(notes='Current replied note')
    e['instagram'], f['instagram'] = f['instagram'], e['instagram']
    g.update(notes='Current separate note', profileOK=True)
    draft['notice'] = 'Current private announcement'
    saved = call(joel, 'save', version=old['version'], draft=draft)
    invitation = call(joel, 'invite', version=saved['version'], artist=bid)
    reply = call(joel, 'invite', version=invitation['version'], artist=cid)
    artist = make_page()
    artist.goto(site + '/admin/#review=' + reply['secret'])
    artist.fill('[name=city]', 'Synthetic artist reply')
    artist.check('[name=approve]')
    act(artist, 'submitArtist')
    artist.get_by_text('Details received').wait_for()
    saved = call(joel, 'load')
    baseline = dene.request.get(site + '/api/lineup').body()
    poster = dene.request.get(site + '/lineup.json').body()
    act(dene, 'refresh')

    def choose_file(data=payload):
        act(dene, 'recoverBackup')
        dene.set_input_files('#backupFile', {'name': 'private-draft.json', 'mimeType': 'application/json', 'buffer': data})
        act(dene, 'previewBackup')

    def picker():
        choose_file()
        expect(dene.locator('#backupReview')).to_be_visible()
        expect(dene.locator('[data-act=applyBackup]')).to_be_disabled()
        assert dene.locator('[name=backupField]:checked').count() == 0
        assert dene.evaluate('document.activeElement.id') == 'dlgtitle'

    def field(id, key):
        details = dene.locator(f'[data-backup-artist="{id}"]')
        if details.get_attribute('open') is None:
            details.locator('summary').click()
        return details.locator(f'[name=backupField][value="{id}:{key}"]')

    def select():
        field(aid, 'city').check()
        field(gid, 'notes').check()
        expect(dene.locator('#backupReviewStatus')).to_contain_text('2 fields across 2 artists')
        expect(dene.locator('#backupReviewStatus')).to_contain_text('1 profile approvals reset')

    def close(touch=False):
        if touch:
            dene.get_by_role('button', name='Close', exact=True).click()
        else:
            dene.keyboard.press('Escape')
        expect(dene.locator('#pop')).not_to_be_visible()
        expect(dene.locator('#view [data-act=recoverBackup]')).to_be_focused()

    for width in (320, 390, 768, 1440):
        dene.set_viewport_size({'width': width, 'height': 900})
        picker()
        expect(field(bid, 'city')).to_be_disabled()
        expect(field(cid, 'notes')).to_be_disabled()
        expect(dene.locator('#backupReview')).to_contain_text('Artist review link open')
        expect(dene.locator('#backupReview')).to_contain_text('Artist reply awaiting review')
        expect(dene.locator('#backupReview')).to_contain_text('<em>Earlier city</em>')
        assert dene.locator('#backupReview em').count() == 0
        assert dene.locator('[name=backupField][value$=":photo"]').count() == 0
        assert dene.locator('[name=backupField][value$=":round"]').count() == 0
        field(eid, 'instagram').check()
        expect(dene.locator('#backupReviewStatus')).to_contain_text('Duplicate artist link')
        expect(dene.locator('[data-act=applyBackup]')).to_be_disabled()
        field(fid, 'instagram').check()
        expect(dene.locator('[data-act=applyBackup]')).to_be_enabled()
        act(dene, 'clearBackupSelection')
        select()
        assert dene.evaluate('document.querySelector("#pop").scrollWidth <= document.querySelector("#pop").clientWidth + 1')
        assert not dene.evaluate('document.documentElement.scrollWidth > innerWidth + 1')
        close(width != 320)
        assert not writes and not dene.locator('[data-act=save]').count()

    # An incomplete/mismatched private draft never becomes a preview.
    dene.set_viewport_size({'width': 390, 'height': 900})
    bad = json.loads(payload)
    bad['artists'][0]['name'] = 'Unknown backup artist'
    choose_file(json.dumps(bad).encode())
    expect(dene.locator('#modalmsg')).to_contain_text('must match this draft exactly')
    assert not dene.locator('#backupReview').count()
    close(True)
    picker()
    select()
    latest = copy.deepcopy(saved['draft'])
    latest['artists'][7]['notes'] = 'Joel saved during backup review'
    saved = call(joel, 'save', version=saved['version'], draft=latest)
    act(dene, 'applyBackup')
    expect(dene.locator('#modalmsg')).to_contain_text('saved draft, public details or artist reviews changed')
    close(True)
    assert not writes and not dene.locator('[data-act=save]').count()
    act(dene, 'refresh')

    # Keep a separate unsaved editor change in this tab even if a reply races recovery.
    act(dene, 'go', 'artists')
    act(dene, 'edit', hid)
    dene.fill('[name=city]', 'Earlier unsaved local edit')
    act(dene, 'apply')
    act(dene, 'go', 'history')
    picker()
    select()
    def racing_reply(route):
        if route.request.post_data_json['action'] == 'load':
            res = route.fetch()
            newest = res.json()
            newest['invites'].append({'artist': aid, 'suggestion': {'city': 'Synthetic reply'}})
            route.fulfill(response=res, json=newest)
        else:
            route.continue_()
    dene.route(site + '/api/backstage', racing_reply)
    act(dene, 'applyBackup')
    expect(dene.locator('#modalmsg')).to_contain_text('saved draft, public details or artist reviews changed')
    dene.unroute(site + '/api/backstage', racing_reply)
    close(True)
    expect(dene.locator('[data-act=save]')).to_be_visible()
    assert not writes

    # Cancel a pending read from touch UI and ignore the late result.
    picker()
    select()
    pending = []
    def delay(route):
        if route.request.post_data_json['action'] == 'load':
            pending.append(route)
        else:
            route.continue_()
    dene.route(site + '/api/backstage', delay)
    act(dene, 'applyBackup')
    expect(dene.locator('#backupReview')).to_have_attribute('inert', '')
    dene.wait_for_timeout(500)
    assert len(pending) == 1
    close(True)
    pending.pop().fulfill(json=call(dene, 'load'))
    dene.unroute(site + '/api/backstage', delay)
    dene.wait_for_timeout(100)
    assert not writes

    picker()
    select()
    act(dene, 'applyBackup')
    expect(dene.locator('#pop')).not_to_be_visible()
    assert not writes and call(joel, 'load')['draft'] == saved['draft']
    act(dene, 'save')
    dene.wait_for_selector('[data-act=refresh]')
    result = call(joel, 'load')
    expected = copy.deepcopy(saved['draft'])
    expected['artists'][0].update(city='<em>Earlier city</em>', profileOK=False)
    expected['artists'][5]['notes'] = 'Earlier separate note'
    expected['artists'][6].update(city='Earlier unsaved local edit', profileOK=False)
    # The real fixture's seventh artist may have started unapproved.
    assert result['draft'] == expected
    assert result['invites'] == saved['invites']
    assert writes == ['save'], writes
    assert dene.request.get(site + '/api/lineup').body() == baseline
    assert dene.request.get(site + '/lineup.json').body() == poster
    assert not errors, errors
    print('PASS real backup download, 4 widths, blocked reviews, partial link swaps, invalid roster, stale owner/reply, cancellation, retained local edits, explicit save and unchanged feeds')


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

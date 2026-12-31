"""Interrupted publication uses disposable local accounts and no production writes."""
import os
import socket
import subprocess
from playwright.sync_api import expect, sync_playwright


def exercise(browser, site, mode, width, owner):
    ctx = browser.new_context(viewport={'width': width, 'height': 860}, service_workers='block', reduced_motion='reduce')
    p = ctx.new_page()
    p.set_default_timeout(6500)
    calls, faults, errors, held, changed = [], [], [], [], []
    other = 'Joel' if owner == 'dene' else 'Dene'
    p.on('pageerror', lambda e: errors.append(str(e)))

    def api(action, **fields):
        r = p.request.post(site+'/api/backstage', headers={'Origin': site}, data={'action': action, **fields})
        assert r.status == 200, r.json()
        return r.json()

    def act(key, value=None):
        sel = f'[data-act="{key}"]' + (f'[data-val="{value}"]' if value else '')
        p.locator(sel+':visible').first.click()

    def intercept(r):
        if not r.request.url.startswith(site+'/'):
            return r.abort()
        if r.request.url == site+'/api/backstage':
            action = r.request.post_data_json['action']
            calls.append(action)
            if action in ('publishProfiles', 'publish'):
                assert sum(a in ('publishProfiles','publish') for a in calls)==1
                if mode == 'dropped':
                    return r.abort('failed')
                if mode == 'held':
                    held.append(r)
                    return
                response = r.fetch()
                assert response.status == 200
                if mode == 'partial':
                    return r.fulfill(response=response, json={'ok': True})
                if mode == 'different':
                    data = response.json()
                    data['published']['notice'] = 'Synthetic wrong reply'
                    return r.fulfill(response=response, json=data)
                if mode == 'actor':
                    data = response.json()
                    data['actor'] = other
                    return r.fulfill(response=response, json=data)
                return r.abort('failed')
            if action == 'load' and faults:
                fault = faults.pop(0)
                if fault == 'partial':
                    return r.fulfill(status=200, json={})
                if fault == 'held':
                    held.append(r)
                    return
                if fault == 'expired':
                    return r.fulfill(status=401, json={'error': 'Please sign in.'})
        if r.request.url == site+'/lineup.json' and mode == 'feeds' and not getattr(intercept, 'ready', False):
            return r.fulfill(status=503, json={'error':'Synthetic outage'})
        if (r.request.url == site+'/lineup.json' and mode == 'race'
                and 'publishProfiles' in calls and not changed):
            current=api('load')
            current['draft']['artists'][5]['notes']='Concurrent edit during feed verification'
            changed.append(api('save',version=current['version'],draft=current['draft']))
        r.continue_()

    p.route('**/*', intercept)
    p.goto(site+'/admin/')
    p.fill('[name=email]', owner+'@example.invalid')
    p.click('#access [type=submit]')
    p.wait_for_selector('[name=code]')
    p.click('#access [type=submit]')
    p.wait_for_selector('.hero')
    before = api('load')
    draft = before['draft']
    draft['artists'][0].update(bio='Approved '+mode, profileOK=True)
    draft['artists'][1].update(bio='Private unseen '+mode, profileOK=False, notes='Private note')
    draft['artists'][2].update(bio='Another approved '+mode, profileOK=True)
    draft['notice'] = 'Synthetic private notice '+mode
    saved = api('save', version=before['version'], draft=draft)
    old_public = saved['published']
    act('refresh')
    act('go','publish')
    if mode == 'withdraw':
        act('stage','hidden')
        act('confirmRelease')
        p.check('[name=approveRelease]')
        act('publish')
    else:
        act('selectProfiles')
        p.check(f'[name=profileArtist][value="{draft["artists"][0]["id"]}"]')
        act('reviewSelectedProfiles')
        for key in ('approveLinks','approveProfiles','approveRelease'):
            box=p.locator(f'[name={key}]')
            if box.count():
                box.check()
        act('publishSelectedProfiles')
    if mode=='held':
        for _ in range(50):
            if held: break
            p.wait_for_timeout(50)
        assert len(held)==1
        p.keyboard.press('Escape')
        expect(p.locator('#pop')).to_be_visible()
        response=held[0].fetch()
        assert response.status==200
        held.pop().abort('failed')

    expect(p.locator('#dlgtitle')).to_have_text('Check publication', timeout=3500)
    expect(p.locator('#dlgtitle')).to_be_focused()
    expect(p.locator('[data-act=publishSelectedProfiles]')).to_have_count(0)
    expect(p.locator('[data-act=publish]')).to_have_count(0)
    assert p.evaluate('document.querySelector("#pop").scrollWidth <= document.querySelector("#pop").clientWidth+1')
    actual=api('load')
    if mode=='dropped':
        assert actual['published']==old_public
    else:
        assert actual['published']['revision']==old_public['revision']+1
        if mode=='withdraw':
            assert actual['published']['stage']=='hidden'
        else:
            now=actual['published']
            assert now['notice']==old_public['notice'] and now['stage']==old_public['stage']
            assert now['artists'][0]['bio']=='Approved '+mode
            assert now['artists'][1:]==old_public['artists'][1:]
        assert actual['draft']==saved['draft']

    if mode=='superseded':
        actual=api('publish',version=actual['version'], stage='hidden')
    if mode=='laterdraft':
        latest=api('load')
        latest['draft']['artists'][4]['notes']='Separate later edit'
        actual=api('save',version=latest['version'],draft=latest['draft'])
    if mode=='retry':
        faults.append('partial')
        act('checkPublication')
        expect(p.locator('#releaseRecoveryStatus')).to_contain_text('could not')
    if mode=='expired':
        faults.append('expired')
        act('checkPublication')
        expect(p.locator('#dlgtitle')).to_have_text('Check your session')
        act('resumeSession')
        p.wait_for_selector('#pop',state='hidden')
        act('selectProfiles')
        expect(p.locator('#dlgtitle')).to_have_text('Check publication')
    if mode=='feeds':
        act('checkPublication')
        expect(p.locator('#releaseRecoveryStatus')).to_contain_text('Poster unavailable')
        expect(p.locator('#pop')).to_be_visible()
        act('close')
        p.wait_for_selector('#pop',state='hidden')
        act('selectProfiles')
        expect(p.locator('#dlgtitle')).to_have_text('Check publication')
        intercept.ready=True
    if mode=='race':
        act('checkPublication')
        expect(p.locator('#releaseRecoveryStatus')).to_contain_text('changed during verification')
        assert len(changed)==1
        actual=changed[0]
    if mode=='cancelcheck':
        faults.append('held')
        act('checkPublication')
        for _ in range(50):
            if held: break
            p.wait_for_timeout(50)
        assert len(held)==1
        p.keyboard.press('Escape')
        p.wait_for_selector('#pop',state='hidden')
        expect(p.locator('#pendingPublication')).to_be_visible()
        held.pop().continue_()
        p.wait_for_load_state('networkidle')
        expect(p.locator('#pop')).to_be_hidden()
        act('openPublicationCheck')
        expect(p.locator('#dlgtitle')).to_have_text('Check publication')
    act('checkPublication')
    p.wait_for_selector('#pop',state='hidden')
    p.wait_for_selector('#feedResult[data-result=ok]')
    result=p.locator('#feedResult').inner_text()
    if mode=='dropped':
        assert 'No new public release was visible' in result
        assert actual['published']==old_public
    elif mode=='superseded':
        assert 'differs from the reviewed release' in result
    else:
        assert 'matches the reviewed release' in result
    assert api('load')==actual
    assert p.request.get(site+'/api/lineup').json()==actual['published']
    assert sum(a in ('publishProfiles','publish') for a in calls)==1, calls
    assert not errors, errors
    ctx.close()
    print('PASS', mode, width, 'single explicit publish; exact current release; private draft preserved')


if __name__ == '__main__':
    for i, mode in enumerate(('partial','lost','dropped','different','actor','superseded','laterdraft','retry','expired','feeds','held','withdraw','race','cancelcheck')):
        with socket.socket() as sock:
            sock.bind(('127.0.0.1',0))
            port=str(sock.getsockname()[1])
        site='http://127.0.0.1:'+port
        server=subprocess.Popen(['node','tools/rehearse.mjs'], stdout=subprocess.PIPE,
                                env={**os.environ,'PORT':port})
        try:
            assert site+'/admin/' in server.stdout.readline().decode()
            with sync_playwright() as pw:
                browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
                try:
                    exercise(browser,site,mode,(320,390,768,1440)[i%4],('dene','joel')[i%2])
                finally:
                    browser.close()
        finally:
            server.terminate()
            server.wait(timeout=10)

"""Reject incomplete, stale and wrong-owner workspace reads without dropping local edits."""
import copy
import os
import socket
import subprocess
from playwright.sync_api import expect, sync_playwright


def exercise(browser, site, width, owner):
    p = browser.new_page(viewport={'width': width, 'height': 860},
                         service_workers='block', reduced_motion='reduce')
    p.set_default_timeout(5000)
    faults, calls, errors = [], [], []
    p.on('pageerror', lambda e: errors.append(str(e)))

    def route(r):
        if not r.request.url.startswith(site+'/'):
            return r.abort()
        if r.request.url == site+'/api/backstage':
            action = r.request.post_data_json['action']
            calls.append(action)
            if faults and action == faults[0][0]:
                _, response = faults.pop(0)
                if response == 'expired':
                    return r.fulfill(status=401, json={'error': 'Sign in to open Backstage.'})
                return r.fulfill(status=200, json=response)
        r.continue_()

    def act(key, value=None):
        suffix = f'[data-val="{value}"]' if value else ''
        p.locator(f'[data-act="{key}"]{suffix}:visible').first.click()

    def api(action, **data):
        response = p.request.post(site+'/api/backstage', headers={'Origin': site},
                                  data={'action': action, **data})
        assert response.status == 200, response.status
        return response.json()

    p.route('**/*', route)
    p.goto(site+'/admin/')
    p.fill('[name=email]', owner+'@example.invalid')
    p.click('#access [type=submit]')
    p.wait_for_selector('[name=code]')
    p.click('#access [type=submit]')
    p.wait_for_selector('.hero')
    # Advance the synthetic saved version so a regressing version is plausible.
    original = api('load')
    original['draft']['artists'][0]['notes'] = 'Saved synthetic note'
    saved = api('save', version=original['version'], draft=original['draft'])
    act('refresh')
    expect(p.locator('[data-act=refresh]')).to_be_enabled()
    feed = p.request.get(site+'/api/lineup').body()
    partial = {'actor': saved['actor'], 'version': saved['version']}
    nested = copy.deepcopy(saved)
    del nested['draft']['artists'][0]['notes']
    nested['version'] += 1
    stale_public = copy.deepcopy(saved)
    stale_public['published']['revision'] -= 1
    different = copy.deepcopy(saved)
    different['draft']['artists'][0]['notes'] = 'False same-version content'
    stale = copy.deepcopy(saved)
    stale['version'] -= 1
    for bad in (partial, nested, stale, stale_public, different):
        faults.append(('load', bad))
        act('refresh')
        expect(p.locator('#alert')).to_contain_text('saved workspace')
        expect(p.locator('[data-act=refresh]')).to_be_enabled()
        act('go', 'artists')
        expect(p.locator('#find')).to_be_visible()
        act('edit', saved['draft']['artists'][0]['id'])
        expect(p.locator('[name=notes]')).to_have_value('Saved synthetic note')
        act('go', 'home')
        expect(p.locator('.hero')).to_be_visible()
    act('refresh')
    expect(p.locator('.hero')).to_be_visible()
    print('PASS clean refresh refuses partial, nested, stale and contradictory snapshots', width, owner, flush=True)

    # Clean resume retains the prior view and modal on a failed response.
    faults.append(('load', 'expired'))
    act('refresh')
    expect(p.locator('#dlgtitle')).to_have_text('Check your session')
    for bad in (partial, stale, nested):
        faults.append(('load', bad))
        act('resumeSession')
        expect(p.locator('#modalmsg')).to_contain_text('saved workspace')
        expect(p.locator('#pop')).to_be_visible()
    wrong = {**saved, 'actor': 'Joel' if owner == 'dene' else 'Dene'}
    faults.append(('load', wrong))
    act('resumeSession')
    expect(p.locator('#dlgtitle')).to_have_text('Your owner session changed')
    act('resumeSession')
    expect(p.locator('#pop')).to_be_hidden()
    expect(p.locator('.hero')).to_be_visible()
    print('PASS clean resume retains view, rejects owner mismatch and retries', width, owner, flush=True)

    # Dirty edit: expired request, then partial response; no accidental save.
    act('go', 'artists')
    act('edit', saved['draft']['artists'][0]['id'])
    p.fill('[name=notes]', 'Unsaved synthetic note')
    faults.append(('save', 'expired'))
    act('save')
    expect(p.locator('#dlgtitle')).to_have_text('Check your session')
    faults.append(('load', partial))
    act('resumeSession')
    expect(p.locator('#modalmsg')).to_contain_text('saved workspace')
    expect(p.locator('[name=notes]')).to_have_value('Unsaved synthetic note')
    expect(p.locator('#pop')).to_be_visible()
    act('resumeSession')
    expect(p.locator('#pop')).to_be_hidden()
    expect(p.locator('[name=notes]')).to_have_value('Unsaved synthetic note')
    assert api('load') == saved
    act('save')
    expect(p.locator('[data-act=refresh]')).to_be_visible()
    saved = api('load')
    assert saved['draft']['artists'][0]['notes'] == 'Unsaved synthetic note'
    print('PASS dirty resume preserves working edit; explicit save only', width, owner, flush=True)

    # No fabricated review URL or success acknowledgement on incomplete write.
    act('edit', saved['draft']['artists'][0]['id'])
    faults.append(('invite', {'actor': saved['actor'], 'version': saved['version']+1}))
    act('invite')
    expect(p.locator('#alert')).to_contain_text('Could not confirm')
    expect(p.locator('#privateLink')).to_have_count(0)
    expect(p.locator('[name=notes]')).to_have_value('Unsaved synthetic note')
    assert api('load') == saved
    act('go', 'home')
    act('refresh')
    expect(p.locator('.hero')).to_be_visible()
    assert p.request.get(site+'/api/lineup').body() == feed
    assert not faults and not errors, (faults, errors)
    assert calls.count('login') == 1 and calls.count('verify') == 1
    assert calls.count('save') == 2 and calls.count('invite') == 1
    assert not set(calls) & {'publish','publishProfiles','upload','accept','revoke'}
    print('PASS incomplete link write not adopted; no extra mutation or guest change', width, owner, flush=True)
    p.close()


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    try:
        for width, owner in ((320, 'dene'), (390, 'joel'), (768, 'dene'), (1440, 'joel')):
            with socket.socket() as sock:
                sock.bind(('127.0.0.1', 0))
                port = str(sock.getsockname()[1])
            site = 'http://127.0.0.1:'+port
            server = subprocess.Popen(['node','tools/rehearse.mjs'], stdout=subprocess.PIPE,
                                      env={**os.environ, 'PORT': port})
            try:
                assert site+'/admin/' in server.stdout.readline().decode()
                exercise(browser, site, width, owner)
            finally:
                server.terminate()
                server.wait(timeout=10)
    finally:
        browser.close()

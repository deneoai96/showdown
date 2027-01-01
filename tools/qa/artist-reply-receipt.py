"""Uncertain organiser artist-reply receipts, local synthetic loopback only."""
import copy
import os
import socket
import subprocess
from playwright.sync_api import expect, sync_playwright


def exercise(browser, site, width, owner, mode):
    p = browser.new_page(viewport={'width': width, 'height': 860},
                         has_touch=width <= 390, service_workers='block',
                         reduced_motion='reduce')
    p.set_default_timeout(6000)
    errors, writes, reads = [], [], []
    p.on('pageerror', lambda error: errors.append(str(error)))
    p.route('**/*', lambda r: r.continue_() if r.request.url.startswith(site+'/') else r.abort())

    def act(key, value=None):
        suffix = f'[data-val="{value}"]' if value else ''
        p.locator(f'[data-act="{key}"]{suffix}:visible').first.click()

    def call(action, **data):
        r = p.request.post(site+'/api/backstage', headers={'Origin': site},
                           data={'action': action, **data})
        assert r.status == 200, (action, r.status)
        return r.json()

    p.goto(site+'/admin/')
    p.fill('[name=email]', owner+'@example.invalid')
    p.click('#access [type=submit]')
    p.wait_for_selector('[name=code]')
    p.click('#access [type=submit]')
    p.wait_for_selector('.hero')
    original = call('load')
    feed = p.request.get(site+'/api/lineup').body()
    a, other = original['draft']['artists'][:2]
    a.update(city='Original synthetic city', bio='Original synthetic bio', photo='', credit='',
             nameOK=True, profileOK=True, photoOK=True, notes='Private note', owner='Joel',
             round=3, start=400, end=420, locked=True)
    other['notes'] = 'Independent artist private note'
    aid, bid = a['id'], other['id']
    saved = call('save', version=original['version'], draft=original['draft'])
    invite = call('invite', artist=aid, version=saved['version'])
    token = invite['secret']
    second = call('invite', artist=bid, version=invite['version'])
    base_profile = call('artistRead', token=token)['profile']
    second['draft']['artists'][0]['city'] = 'Saved organiser city'
    call('save', version=second['version'], draft=second['draft'])
    call('artistSubmit', token=token, approve=True,
         profile={**base_profile, 'city':'Artist reply city', 'bio':'Artist reply bio'})
    base = call('load')
    expected = copy.deepcopy(base['draft'])
    expected['artists'][0].update(bio='Artist reply bio', profileOK=False)
    state = {'inject': True, 'bad_read': True}
    held = []

    def intercept(route):
        request = route.request
        if request.url != site+'/api/backstage':
            return route.fallback()
        data = request.post_data_json
        if data['action'] in ('accept', 'load'):
            assert data.get('expectedOwner') == owner.capitalize()
        if data['action'] == 'load':
            reads.append(data)
            if state.get('checking') and state['bad_read']:
                state['bad_read'] = False
                return route.fulfill(status=503, json={'error':'Fixture read unavailable'})
            if state.pop('wrong_read', False):
                result = call('load')
                result['actor'] = 'Joel' if owner == 'dene' else 'Dene'
                return route.fulfill(status=200, json=result)
            if state.pop('stale_read', False):
                return route.fulfill(status=200, json=base)
            if state.pop('hold_read', False):
                held.append((route, base))
                return
        if data['action'] == state.get('bad_link_action'):
            state.pop('bad_link_action')
            result = call('load')
            result['version'] += 1
            result['draft']['artists'][1]['notes'] = 'False link receipt note'
            if data['action'] == 'invite':
                result['secret'] = 'a'*64
                result['invites'].append({'artist': aid, 'expires': 2000000000000,
                                          'changed': False, 'suggestion': None})
            else:
                result['invites'] = [i for i in result['invites'] if i['artist'] != bid]
            return route.fulfill(status=200, json=result)
        if data['action'] != 'accept':
            return route.continue_()
        writes.append(data)
        if not state['inject']:
            return route.continue_()
        state['inject'] = False
        if mode == 'uncommitted':
            result = copy.deepcopy(base)
            result['version'] += 1
            result['invites'] = [i for i in result['invites'] if i['artist'] != aid]
            result['draft'] = copy.deepcopy(expected)
        else:
            response = route.fetch()
            assert response.status == 200
            result = response.json()
            assert result['draft'] == expected and result['version'] == base['version']+1
            if mode == 'lost':
                return route.abort()
            if mode == 'wrong-owner':
                result['actor'] = 'Joel' if owner == 'dene' else 'Dene'
            if mode == 'later':
                latest = call('load')
                latest['draft']['artists'][1]['notes'] = 'New independent saved note'
                call('save', version=latest['version'], draft=latest['draft'])
        # Coherent version, roster and public release, but wrong content.
        result['draft']['artists'][1]['notes'] = 'False unrelated note in receipt'
        return route.fulfill(status=200, json=result)

    p.route('**/*', intercept)
    act('refresh')
    act('go', 'artists')
    act('edit', aid)
    act('suggestion')
    p.check('[name=reply-city][value=saved]')
    expect(p.locator('[name=reply-bio][value=artist]')).to_be_checked()
    act('accept')
    # Main closes the dialog and falsely reports success here despite the
    # structurally valid but contradictory acknowledgement.
    try:
        expect(p.locator('#replyReceiptStatus')).to_be_visible(timeout=3500)
    except AssertionError:
        raise AssertionError(f'UNVERIFIED REPLY RECEIPT ADOPTED {mode} {owner} {width}px; writes={len(writes)}')
    assert len(writes) == 1
    expect(p.locator('[name=bio]')).to_have_value('Original synthetic bio')
    expect(p.locator('[name=reply-city][value=saved]')).to_be_checked()
    expect(p.locator('#resolveReply [data-act=accept]')).to_be_hidden()
    # Close and reopen the comparison without another mutation or lost choice.
    act('close')
    expect(p.locator('#pop')).to_be_hidden()
    act('suggestion')
    expect(p.locator('#replyReceiptStatus')).to_be_visible()
    expect(p.locator('[name=reply-city][value=saved]')).to_be_checked()
    assert len(writes) == 1
    state['checking'] = True
    act('checkReplyReceipt')
    expect(p.locator('#replyReceiptStatus')).to_contain_text('Could not check')
    assert len(writes) == 1
    if mode == 'wrong-owner':
        state['wrong_read'] = True
        act('checkReplyReceipt')
        expect(p.locator('#replyReceiptStatus')).to_contain_text('original owner')
        expect(p.locator('#replyReceiptSignIn')).to_be_visible()
        assert len(writes) == 1
    if mode == 'uncommitted':
        state['hold_read'] = True
        act('checkReplyReceipt')
        expect(p.locator('#replyReceiptStatus')).to_contain_text('Checking')
        assert len(held) == 1
        p.locator('#pop .dialog-head [data-act=close]').tap()
        expect(p.locator('#pop')).to_be_hidden()
        route, result = held.pop()
        route.fulfill(status=200, json=result)
        p.wait_for_timeout(150)
        act('suggestion')
        expect(p.locator('#replyReceiptStatus')).to_be_visible()
        assert len(writes) == 1
    act('checkReplyReceipt')
    if mode == 'uncommitted':
        expect(p.locator('#resolveReply [data-act=accept]')).to_be_visible()
        expect(p.locator('[name=reply-city][value=saved]')).to_be_checked()
        assert call('load')['version'] == base['version']
        act('accept')
        expect(p.locator('#pop')).to_be_hidden()
        assert len(writes) == 2  # only explicit retry after checking
    elif mode == 'later':
        expect(p.locator('#replyReceiptStatus')).to_contain_text('different')
        expect(p.locator('#resolveReply [data-act=accept]')).to_be_hidden()
        assert len(writes) == 1
        state['stale_read'] = True
        act('reloadReplyReceipt')
        expect(p.locator('#replyReceiptStatus')).to_contain_text('Could not check')
        assert len(writes) == 1
        act('reloadReplyReceipt')
        expect(p.locator('#pop')).to_be_hidden()
        assert len(writes) == 1
    else:
        expect(p.locator('#pop')).to_be_hidden()
        assert len(writes) == 1
    expect(p.locator('[name=bio]')).to_have_value('Artist reply bio')
    expect(p.locator('[name=city]')).to_have_value('Saved organiser city')
    latest = call('load')
    if mode == 'later':
        expected['artists'][1]['notes'] = 'New independent saved note'
    assert latest['draft'] == expected
    assert latest['version'] == base['version'] + (2 if mode == 'later' else 1)
    assert [i['artist'] for i in latest['invites']] == [bid]
    if mode == 'committed':
        # Other link mutations share the complete-draft receipt validation.
        act('go', 'artists')
        act('edit', bid)
        state['bad_link_action'] = 'revoke'
        p.once('dialog', lambda dialog: dialog.accept())
        act('revoke')
        expect(p.locator('#alert')).to_contain_text('Could not confirm')
        expect(p.locator('[name=notes]')).to_have_value('Independent artist private note')
        expect(p.locator('[data-act=revoke]')).to_be_visible()
        act('go', 'artists')
        act('edit', aid)
        state['bad_link_action'] = 'invite'
        p.locator('[data-act=invite]').focus()
        p.keyboard.press('Enter')
        expect(p.locator('[data-act=invite]')).to_be_enabled()
        assert 'bad_link_action' not in state
        expect(p.locator('#alert')).to_contain_text('Could not confirm')
        expect(p.locator('#privateLink')).to_have_count(0)
        assert call('load') == latest
        print('PASS contradictory invite/revoke receipts do not change the displayed draft or expose a fabricated link', flush=True)
    assert p.request.get(site+'/api/lineup').body() == feed
    assert p.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    assert not errors, errors
    p.context.close()
    print(f'PASS {mode} {owner} {width}px: checked receipt, preserved choices and unrelated draft, no automatic replay', flush=True)


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for width, owner, mode in [(320,'dene','committed'), (390,'joel','uncommitted'),
                                       (768,'dene','lost'), (1440,'joel','later'), (390,'dene','wrong-owner')]:
                with socket.socket() as sock:
                    sock.bind(('127.0.0.1',0))
                    port = str(sock.getsockname()[1])
                site = 'http://127.0.0.1:'+port
                server = subprocess.Popen(['node','tools/rehearse.mjs'], stdout=subprocess.PIPE,
                                          env={**os.environ, 'PORT':port})
                try:
                    assert site+'/admin/' in server.stdout.readline().decode()
                    exercise(browser, site, width, owner, mode)
                finally:
                    server.terminate()
                    server.wait(timeout=10)
        finally:
            browser.close()
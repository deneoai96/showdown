"""Recover an ambiguous owner OTP response using only disposable local accounts."""
import os
import socket
import subprocess
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright


def exercise(browser, site, width, mode):
    context = browser.new_context(viewport={'width': width, 'height': 860},
                                  service_workers='block', reduced_motion='reduce')
    p = context.new_page()
    p.set_default_timeout(7000)
    calls, faults, held, errors = [], [], [], []
    p.on('pageerror', lambda error: errors.append(str(error)))
    verify_fault = [mode]

    def route(r):
        url = urlsplit(r.request.url)
        if url.netloc != urlsplit(site).netloc:
            errors.append('Unexpected external request')
            return r.abort()
        if url.path == '/api/backstage':
            action = r.request.post_data_json['action']
            calls.append(action)
            if action == 'verify' and verify_fault:
                fault = verify_fault.pop(0)
                if fault == 'committed':
                    res = r.fetch()
                    assert res.status == 200
                    # A legacy successful acknowledgement lacks the actor and
                    # must also enter explicit recovery before any load.
                    return r.fulfill(response=res, json={'ok': True} if width == 1440 else {})
                if fault == 'held':
                    held.append(r)
                    return
                if fault == 'lost':
                    previous = context.cookies()
                    res = r.fetch()
                    assert res.status == 200
                    context.clear_cookies()
                    context.add_cookies(previous)
                    return r.abort('failed')
                return r.abort('failed')
            if action == 'sessionStatus' and faults:
                fault = faults.pop(0)
                if fault == '503':
                    return r.fulfill(status=503, json={'error': 'Synthetic outage'})
                if fault == 'proxy401':
                    return r.fulfill(status=401, body='<h1>Unavailable</h1>', content_type='text/html')
                return r.fulfill(json={'actor': 'Unknown'})
        return r.continue_()

    p.route('**/*', route)
    p.goto(site+'/admin/')
    expect(p.locator('[name=email]')).to_be_visible()
    p.fill('[name=email]', 'dene@example.invalid')
    p.click('#access [type=submit]')
    field = p.locator('[name=code]')
    expect(field).to_be_visible()
    code = field.input_value()
    p.click('#access [type=submit]')
    if mode == 'held':
        for _ in range(40):
            if held:
                break
            p.wait_for_timeout(50)
        assert len(held) == 1
        expect(field).to_be_disabled()
        p.locator('#access').evaluate("el=>el.dispatchEvent(new Event('submit',{cancelable:true,bubbles:true}))")
        expect(p.get_by_role('button', name='Use another address')).to_be_disabled()
        assert calls == ['load','login','verify']
        held.pop().abort('failed')
    recovery = p.locator('#verifyRecovery')
    expect(recovery).to_be_visible()
    expect(p.locator('#verifyRecoveryTitle')).to_be_focused()
    expect(p.locator('[name=code]')).to_have_count(0)
    expect(p.locator('.hero')).to_have_count(0)
    assert p.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    assert p.evaluate('localStorage.length === 0 && sessionStorage.length === 0')
    assert calls == ['load','login','verify']
    check = p.get_by_role('button', name='Check current sign-in')
    if mode == 'committed':
        # Faults must not be treated as a definitive unauthenticated session.
        faults.extend(['503','proxy401','malformed'])
        for _ in range(3):
            check.click()
            expect(p.locator('#verifyRecoveryStatus')).to_contain_text('Could not check')
            expect(p.get_by_role('button', name='Enter code again')).to_have_count(0)
            expect(check).to_be_enabled()
        check.click()
        dene = p.get_by_role('button', name='Continue as Dene')
        expect(dene).to_be_visible()
        expect(p.locator('.hero')).to_have_count(0)
        # Simulate another tab changing the browser's active owner before
        # the first tab confirms. A stale confirmation must not reveal drafts.
        req = context.request
        login = req.post(site+'/api/backstage', headers={'Origin': site},
                         data={'action':'login','email':'joel@example.invalid'})
        assert login.status == 200
        other = req.post(site+'/api/backstage', headers={'Origin': site},
                         data={'action':'verify','code':login.headers['x-rehearsal-code']})
        assert other.status == 200
        before = req.post(site+'/api/backstage', headers={'Origin':site},
                          data={'action':'load'}).json()
        feed = req.get(site+'/api/lineup').body()
        dene.click()
        expect(p.locator('#verifyRecoveryStatus')).to_contain_text('Could not open')
        expect(p.locator('.hero')).to_have_count(0)
        check.click()
        expect(p.get_by_role('button', name='Continue as Joel')).to_be_visible()
        p.get_by_role('button', name='Continue as Joel').click()
        expect(p.locator('.hero')).to_be_visible()
        assert req.post(site+'/api/backstage',headers={'Origin':site},data={'action':'load'}).json() == before
        assert req.get(site+'/api/lineup').body() == feed
        assert calls == ['load','login','verify']+['sessionStatus']*4+['load','sessionStatus','load']
    else:
        check.click()
        expect(p.locator('#verifyRecoveryStatus')).to_contain_text('No active session')
        p.get_by_role('button', name='Enter code again').click()
        expect(field).to_be_visible()
        expect(field).to_have_value('')
        expect(field).to_be_focused()
        field.fill(code)
        p.click('#access [type=submit]')
        if mode == 'lost':
            expect(p.locator('#signerror')).to_contain_text('already used')
            expect(p.locator('.hero')).to_have_count(0)
            assert calls == ['load','login','verify','sessionStatus','verify']
        else:
            expect(p.locator('.hero')).to_be_visible()
            assert calls == ['load','login','verify','sessionStatus','verify','load']
    assert calls.count('login') == 1
    assert not errors, errors
    context.close()
    print(f'PASS {width}px: {mode}, no silent OTP replay or email, explicit owner and safe recovery')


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
                for width, mode in [(320,'committed'),(390,'held'),(768,'lost'),(1440,'committed')]:
                    exercise(browser, site, width, mode)
            finally:
                browser.close()
    finally:
        server.terminate()
        server.wait(timeout=10)

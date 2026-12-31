"""Confirmed OTP identity remains bound through a failed workspace read and retry."""
import os
import socket
import subprocess
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright


def exercise(browser, site, width):
    context = browser.new_context(viewport={'width': width, 'height': 860},
                                  service_workers='block', reduced_motion='reduce')
    p = context.new_page()
    p.set_default_timeout(6000)
    actor, other = ('Dene', 'Joel') if width in (320, 768) else ('Joel', 'Dene')
    actions, loads, errors, faults = [], [], [], ['pass', 'other-initial' if width == 768 else '503']
    wrong_snapshot = None
    p.on('pageerror', lambda error: errors.append(str(error)))

    def route(r):
        url = urlsplit(r.request.url)
        if url.netloc != urlsplit(site).netloc:
            errors.append('Unexpected external request')
            return r.abort()
        if url.path == '/api/backstage':
            data = r.request.post_data_json
            actions.append(data['action'])
            if data['action'] == 'load':
                loads.append(data.get('expectedOwner'))
                if faults:
                    fault = faults.pop(0)
                    if fault == '503':
                        return r.fulfill(status=503, json={'error': 'Synthetic outage'})
                    if fault == 'other-initial':
                        res = r.fetch()
                        assert res.status == 200
                        return r.fulfill(response=res, json={**res.json(), 'actor': other})
                    if fault == 'other':
                        return r.fulfill(json=wrong_snapshot)
        return r.continue_()

    def api(action, **fields):
        return context.request.post(site+'/api/backstage', headers={'Origin':site},
                                    data={'action': action, **fields})

    def switch(name):
        challenge = api('login', email=name.lower()+'@example.invalid')
        assert challenge.status == 200
        assert challenge.json() == {'ok': True}
        verification = api('verify', code=challenge.headers['x-rehearsal-code'])
        assert verification.status == 200
        return api('load').json()

    p.route('**/*', route)
    p.goto(site+'/admin/')
    expect(p.locator('[name=email]')).to_be_visible()
    p.fill('[name=email]', actor.lower()+'@example.invalid')
    p.click('#access [type=submit]')
    expect(p.locator('[name=code]')).to_be_visible()
    p.click('#access [type=submit]')
    retry = p.get_by_role('button', name='Retry connection')
    expect(retry).to_be_visible()
    expect(p.locator('#ownerLoadStatus')).to_contain_text('No new sign-in code')
    initial = api('load').json()
    assert initial['actor'] == actor
    original_cookies = context.cookies()
    feed = context.request.get(site+'/api/lineup').body()

    # Another tab signs in under the other approved group during the outage.
    wrong_snapshot = switch(other)
    assert wrong_snapshot['actor'] == other
    retry.click()
    expect(p.locator('#ownerLoadStatus')).to_contain_text('different owner')
    expect(p.locator('.frame')).to_have_count(0)
    expect(p.locator('[name=code]')).to_have_count(0)
    expect(p.get_by_role('button', name='Start again')).to_be_visible()
    expect(retry).to_be_enabled()
    # The UI also verifies the actor of a well-formed successful response.
    context.clear_cookies()
    context.add_cookies(original_cookies)
    assert api('load').json() == initial
    faults.append('other')
    retry.click()
    expect(p.locator('#ownerLoadStatus')).to_contain_text('different owner')
    expect(p.locator('.frame')).to_have_count(0)
    if width == 1440:
        # Starting over must not request an email or re-verify automatically.
        p.get_by_role('button', name='Start again').click()
        expect(p.locator('[name=email]')).to_be_visible()
        expect(p.locator('[name=email]')).to_be_focused()
        expect(p.locator('[name=code]')).to_have_count(0)
        assert loads == [None, actor, actor, actor], loads
        assert actions == ['load','login','verify','load','load','load'], actions
    else:
        retry.click()
        expect(p.locator('.hero')).to_be_visible()
        expect(p.locator('#view h1')).to_be_focused()
        assert loads == [None, actor, actor, actor, actor], loads
        assert actions == ['load','login','verify','load','load','load','load'], actions
    assert api('load').json() == initial
    assert context.request.get(site+'/api/lineup').body() == feed
    assert p.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    assert p.evaluate('localStorage.length === 0 && sessionStorage.length === 0')
    assert not errors, errors
    context.close()
    print(f'PASS {width}px: {actor} verified, other-owner cookie rejected, wrong-actor snapshot rejected, safe retry or restart without replay')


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
                for width in (320,390,768,1440):
                    exercise(browser, site, width)
            finally:
                browser.close()
    finally:
        server.terminate()
        server.wait(timeout=10)

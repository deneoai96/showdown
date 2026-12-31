"""Owner workspace cold-load and post-OTP recovery with a disposable rehearsal server."""
import os
import socket
import subprocess
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright


def page(context, site, faults):
    p = context.new_page()
    p.set_default_timeout(6000)
    actions, errors, held = [], [], []
    p.on('pageerror', lambda error: errors.append(str(error)))

    def route(r):
        u = urlsplit(r.request.url)
        if u.netloc != urlsplit(site).netloc:
            errors.append('Unexpected external request')
            return r.abort()
        if u.path == '/api/backstage':
            action = r.request.post_data_json['action']
            actions.append(action)
            if action == 'load' and faults:
                failure = faults.pop(0)
                if failure == 'net':
                    return r.abort('failed')
                if failure == 'hold':
                    held.append(r)
                    return
                if failure == 'html401':
                    return r.fulfill(status=401, content_type='text/html', body='<h1>Unavailable</h1>')
                if failure == 'malformed':
                    return r.fulfill(json={'actor': 'Dene', 'version': 1, 'draft': {}})
                if failure == 'null':
                    return r.fulfill(json=None, content_type='application/json', body='null')
                if isinstance(failure, dict):
                    return r.fulfill(json=failure)
                if isinstance(failure, int):
                    return r.fulfill(status=failure, json={'error': 'Synthetic read problem'})
        return r.continue_()

    p.route('**/*', route)
    return p, actions, errors, held


def sign_in(p, site, owner):
    p.goto(site + '/admin/')
    expect(p.locator('#access [name=email]')).to_be_visible()
    p.fill('[name=email]', owner+'@example.invalid')
    p.click('#access [type=submit]')
    expect(p.locator('#access [name=code]')).to_be_visible()
    p.click('#access [type=submit]')


def desk(p, site):
    r = p.request.post(site+'/api/backstage', headers={'Origin': site}, data={'action': 'load'})
    assert r.status == 200
    return r.json()


def blocked(p, retry, status):
    expect(retry).to_be_visible()
    expect(retry).to_be_enabled()
    expect(p.locator('#ownerLoadStatus')).to_contain_text(status)
    expect(p.locator('#access')).to_have_count(0)
    expect(p.locator('.frame')).to_have_count(0)
    assert p.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    assert p.evaluate('localStorage.length === 0 && sessionStorage.length === 0')


def verify(browser, site, width):
    context = browser.new_context(viewport={'width': width, 'height': 860},
                                  service_workers='block', reduced_motion='reduce')
    # Real synthetic OTP flow. Failure after success must not ask for a consumed code.
    p, actions, errors, held = page(context, site, ['pass', 503, 'hold'])
    owner = 'dene' if width in (320, 768) else 'joel'
    sign_in(p, site, owner)
    retry = p.get_by_role('button', name='Retry connection')
    blocked(p, retry, 'No new sign-in code')
    assert actions == ['load', 'login', 'verify', 'load']
    initial = desk(p, site)
    feed = p.request.get(site+'/api/lineup').body()
    retry.click()
    for _ in range(40):
        if held:
            break
        p.wait_for_timeout(50)
    assert len(held) == 1
    expect(retry).to_be_disabled()
    expect(p.locator('#ownerLoadStatus')).to_contain_text('Checking')
    expect(p.locator('#access')).to_have_count(0)
    # A double activation during an in-flight check cannot trigger another request.
    retry.evaluate('el => el.click()')
    assert actions == ['load', 'login', 'verify', 'load', 'load']
    held.pop().continue_()
    expect(p.locator('.hero')).to_be_visible()
    assert desk(p, site) == initial
    assert not errors
    # A separate tab sharing the already valid owner cookie sees transport, rate
    # limit, malformed and non-Backstage authentication errors before recovering.
    wrong_owner = {**initial, 'actor': 'Unrecognised owner'}
    bad_roster = {**initial, 'published': {**initial['published'], 'artists': []}}
    q, calls, errs, held2 = page(context, site,
                                  ['net', 429, 'html401', 'malformed', 'null', wrong_owner, bad_roster])
    q.goto(site+'/admin/')
    again = q.get_by_role('button', name='Retry connection')
    for message in ('No new sign-in code', 'Wait', 'No new sign-in code',
                    'No new sign-in code', 'No new sign-in code',
                    'No new sign-in code', 'No new sign-in code'):
        blocked(q, again, message)
        again.click()
    expect(q.locator('.hero')).to_be_visible()
    expect(q.locator('#view h1')).to_be_focused()
    assert calls == ['load'] * 8
    assert desk(q, site) == initial
    assert q.request.get(site+'/api/lineup').body() == feed
    assert not errs and not held2
    # Expired/absent session is still handled by the ordinary sign-in gate.
    context.close()
    fresh = browser.new_context(viewport={'width': width, 'height': 860},
                                service_workers='block', reduced_motion='reduce')
    r, denied, errors3, _ = page(fresh, site, ['net'])
    r.goto(site+'/admin/')
    button = r.get_by_role('button', name='Retry connection')
    blocked(r, button, 'No new sign-in code')
    button.click()
    expect(r.locator('#access [name=email]')).to_be_visible()
    expect(r.locator('[name=email]')).to_be_focused()
    assert denied == ['load','load']
    # Incorrect codes still stay on the normal OTP gate, without any new email.
    r.fill('[name=email]', owner+'@example.invalid')
    r.click('#access [type=submit]')
    field = r.locator('[name=code]')
    expect(field).to_be_visible()
    correct = field.input_value()
    field.fill('11111111' if correct != '11111111' else '22222222')
    r.click('#access [type=submit]')
    expect(r.locator('#signerror')).to_contain_text('incorrect')
    expect(field).to_be_visible()
    expect(r.locator('#ownerLoadRetry')).to_have_count(0)
    assert denied == ['load','load','login','verify']
    assert not errors3
    fresh.close()
    print(f'PASS {width}px: consumed OTP, valid session retries, malformed responses, rate limit, single in-flight read, real 401, unchanged draft and public feed')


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
                    verify(browser, site, width)
            finally:
                browser.close()
    finally:
        server.terminate()
        server.wait(timeout=10)

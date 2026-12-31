"""Interrupted first sign-in step. Local aliases and stub mail only."""
import os
import socket
import subprocess
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright


def exercise(browser, site, width, mode, account):
    ctx = browser.new_context(viewport={'width': width, 'height': 840},
                              service_workers='block', reduced_motion='reduce')
    page = ctx.new_page()
    page.set_default_timeout(5500)
    calls, codes, errors, held = [], [], [], []
    page.on('pageerror', lambda error: errors.append(str(error)))

    def intercept(route):
        url = urlsplit(route.request.url)
        if url.netloc != urlsplit(site).netloc:
            errors.append('External request')
            return route.abort()
        if url.path == '/api/backstage':
            action = route.request.post_data_json['action']
            calls.append(action)
            if action == 'login':
                if mode == 'held':
                    held.append(route)
                    return
                if mode == 'limited':
                    return route.fulfill(status=429, json={'error': 'Too many attempts. Please wait and retry.'})
                if mode == 'outage':
                    return route.fulfill(status=503, json={'error': 'Synthetic private provider detail'})
                if mode == 'offline':
                    return route.abort('failed')
                response = route.fetch()
                assert response.status == 200
                local = response.headers.get('x-rehearsal-code')
                if local:
                    codes.append(local)
                if mode == 'lost':
                    ctx.clear_cookies()
                    return route.abort('failed')
                # A cookie can reach the browser before an incomplete acknowledgement.
                return route.fulfill(response=response, json={'ok': False})
        route.continue_()

    page.route('**/*', intercept)
    page.goto(site + '/admin/')
    email = page.locator('[name=email]')
    email.fill(account.lower() + '@example.invalid')
    page.click('#access [type=submit]')
    if mode == 'held':
        for _ in range(40):
            if held:
                break
            page.wait_for_timeout(50)
        assert len(held) == 1
        expect(email).to_be_disabled()
        page.locator('#access').evaluate("el=>el.dispatchEvent(new Event('submit',{cancelable:true}))")
        held.pop().abort('failed')
    if mode == 'limited':
        expect(page.locator('#signerror')).to_contain_text('Too many attempts')
        expect(email).to_be_enabled()
        expect(page.locator('#requestRecovery')).to_have_count(0)
    else:
        box = page.locator('#requestRecovery')
        expect(box).to_be_visible(timeout=2500)
        expect(page.locator('#requestTitle')).to_be_focused()
        text = box.inner_text()
        assert all(v not in text for v in [account, '@', 'Synthetic private', *codes])
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
        expect(page.locator('.hero')).to_have_count(0)
        assert calls == ['load', 'login']
        if mode in ('committed', 'lost'):
            assert len(codes) == 1
            page.keyboard.press('Tab')
            expect(page.get_by_role('button', name='Enter received code')).to_be_focused()
            page.keyboard.press('Enter')
            field = page.locator('[name=code]')
            expect(field).to_be_focused()
            expect(field).to_have_value('')
            assert calls == ['load', 'login']
            field.fill(codes[0])
            page.click('#access [type=submit]')
            if mode == 'committed':
                expect(page.locator('.hero')).to_be_visible()
                assert calls == ['load', 'login', 'verify', 'load']
            else:
                expect(page.locator('#signerror')).to_contain_text('Check the code')
                expect(page.locator('.hero')).to_have_count(0)
                assert calls == ['load', 'login', 'verify']
        else:
            page.get_by_role('button', name='Back to sign-in').click()
            expect(email).to_be_focused()
            assert calls == ['load', 'login']
    assert calls.count('login') == 1 and not errors
    ctx.close()
    print(f'PASS {width}px {mode} with one explicit request')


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
                for args in [(320, 'committed', 'Dene'), (1440, 'committed', 'Joel'),
                             (390, 'lost', 'Joel'), (768, 'offline', 'Unknown'),
                             (390, 'outage', 'Unknown'), (320, 'held', 'Dene'),
                             (1440, 'limited', 'Joel'), (390, 'unknown', 'Unknown')]:
                    exercise(browser, site, *args)
            finally:
                browser.close()
    finally:
        server.terminate()
        server.wait(timeout=10)

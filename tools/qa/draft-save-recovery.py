"""Exercise ambiguous private saves against disposable local Backstage only."""
import json
import os
import socket
import subprocess
from playwright.sync_api import expect, sync_playwright


def exercise(browser, site, owner, width, mode):
    page = browser.new_page(viewport={'width': width, 'height': 820},
                            reduced_motion='reduce', service_workers='block')
    page.set_default_timeout(5500)
    calls, errors, held, checks = [], [], [], []
    page.on('pageerror', lambda error: errors.append(str(error)))

    def fetch(action, **extra):
        r = page.request.post(site+'/api/backstage', headers={'Origin': site},
                              data={'action': action, **extra})
        assert r.status == 200
        return r.json()

    def intercept(route):
        if not route.request.url.startswith(site+'/'):
            return route.abort()
        if route.request.url == site+'/api/backstage':
            action = route.request.post_data_json['action']
            calls.append(action)
            if action == 'save' and calls.count('save') == 1:
                if mode in ('lost', 'conflict', 'held', 'retry'):
                    return route.abort('failed')
                response = route.fetch()
                assert response.status == 200
                if mode == 'partial':
                    return route.fulfill(response=response, json={'ok': True})
                if mode == 'mismatch':
                    data = response.json()
                    data['draft']['artists'][0]['notes'] = 'Mismatched receipt'
                    return route.fulfill(response=response, json=data)
                if mode == 'actor':
                    data = response.json()
                    data['actor'] = 'Joel' if owner == 'dene' else 'Dene'
                    return route.fulfill(response=response, json=data)
                return route.abort('failed')
            if action == 'load' and 'save' in calls:
                checks.append(action)
                if mode == 'held':
                    held.append(route)
                    return
                if mode == 'retry' and len(checks) == 1:
                    return route.fulfill(status=200, json={})
        return route.continue_()

    def click(key, value=None):
        extra = f'[data-val="{value}"]' if value else ''
        page.locator(f'[data-act="{key}"]{extra}:visible').first.click()

    page.route('**/*', intercept)
    page.goto(site+'/admin/')
    page.fill('[name=email]', owner+'@example.invalid')
    page.click('#access [type=submit]')
    page.wait_for_selector('[name=code]')
    page.click('#access [type=submit]')
    page.wait_for_selector('.hero')
    before = fetch('load')
    feed = page.request.get(site+'/api/lineup').body()
    poster = page.request.get(site+'/lineup.json').body()
    click('go', 'artists')
    first = before['draft']['artists'][0]
    click('edit', first['id'])
    notes = 'Local private '+mode
    page.fill('[name=notes]', notes)
    click('save')
    title = page.locator('#dlgtitle')
    expect(title).to_have_text('Check draft save', timeout=3000)
    expect(title).to_be_focused()
    expect(page.locator('[name=notes]')).to_have_value(notes)
    assert calls.count('save') == 1 and not checks
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    assert page.locator('#pop').evaluate('el=>el.scrollWidth<=el.clientWidth+1')
    if mode == 'conflict':
        snapshot = fetch('load')
        snapshot['draft']['artists'][0]['notes'] = 'Concurrent private edit'
        fetch('save', draft=snapshot['draft'], version=snapshot['version'])
    if mode == 'partial':
        with page.expect_download() as download:
            click('backup')
        assert json.loads(download.value.path().read_text())['artists'][0]['notes'] == notes
    if mode == 'actor':
        # A subsequent owner change must not replace the current editor.
        fetch('logout')
        click('checkSave')
        expect(title).to_have_text('Check your session')
        expect(page.locator('[name=notes]')).to_have_value(notes)
    else:
        click('checkSave')
        if mode == 'held':
            for _ in range(40):
                if held:
                    break
                page.wait_for_timeout(50)
            assert len(held) == 1
            page.keyboard.press('Escape')
            page.wait_for_selector('#pop', state='hidden')
            held.pop().continue_()
            page.wait_for_load_state('networkidle')
            expect(page.locator('[name=notes]')).to_have_value(notes)
            expect(page.locator('[data-act=save]').first).to_be_visible()
            expect(page.locator('#pop')).to_be_hidden()
        elif mode in ('lost', 'retry'):
            if mode == 'retry':
                expect(page.locator('#modalmsg')).to_contain_text('Could not check')
                click('checkSave')
            expect(page.locator('#saveCheckStatus')).to_contain_text('has not advanced')
            assert fetch('load')['version'] == before['version']
            click('close')
            expect(page.locator('[name=notes]')).to_have_value(notes)
            assert calls.count('save') == 1
            click('save')
            expect(page.locator('[data-act=refresh]')).to_be_visible()
            assert fetch('load')['draft']['artists'][0]['notes'] == notes
        elif mode == 'conflict':
            expect(title).to_have_text('Review draft changes')
            expect(page.locator('#resolveDraft')).to_contain_text(notes)
            expect(page.locator('#resolveDraft')).to_contain_text('Concurrent private edit')
            assert fetch('load')['draft']['artists'][0]['notes'] == 'Concurrent private edit'
        else:
            expect(page.locator('[data-act=refresh]')).to_be_visible()
            expect(page.locator('#alert')).to_contain_text('matches')
            latest = fetch('load')
            assert latest['version'] == before['version'] + 1
            assert latest['draft']['artists'][0]['notes'] == notes
    assert calls.count('save') == (2 if mode in ('lost', 'retry') else 1)
    assert calls.count('login') == 1 and len(checks) == (2 if mode == 'retry' else 1)
    assert page.request.get(site+'/api/lineup').body() == feed
    assert page.request.get(site+'/lineup.json').body() == poster
    assert not errors, errors
    page.context.close()
    print(f'PASS {width}px {mode}, local edits protected, guest feeds unchanged')


if __name__ == '__main__':
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = str(sock.getsockname()[1])
    site = 'http://127.0.0.1:' + port
    server = subprocess.Popen(['node', 'tools/rehearse.mjs'], stdout=subprocess.PIPE,
                              env={**os.environ, 'PORT': port})
    try:
        assert site+'/admin/' in server.stdout.readline().decode()
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
            try:
                for i, case in enumerate(('partial', 'committed', 'lost', 'conflict',
                                          'actor', 'mismatch', 'retry', 'held')):
                    exercise(browser, site, ('dene', 'joel')[i % 2], (320, 1440, 768, 390)[i % 4], case)
            finally:
                browser.close()
    finally:
        server.terminate()
        server.wait(timeout=10)

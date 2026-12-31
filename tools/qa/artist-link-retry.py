"""Private artist link read recovery and ambiguous receipt checks."""
import json
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

ROOT = Path('dist').resolve()
BASE = 'https://showdown.test/admin/'
TOKEN = 'b' * 64
PROFILE = dict(name='Synthetic artist', bio='Original bio', city='Fixture city',
               genres='Fixture sound', listen='', instagram='', soundcloud='',
               spotify='', website='', credit='', photo='')


def exercise(browser, width, closed):
    context = browser.new_context(viewport={'width': width, 'height': 850},
                                  service_workers='block', reduced_motion='reduce')
    page = context.new_page()
    page.set_default_timeout(5000)
    reads, writes, checks, errors = [], [], [], []
    page.on('pageerror', lambda e: errors.append(str(e)))
    def intercept(route):
        req = route.request
        u = urlsplit(req.url)
        if u.hostname != 'showdown.test':
            errors.append('Unexpected host')
            return route.abort()
        if u.path == '/api/backstage':
            data = json.loads(req.post_data)
            assert req.method == 'POST' and data['token'] == TOKEN
            assert TOKEN not in req.url
            if data['action'] == 'artistRead':
                reads.append(data)
                if closed:
                    return route.fulfill(status=403, json={'error': 'Synthetic invalid link'})
                if len(reads) == 1:
                    return route.abort('failed')
                if len(reads) == 2:
                    return route.fulfill(json={'profile': {'name': 'Synthetic artist'}, 'jpeg': ''})
                if len(reads) == 3:
                    return route.fulfill(status=429, json={'error': 'Too many attempts'})
                return route.fulfill(json={'profile': PROFILE, 'jpeg': ''})
            if data['action'] == 'artistReceipt':
                assert set(data) == {'action', 'token'}
                checks.append(data)
                if closed:
                    return route.fulfill(json={'received': len(checks) > 1})
                if len(checks) == 1:
                    return route.abort('failed')
                if len(checks) == 2:
                    return route.fulfill(json={'received': 'true'})
                return route.fulfill(json={'received': len(checks) > 3})
            assert data['action'] == 'artistSubmit'
            writes.append(data)
            if len(writes) == 1:
                return route.abort('failed')
            return route.fulfill(status=403, json={'error': 'Synthetic link already used'})
        assert req.method == 'GET'
        p = (ROOT / u.path.lstrip('/')).resolve()
        if p.is_dir():
            p /= 'index.html'
        assert p.is_relative_to(ROOT)
        return route.fulfill(path=p)

    context.route('**/*', intercept)
    page.goto(BASE + '#review=' + TOKEN)
    expect(page).to_have_url(BASE)
    assert page.url == BASE and TOKEN not in page.content()
    expect(page.locator('#profile')).to_have_count(0)
    retry = page.get_by_role('button', name='Try opening again')
    if closed:
        expect(page.get_by_text('This private review link is unavailable.', exact=True)).to_be_visible()
        expect(retry).to_have_count(0)
        assert len(reads) == 1 and not writes
        check = page.get_by_role('button', name='Check receipt')
        check.click()
        expect(page.locator('#artistReceiptStatus')).to_contain_text('No receipt could be confirmed')
        check.click()
        expect(page.locator('#artistReceiptStatus')).to_contain_text('A reply for this link was received')
        expect(page.locator('#profile')).to_have_count(0)
        assert len(checks) == 2 and not writes
    else:
        for n in range(1, 4):
            expect(retry).to_be_enabled()
            assert len(reads) == n and not writes
            expect(page.locator('#profile')).to_have_count(0)
            if n == 3:
                expect(page.get_by_text('Too many attempts. Wait before trying again.', exact=True)).to_be_visible()
            retry.click()
        expect(page.locator('#profile')).to_be_visible()
        assert len(reads) == 4
        expect(page.locator('[name=bio]')).to_have_value(PROFILE['bio'])
        expect(page.locator('[name=approve]')).not_to_be_checked()
        page.locator('[name=bio]').fill('Edited fixture bio')
        page.locator('[name=approve]').check()
        submit = page.locator('[data-act=submitArtist]')
        submit.click()
        status = page.locator('#artistReceiptStatus')
        expect(status).to_contain_text('may already have your card')
        expect(submit).to_be_enabled()
        check = page.get_by_role('button', name='Check receipt')
        check.click()
        expect(status).to_contain_text('Receipt check unavailable')
        check.click()
        expect(status).to_contain_text('Receipt check unavailable')
        check.click()
        expect(status).to_contain_text('No receipt could be confirmed')
        assert len(writes) == 1
        submit.click()
        expect(status).to_contain_text('confirm receipt with an organiser')
        check.click()
        expect(status).to_contain_text('A reply for this link was received')
        expect(status).to_contain_text('does not identify which version')
        expect(submit).to_be_disabled()
        expect(page.locator('[name=bio]')).to_have_value('Edited fixture bio')
        expect(page.locator('[name=approve]')).to_be_checked()
        assert len(writes) == 2 and writes[0] == writes[1]
        assert len(checks) == 4
        assert page.evaluate("!window.dispatchEvent(new Event('beforeunload',{cancelable:true}))")
        expect(page.get_by_role('heading', name='Details received')).to_have_count(0)
    assert page.url == BASE and TOKEN not in page.content()
    assert page.evaluate('localStorage.length===0 && sessionStorage.length===0')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    assert not errors
    context.close()
    print(f'PASS {width}px closed={closed}: private retry, receipt, no storage')


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    try:
        for width in (320, 390, 768, 1440):
            for closed in (False, True):
                exercise(browser, width, closed)
    finally:
        browser.close()

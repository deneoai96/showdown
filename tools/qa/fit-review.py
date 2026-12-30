"""Offline Chrome checks for fitting unlocked sets. Uses a temporary local rehearsal only."""
import os
import subprocess
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

site = 'http://127.0.0.1:4253'
server = subprocess.Popen(['node', 'tools/rehearse.mjs'],
                          env={**os.environ, 'PORT': '4253'}, stdout=subprocess.PIPE)
errors = []
writes = []


def click(action):
    page.locator(f'[data-act="{action}"]:visible').first.click()


def post(action, **values):
    response = page.request.post(site + '/api/backstage', headers={'Origin': site},
                                 data={'action': action, **values})
    assert response.status == 200, response.status
    return response.json()


def observe(req):
    if req.method == 'POST' and req.post_data_json['action'] not in ['login', 'verify', 'load']:
        writes.append(req.post_data_json['action'])


try:
    assert site in server.stdout.readline().decode()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            page = browser.new_page(viewport={'width': 390, 'height': 820}, reduced_motion='reduce')
            page.set_default_timeout(5000)
            page.route('**/*', lambda route: route.continue_() if urlsplit(route.request.url).netloc ==
                       '127.0.0.1:4253' else route.abort())
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.on('request', observe)
            page.on('dialog', lambda dialog: dialog.accept())
            page.goto(site + '/admin/')
            page.wait_for_selector('[name=email]')
            page.click('#access [type=submit]')
            page.wait_for_selector('[name=code]')
            page.click('#access [type=submit]')
            page.wait_for_selector('.hero')
            draft = post('load')['draft']
            for i, row in enumerate(draft['artists']):
                row.update(name=f'Fixture {i}', notes='Private fixture')

                row.update(round=1 + i // 5, nameOK=True)
            draft.update(length=15, change=3, reset=10, welcome=10, awards=20)
            draft['artists'][0].update(start=10, end=25)
            draft['artists'][1].update(start=28)
            draft['artists'][21].update(locked=True, start=420, end=436)
            post('save', version=0, draft=draft)
            public = page.request.get(site + '/api/lineup').json()
            poster = page.request.get(site + '/lineup.json').json()
            click('refresh')
            page.wait_for_selector('[data-act=refresh]:enabled')
            page.locator('nav [data-act=go][data-val=times]').click()
            click('arrange')
            assert page.locator('#pop').is_visible(), 'No review before fitting times'
            assert page.evaluate('document.activeElement.id') == 'dlgtitle'
            text = page.text_content('#pop')
            for label in ['23 changes', '1 locked', '20 min spare', '4 min wait',
                          '12:00 am Sun', '12:16 am Sun', '12:19 am Sun', '5:28 pm Sat', 'Unset']:
                assert label in text, label
            assert 'Private fixture' not in text
            assert page.locator('#pop .bulk-diff').count() == 23
            for width in (320, 390, 768, 1440):
                page.set_viewport_size({'width': width, 'height': 900})
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), width
                assert page.evaluate('document.querySelector("#pop").scrollWidth <= document.querySelector("#pop").clientWidth + 1'), width
            page.keyboard.press('Escape')
            page.wait_for_function("document.activeElement.dataset.act === 'arrange'")
            assert not page.locator('[data-act=save]').count() and not writes
            assert post('load')['draft'] == draft
            page.set_viewport_size({'width': 320, 'height': 780})
            click('arrange')
            click('confirmFit')
            page.wait_for_function("document.activeElement.dataset.act === 'arrange'")
            assert not writes and post('load')['version'] == 1
            click('save')
            page.wait_for_selector('[data-act=refresh]')
            saved = post('load')['draft']
            assert saved['artists'][21] == draft['artists'][21]
            assert saved['artists'][22]['start'] == 439
            assert saved['artists'][1]['end'] == 43
            click('arrange')
            assert 'already match' in page.text_content('#pop')
            assert not page.locator('[data-act=confirmFit]').count()
            click('close')
            assert not page.locator('[data-act=save]').count()
            page.fill('[name=length]', '16')
            click('arrange')
            assert not page.locator('[data-act=confirmFit]').count()
            assert 'Recover 17 min before' in page.inner_text('body')
            page.fill('[name=length]', '14')
            click('arrange')
            page.evaluate('''() => {
                const knob = document.querySelector('[name=length]');
                knob.value = '13';
                knob.dispatchEvent(new Event('input'));
            }''')
            click('confirmFit')
            assert 'Draft changed' in page.inner_text('#modalmsg')
            click('close')
            assert page.locator('[data-time=end]').first.input_value() == '17:25'
            assert writes == ['save'] and post('load')['draft'] == saved
            assert page.request.get(site + '/api/lineup').json() == public
            assert page.request.get(site + '/lineup.json').json() == poster
            assert not errors, errors
            print('PASS Melbourne fit review, locks, partial times, focus, widths, cancellation, one save, repeat fit, blocked conflict and unchanged guest feeds')
        finally:
            browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)

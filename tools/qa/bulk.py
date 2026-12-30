"""Offline Chrome checks for bulk review. Uses a temporary local rehearsal only."""
import os
import subprocess
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

site = 'http://127.0.0.1:4248'
server = subprocess.Popen(['node', 'tools/rehearse.mjs'],
                          env={**os.environ, 'PORT': '4248'}, stdout=subprocess.PIPE)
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


def enter(text):
    click('paste')
    page.fill('#paste', text)
    click('import')


def check_widths():
    for width in (320, 390, 768, 1440):
        page.set_viewport_size({'width': width, 'height': 820})
        assert page.evaluate('document.querySelector("#pop").scrollWidth <= document.querySelector("#pop").clientWidth + 1'), width
    page.set_viewport_size({'width': 390, 'height': 820})


try:
    assert site in server.stdout.readline().decode()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            page = browser.new_page(viewport={'width': 390, 'height': 820}, reduced_motion='reduce')
            page.set_default_timeout(5000)
            page.route('**/*', lambda route: route.continue_() if urlsplit(route.request.url).netloc ==
                       '127.0.0.1:4248' else route.abort())
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.on('request', observe)
            page.goto(site + '/admin/')
            page.wait_for_selector('[name=email]')
            page.click('#access [type=submit]')
            page.wait_for_selector('[name=code]')
            page.click('#access [type=submit]')
            page.wait_for_selector('.hero')
            public = page.request.get(site + '/api/lineup').json()
            draft = post('load')['draft']
            a, b, c = draft['artists'][:3]
            a.update(city='Fixture', genres='Test genre', profileOK=True, round=1, start=425, end=440)
            b.update(round=2, start=450, end=465, locked=True)
            c.update(profileOK=True)
            post('save', version=0, draft=draft)
            click('refresh')
            page.wait_for_selector('[data-act=refresh]:enabled')
            page.locator('nav [data-act=go][data-val=artists]').click()
            original = a['name'] + '\tFixture\tTest genre\t1'
            enter(original)
            assert page.locator('[data-act=save]').count() == 0, 'Identical paste dirtied the draft'
            assert page.locator('#pop').is_visible()
            assert page.locator('[data-act=applyBulk]').count() == 0
            assert page.text_content('#dlgtitle') == 'No changes', page.text_content('#pop')
            click('close')
            print('PASS no-op paste leaves existing approval and draft intact')

            bad = '\n'.join([original, '', a['name'] + '\tDuplicate', b['name'] + '\t\t\t3',
                             'Unknown fixture\tCity', c['name'] + '\t\t\t7'])
            enter(bad)
            assert page.locator('[data-act=applyBulk]').count() == 0
            assert page.locator('[data-act=fixRow]').count() == 4
            check_widths()
            click('fixRow')
            assert page.evaluate('document.activeElement.id') == 'paste'
            assert page.input_value('#paste') == bad
            assert page.evaluate('document.activeElement.value.slice(document.activeElement.selectionStart,document.activeElement.selectionEnd)').endswith('Duplicate')
            print('PASS grouped errors, row navigation and keyboard focus')

            rows = '\n'.join([a['name'] + '\tFixture\tTest genre\t3', b['name'] + '\t\t\t2',
                              c['name'] + '\t<em>New</em>\tNew genre'])
            page.fill('#paste', rows)
            click('import')
            page.wait_for_selector('[data-act=applyBulk]')
            assert '12:05 am Sun' in page.text_content('#pop')
            assert '<em>New</em>' in page.text_content('#pop')
            assert not page.locator('#pop em').count()
            assert page.evaluate('document.activeElement.id') == 'dlgtitle'
            check_widths()
            click('editBulk')
            assert page.input_value('#paste') == rows
            click('import')
            page.keyboard.press('Escape')
            page.wait_for_selector('#pop', state='hidden')
            assert page.locator('[data-act=save]').count() == 0
            enter(rows)
            click('applyBulk')
            assert page.locator('#pop').is_visible()
            assert post('load')['version'] == 1
            page.check('#confirmClears')
            click('applyBulk')
            page.wait_for_selector('#pop', state='hidden')
            assert post('load')['version'] == 1 and not writes
            click('save')
            page.wait_for_selector('[data-act=refresh]')
            saved = post('load')
            assert saved['version'] == 2 and writes == ['save'], writes
            x, y, z = saved['draft']['artists'][:3]
            assert x['round'] == 3 and 'start' not in x and 'end' not in x and x['profileOK']
            assert y == b
            assert z['city'] == '<em>New</em>' and z['genres'] == 'New genre' and not z['profileOK']
            assert page.request.get(site + '/api/lineup').json() == public
            assert not errors, errors
            print('PASS four widths, escaped values, edit, cancel, Sunday timing, lock, one explicit private save, guest feed unchanged')
        finally:
            browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)

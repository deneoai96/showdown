"""Offline Chrome checks for individual round moves. Uses a temporary local rehearsal only."""
import os
import subprocess
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

site = 'http://127.0.0.1:4252'
server = subprocess.Popen(['node', 'tools/rehearse.mjs'],
                          env={**os.environ, 'PORT': '4252'}, stdout=subprocess.PIPE)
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
                       '127.0.0.1:4252' else route.abort())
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
            a, b, c, locked, free = draft['artists'][:5]
            a.update(round=1, start=410, end=425)
            b.update(round=1, start=430, end=445)
            c.update(round=2, start=455, end=470)
            locked.update(round=1, start=475, end=490, locked=True)
            post('save', version=0, draft=draft)
            public = page.request.get(site + '/api/lineup').json()
            poster = page.request.get(site + '/lineup.json').json()
            click('refresh')
            page.wait_for_selector('[data-act=refresh]:enabled')
            page.locator('nav [data-act=go][data-val=rounds]').click()

            def action(key, row):
                return page.locator(f'[data-act="{key}"][data-val="{row["id"]}"]')

            def card(row):
                return page.locator(f'[data-dj="{row["id"]}"]')

            def review(*expected):
                assert page.locator('#pop').is_visible(), 'Timed move dismissed without review'
                assert page.locator('[data-act=confirmSlot]').is_visible()
                text = page.text_content('#pop')
                assert 'Private fixture' not in text
                for label in expected:
                    assert label in text, label
                assert not writes
                assert page.evaluate('document.activeElement.id') == 'dlgtitle'

            def unchanged():
                assert not page.locator('[data-act=save]').count()
                assert not writes
                assert post('load')['draft'] == draft

            action('place', a).click()
            page.select_option('[name=newRound]', '2')
            click('move')
            review(a['name'], 'Round 1', 'Round 2', '11:50 pm Sat', '12:05 am Sun', 'Clear')
            for width in (320, 390, 768, 1440):
                page.set_viewport_size({'width': width, 'height': 900})
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), width
                assert page.evaluate('document.querySelector("#pop").scrollWidth <= document.querySelector("#pop").clientWidth + 1'), width
            page.keyboard.press('Escape')
            page.wait_for_selector('#pop', state='hidden')
            page.wait_for_function("document.activeElement.dataset.act === 'place'")
            unchanged()
            print('PASS mobile move, four widths, Saturday to Sunday preview and Escape focus')

            assert card(locked).get_attribute('draggable') == 'false'
            assert action('down', b).is_disabled()
            assert action('place', locked).is_disabled()
            card(a).drag_to(page.locator('[data-group="2"] .row').first)
            review(a['name'], '12:05 am Sun', 'Round 2')
            click('close')
            unchanged()
            # Text dragged from elsewhere must never count as an artist move.
            page.locator('[data-group="2"]').evaluate("""(el, id) => {
                const dataTransfer = new DataTransfer();
                dataTransfer.setData('text/plain', id);
                el.dispatchEvent(new DragEvent('drop', {dataTransfer, bubbles:true}));
            }""", free['id'])
            unchanged()
            assert card(free).is_visible()
            print('PASS lock indicators, drag review and unrelated drop ignored')

            action('down', a).focus()
            page.keyboard.press('Enter')
            review(a['name'], b['name'], '12:10 am Sun', '12:25 am Sun')
            click('close')
            unchanged()
            action('place', a).click()
            page.select_option('[name=other]', c['id'])
            click('swap')
            review(a['name'], c['name'], '12:35 am Sun', '12:50 am Sun')
            click('confirmSlot')
            assert not writes
            assert '12:35 am Sun' in card(a).text_content()
            assert '11:50 pm Sat' in card(c).text_content()
            assert page.evaluate('document.activeElement.dataset.val') == a['id']
            print('PASS keyboard reorder cancelled and confirmed swap transferred both slots locally')

            action('place', c).click()
            page.select_option('[name=newRound]', '')
            click('move')
            review(c['name'], 'Unassigned', '12:05 am Sun')
            click('confirmSlot')
            page.locator('[data-group="3"] [data-act=pick]').click()
            page.select_option('[name=pickId]', free['id'])
            click('picked')
            assert not page.locator('#pop').is_visible()
            assert post('load')['version'] == 1 and not writes
            click('save')
            page.wait_for_selector('[data-act=refresh]')
            saved = post('load')
            assert writes == ['save'] and saved['version'] == 2
            rows = {row['id']: row for row in saved['draft']['artists']}
            assert rows[a['id']] == {**a, 'round': 2, 'start': 455, 'end': 470}
            assert rows[c['id']] == {k:v for k,v in c.items() if k not in ('round','start','end')}
            assert rows[free['id']] == {**free, 'round': 3}
            assert rows[locked['id']] == locked and rows[b['id']] == b
            assert page.request.get(site + '/api/lineup').json() == public
            assert page.request.get(site + '/lineup.json').json() == poster
            assert not errors, errors
            print('PASS unassign with confirmation, fast untimed assignment, one private save and both guest feeds untouched')
        finally:
            browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)

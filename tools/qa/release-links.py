"""Offline Chrome checks for Publisher link review. Uses a temporary local rehearsal only."""
import os
import subprocess
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

site = 'http://127.0.0.1:4251'
server = subprocess.Popen(['node', 'tools/rehearse.mjs'],
                          env={**os.environ, 'PORT': '4251'}, stdout=subprocess.PIPE)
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
                       '127.0.0.1:4251' else route.abort())
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.on('request', observe)
            page.on('dialog', lambda dialog: dialog.accept())
            page.goto(site + '/admin/')
            page.wait_for_selector('[name=email]')
            page.click('#access [type=submit]')
            page.wait_for_selector('[name=code]')
            page.click('#access [type=submit]')
            page.wait_for_selector('.hero')
            def go(view):
                page.locator('nav [data-act=go][data-val=' + view + ']').click()

            def check_widths(dialog=False):
                for width in (320, 390, 768, 1440):
                    page.set_viewport_size({'width': width, 'height': 820})
                    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), width
                    if dialog:
                        assert page.evaluate('document.querySelector("#pop").scrollWidth <= document.querySelector("#pop").clientWidth + 1'), width

            def verify(status):
                page.locator('#feedResult[data-result="' + status + '"]').wait_for()
                return page.text_content('#feedResult')

            # Replace the loopback fixture's public profiles with synthetic ones.
            draft = post('load')['draft']
            for i, row in enumerate(draft['artists']):
                row.update(name=f'Fixture {i}', profileOK=True, instagram=f'https://www.instagram.com/test_{i}/',
                           soundcloud=f'https://soundcloud.com/test_{i}' if i < 16 else '')
            post('save', version=0, draft=draft)
            post('publish', version=1, stage='lineup')
            public = page.request.get(site + '/api/lineup').json()
            poster = page.request.get(site + '/lineup.json').json()
            a, b = draft['artists'][:2]
            a.update(profileOK=False, website='https://private.invalid/', notes='Private memo')
            b.update(name='Renamed fixture', instagram='https://www.instagram.com/replacement/',
                     website='https://example.invalid/' + 'x' * 260 + '?one=1&two=2')
            post('save', version=2, draft=draft)
            click('refresh')
            page.wait_for_selector('[data-act=refresh]:enabled')
            go('publish')
            click('confirmRelease')
            content = page.text_content('#pop')
            assert 'https://www.instagram.com/test_0/' in content, 'Missing the removed public URL'
            for value in ('https://soundcloud.com/test_0', 'https://www.instagram.com/test_1/',
                          b['instagram'], b['website'], 'Renamed fixture', 'Fixture 1'):
                assert value in content, value
            assert 'Private memo' not in content and 'private.invalid' not in content
            assert not page.locator('#pop a').count()
            assert page.locator('#pop .link-change').count() == 4
            check_widths(True)
            page.check('[name=approveRelease]')
            click('publish')
            assert page.evaluate('document.activeElement.name') == 'approveLinks'
            assert not writes
            page.check('[name=approveLinks]')
            page.keyboard.press('Escape')
            page.wait_for_selector('#pop', state='hidden')
            check_widths()
            assert page.request.get(site + '/api/lineup').json() == public
            assert page.request.get(site + '/lineup.json').json() == poster
            click('confirmRelease')
            assert not page.is_checked('[name=approveLinks]')
            page.check('[name=approveLinks]')
            click('publish')
            assert not writes
            print('PASS exact changes, no private values, four widths, cancel and both confirmations')

            # Intercept the poster only. The saved release must not be written twice.
            page.route('**/lineup.json', lambda route: route.fulfill(json=poster), times=1)
            page.check('[name=approveRelease]')
            click('publish')
            assert 'Poster' in verify('warning')
            assert writes == ['publish']
            page.click('#verifyFeeds')
            verify('ok')
            current = page.request.get(site + '/api/lineup').json()
            current_poster = page.request.get(site + '/lineup.json').json()
            assert current['revision'] == public['revision'] + 1 == current_poster['revision']
            assert 'instagram_url' not in current_poster['artists'][0]
            assert current_poster['artists'][1]['instagram_url'] == b['instagram']
            page.route('**/api/lineup', lambda route: route.fulfill(content_type='text/html', body='Home'), times=1)
            page.click('#verifyFeeds')
            assert 'Guest' in verify('warning')
            page.click('#verifyFeeds')
            verify('ok')
            assert writes == ['publish']
            print('PASS stale poster and HTML feed detected, read-only retry matches both feeds')

            # A delayed response cannot lock navigation or overwrite a newer check.
            held = []
            page.route('**/lineup.json', lambda route: held.append(route), times=1)
            with page.expect_request('**/lineup.json'):
                page.click('#verifyFeeds')
            verify('checking')
            go('artists')
            page.wait_for_selector('#roster')
            go('publish')
            page.click('#verifyFeeds')
            verify('ok')
            held[0].fulfill(json=poster)
            page.wait_for_load_state('networkidle')
            assert page.get_attribute('#feedResult', 'data-result') == 'ok'
            assert writes == ['publish']
            print('PASS late result ignored after navigation, latest check retained')

            page.locator('[data-act=stage][data-val=hidden]').click()
            click('confirmRelease')
            assert not page.locator('[name=approveLinks]').count()
            assert 'hides all 40 public artist links' in page.text_content('#pop')
            page.check('[name=approveRelease]')
            click('publish')
            verify('ok')
            assert writes == ['publish', 'publish']
            assert not page.request.get(site + '/lineup.json').json()['artists']
            assert not page.request.get(site + '/api/lineup').json()['artists']
            assert not errors, errors
            print('PASS deliberate withdrawal remains available and both local feeds are hidden')

            # A stale review cannot release a more recent private draft.
            page.locator('[data-act=stage][data-val=lineup]').click()
            click('confirmRelease')
            assert page.locator('#pop .link-change').count() == 40
            assert not page.locator('[name=approveLinks]').count()
            page.check('[name=approveRelease]')
            latest = post('load')
            latest['draft']['artists'][1]['instagram'] = 'https://www.instagram.com/other_fixture/'
            post('save', version=latest['version'], draft=latest['draft'])
            with page.expect_response(lambda r: r.url.endswith('/api/backstage') and r.status == 409):
                click('publish')
            page.get_by_text('Check your session', exact=True).wait_for()
            assert not page.request.get(site + '/lineup.json').json()['artists']
            assert not page.request.get(site + '/api/lineup').json()['artists']
            assert not errors, errors
            print('PASS added links reviewed and stale confirmation refused after a concurrent save')
        finally:
            browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)

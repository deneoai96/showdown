"""Offline Chrome checks for profile permissions. Uses a temporary local rehearsal only."""
import os
import subprocess
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

site = 'http://127.0.0.1:4249'
server = subprocess.Popen(['node', 'tools/rehearse.mjs'],
                          env={**os.environ, 'PORT': '4249'}, stdout=subprocess.PIPE)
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
                       '127.0.0.1:4249' else route.abort())
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.on('request', observe)
            page.on('dialog', lambda dialog: dialog.accept())
            page.goto(site + '/admin/')
            page.wait_for_selector('[name=email]')
            page.click('#access [type=submit]')
            page.wait_for_selector('[name=code]')
            page.click('#access [type=submit]')
            page.wait_for_selector('.hero')
            public = page.request.get(site + '/api/lineup').json()
            draft = post('load')['draft']
            a = draft['artists'][0]
            a.update(name='Fixture act', city='Test', credit='Photo fixture',
                     nameOK=True, profileOK=True, photoOK=True)
            post('save', version=0, draft=draft)
            click('refresh')
            page.wait_for_selector('[data-act=refresh]:enabled')
            page.locator('nav [data-act=go][data-val=artists]').click()
            click('edit')

            def flags():
                return [page.is_checked('[name=' + k + ']') for k in ('nameOK', 'profileOK', 'photoOK')]

            def clean():
                assert flags() == [True, True, True], flags()
                assert not page.locator('[data-act=save]').count()
                assert not writes

            page.fill('[name=credit]', 'New credit')
            assert flags() == [True, False, False], 'Stale image permission after credit edit'
            page.fill('[name=credit]', 'Photo fixture')
            clean()
            page.fill('[name=name]', 'Renamed')
            assert flags() == [False, False, True]
            page.fill('[name=name]', ' Fixture act ')
            clean()
            page.fill('[name=city]', 'Elsewhere')
            page.fill('[name=city]', 'Test')
            clean()
            click('clearPhoto')
            clean()
            click('apply')
            assert not page.locator('[data-act=save]').count()
            print('PASS reverted name, city, credit, blank portrait and no-op apply')

            click('edit')
            # Use a generated square locally. No upload should be needed to undo it.
            def portrait(colour):
                page.evaluate("""colour => {
                    const canvas = document.createElement('canvas');
                    canvas.width = canvas.height = 48;
                    const ctx = canvas.getContext('2d');
                    ctx.fillStyle = colour;
                    ctx.fillRect(0, 0, 48, 48);
                    return new Promise(resolve => canvas.toBlob(blob => {
                        const files = new DataTransfer();
                        files.items.add(new File([blob], 'square.png', {type:'image/png'}));
                        const field = document.getElementById('file');
                        field.files = files.files;
                        field.dispatchEvent(new Event('change', {bubbles:true}));
                        resolve();
                    }));
                }""", colour)
                page.wait_for_selector('#file:enabled')
                page.wait_for_selector('#artistPreview img')
            portrait('red')
            assert flags() == [True, False, False]
            click('clearPhoto')
            clean()
            portrait('blue')
            page.check('[name=photoOK]')
            page.check('[name=profileOK]')
            portrait('green')
            assert flags() == [True, False, False]
            click('back')
            assert not writes
            click('edit')
            clean()
            print('PASS replacing a local portrait requires new permissions without upload')

            # A structured 503 is unconfirmed, even when the request did
            # not commit. Read the saved draft before retrying, and check
            # that reverting the form never sends the failed edit.
            page.fill('[name=city]', 'Failed edit')
            page.route('**/api/backstage', lambda route: route.fulfill(
                status=503, json={'error': 'Fixture save failed'}), times=1)
            click('save')
            page.wait_for_selector('#saveCheckStatus')
            assert page.locator('#dlgtitle').text_content() == 'Check draft save'
            assert page.locator('[name=city]').input_value() == 'Failed edit'
            click('checkSave')
            page.get_by_text('The saved version has not advanced', exact=False).wait_for()
            assert writes == ['save'] and post('load')['version'] == 1
            click('close')
            page.fill('[name=city]', 'Test')
            click('save')
            page.wait_for_selector('[data-act=refresh]')
            assert writes == ['save'] and post('load')['version'] == 1
            assert post('load')['draft']['artists'][0] == a
            writes.clear()
            click('edit')
            print('PASS retry after reverting a failed edit does not persist the stale draft')
            page.fill('[name=notes]', 'Internal only')
            page.select_option('[name=owner]', 'Joel')
            assert flags() == [True, True, True]
            click('apply')
            click('edit')
            page.fill('[name=city]', 'Elsewhere')
            page.fill('[name=city]', 'Test')
            assert page.locator('[data-act=save]').is_visible()
            page.uncheck('[name=profileOK]')
            page.fill('[name=city]', 'Elsewhere')
            page.fill('[name=city]', 'Test')
            assert flags() == [True, False, True]
            assert not writes
            click('save')
            page.wait_for_selector('[data-act=refresh]')
            saved = post('load')
            assert saved['version'] == 2 and writes == ['save']
            assert saved['draft']['artists'][0] == {**a, 'notes': 'Internal only', 'owner': 'Joel', 'profileOK': False}
            print('PASS earlier unsaved edits survive, explicit revocation persists after private save')

            click('edit')
            page.fill('[name=city]', 'New')
            page.check('[name=profileOK]')
            page.fill('[name=city]', 'Other')
            assert not page.is_checked('[name=profileOK]')
            page.fill('[name=city]', 'New')
            assert page.is_checked('[name=profileOK]')
            page.fill('[name=credit]', 'Edited')
            for width in (320, 390, 768, 1440):
                page.set_viewport_size({'width': width, 'height': 820})
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
                assert page.locator('#permissionStatus').is_visible()
            click('save')
            page.wait_for_selector('[data-act=refresh]')
            changed = post('load')['draft']['artists'][0]
            assert changed['nameOK'] and not changed['profileOK'] and not changed['photoOK']
            assert page.request.get(site + '/api/lineup').json() == public
            print('PASS fresh approval applies to exact reviewed values, four widths, changed credit saved privately')

            click('edit')
            click('invite')
            url = page.input_value('#privateLink')
            assert url.startswith(site + '/admin/#review=')
            artist = browser.new_page(viewport={'width': 320, 'height': 820})
            artist.route('**/*', lambda route: route.continue_() if urlsplit(route.request.url).netloc ==
                         '127.0.0.1:4249' else route.abort())
            artist.on('pageerror', lambda error: errors.append(str(error)))
            artist.goto(url)
            artist.check('[name=approve]')
            artist.fill('[name=city]', 'Artist suggestion')
            assert not artist.is_checked('[name=approve]')
            artist.click('[data-act=submitArtist]')
            assert not post('load')['invites'][0].get('suggestion')
            artist.check('[name=approve]')
            artist.click('[data-act=submitArtist]')
            artist.get_by_text('Details received').wait_for()
            state = post('load')
            assert state['invites'][0]['suggestion']['city'] == 'Artist suggestion'
            assert state['draft']['artists'][0] == changed
            assert page.request.get(site + '/api/lineup').json() == public
            assert not errors, errors
            print('PASS artist must reconfirm edits, reply stays pending, public feed unchanged')
        finally:
            browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)

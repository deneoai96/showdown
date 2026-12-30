"""Offline Chrome checks for Publisher link review. Uses a temporary local rehearsal only."""
import os
import re
import subprocess
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

site = 'http://127.0.0.1:4251'
server = subprocess.Popen(['node', 'tools/rehearse.mjs'],
                          env={**os.environ, 'PORT': '4251'}, stdout=subprocess.PIPE)
errors = []
writes = []
portrait_reads = []


def click(action):
    page.locator(f'[data-act="{action}"]:visible').first.click()


def post(action, **values):
    response = page.request.post(site + '/api/backstage', headers={'Origin': site},
                                 data={'action': action, **values})
    assert response.status == 200, response.status
    return response.json()


def observe(req):
    if req.method == 'POST' and req.post_data_json['action'] not in ['login', 'verify', 'load', 'photo']:
        writes.append(req.post_data_json['action'])
    if req.method == 'GET' and urlsplit(req.url).path == '/api/portrait':
        portrait_reads.append(urlsplit(req.url).query)
        assert not req.headers.get('cookie'), 'Public portrait check must omit owner credentials'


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
            def portrait(colour):
                jpeg = page.evaluate("""colour => {
                    const c=document.createElement('canvas'); c.width=c.height=80;
                    const ctx=c.getContext('2d'); ctx.fillStyle=colour; ctx.fillRect(0,0,80,80);
                    return c.toDataURL('image/jpeg',0.85).split(',')[1];
                }""",colour)
                return post('upload',jpeg=jpeg)['id']
            old_photo = portrait('red')
            new_photo = portrait('blue')
            hidden_photo = portrait('yellow')
            draft['artists'][0].update(bio='Current public bio', photo=old_photo,
                                       credit='Current public credit', photoOK=True)
            draft['artists'][1].update(bio='Old artist biography')
            post('save', version=0, draft=draft)
            post('publish', version=1, stage='lineup')
            public = page.request.get(site + '/api/lineup').json()
            poster = page.request.get(site + '/lineup.json').json()
            old_bytes = page.request.get(site + '/api/portrait?id=' + old_photo).body()
            a, b = draft['artists'][:2]
            a.update(profileOK=False, website='https://private.invalid/', notes='Private memo',
                     bio='Private unreleased bio', credit='Private unreleased credit', photo=hidden_photo)
            b.update(name='Renamed fixture', instagram='https://www.instagram.com/replacement/',
                     website='https://example.invalid/' + 'x' * 260 + '?one=1&two=2',
                     bio='Revised artist biography', photo=new_photo, photoOK=True, credit='New public credit')
            post('save', version=2, draft=draft)
            click('refresh')
            page.wait_for_selector('[data-act=refresh]:enabled')
            go('publish')
            assert 'Not included in this release' in page.locator('#releaseCheck').inner_text()
            assert page.locator('#releaseList').locator('[data-picture="'+hidden_photo+'"]').count() == 0
            assert 'Private unreleased bio' not in page.locator('#releaseList').inner_html()
            click('confirmRelease')
            content = page.text_content('#pop')
            assert 'https://www.instagram.com/test_0/' in content, 'Missing the removed public URL'
            for value in ('https://soundcloud.com/test_0', 'https://www.instagram.com/test_1/',
                          b['instagram'], b['website'], 'Renamed fixture', 'Fixture 1'):
                assert value in content, value
            for value in ('Current public bio', 'Current public credit', 'Old artist biography',
                          'Revised artist biography', 'New public credit', 'Not included in this release'):
                assert value in content, value
            for value in ('Private memo', 'private.invalid', 'Private unreleased bio', 'Private unreleased credit', hidden_photo):
                assert value not in page.locator('#pop').inner_html(), value
            assert not page.locator('#pop a').count()
            assert page.locator('#pop .link-change').count() == 4
            # Two artist comparisons. Open only these to privately fetch the exact images.
            profile_rows = page.locator('#pop [data-profile-review]')
            assert profile_rows.count() == 2
            assert page.locator('#pop img[data-review-picture]').count() == 2
            for row in profile_rows.all():
                row.locator('summary').click()
            expect(page.locator('#pop [data-profile-review] img[src^="data:image/jpeg"]')).to_have_count(2)
            for img in page.locator('#pop [data-profile-review] img').all():
                img.wait_for(state='visible')
                img.evaluate("im => im.decode()")
                assert img.evaluate('im => im.naturalWidth') == 80
            assert page.locator('#pop img[data-picture="'+old_photo+'"]').count() == 1
            assert page.locator('#pop img[data-picture="'+new_photo+'"]').count() == 1
            assert not page.locator('#pop img[data-picture="'+hidden_photo+'"]').count()
            check_widths(True)
            page.check('[name=approveRelease]')
            click('publish')
            assert page.evaluate('document.activeElement.name') == 'approveLinks'
            assert not writes
            page.check('[name=approveLinks]')
            click('publish')
            assert page.evaluate('document.activeElement.name') == 'approveProfiles'
            assert not writes
            page.check('[name=approveProfiles]')
            page.keyboard.press('Escape')
            page.wait_for_selector('#pop', state='hidden')
            check_widths()
            assert page.request.get(site + '/api/lineup').json() == public
            assert page.request.get(site + '/lineup.json').json() == poster
            click('confirmRelease')
            assert not page.is_checked('[name=approveLinks]')
            assert not page.is_checked('[name=approveProfiles]')
            page.check('[name=approveLinks]')
            page.check('[name=approveProfiles]')
            click('publish')
            assert not writes
            print('PASS exact profile/link changes and portraits, withheld details, four widths, cancel and all confirmations')

            # Intercept the poster only. The saved release must not be written twice.
            page.route('**/lineup.json', lambda route: route.fulfill(json=poster), times=1)
            page.check('[name=approveRelease]')
            click('publish')
            assert 'Poster' in verify('warning')
            assert writes == ['publish']
            page.click('#verifyFeeds')
            assert 'Portraits 1/1 verified' in verify('ok')
            assert portrait_reads and set(portrait_reads) == {'id=' + new_photo}
            current = page.request.get(site + '/api/lineup').json()
            current_poster = page.request.get(site + '/lineup.json').json()
            assert current['revision'] == public['revision'] + 1 == current_poster['revision']
            assert 'instagram_url' not in current_poster['artists'][0]
            assert current_poster['artists'][1]['instagram_url'] == b['instagram']
            released = {x['id']:x for x in current['artists']}
            assert 'bio' not in released[a['id']] and 'photo' not in released[a['id']]
            assert released[b['id']]['bio'] == b['bio'] and released[b['id']]['photo'].endswith(new_photo)
            # A valid feed is not proof that an approved photo is available or
            # that the fetched bytes actually belong to the published ID.
            media_pattern = re.compile(r'/api/portrait\?id=' + new_photo + '$')
            page.route(media_pattern, lambda route: route.fulfill(status=404), times=1)
            page.click('#verifyFeeds')
            assert 'Portraits 0/1 verified' in verify('warning')
            expect(page.locator('#portraitIssues')).to_be_visible()
            expect(page.locator('#portraitIssues')).to_contain_text('Renamed fixture')
            expect(page.locator('#portraitIssues')).to_contain_text('HTTP 404')
            check_widths()
            page.route(media_pattern, lambda route: route.fulfill(content_type='image/jpeg', body=old_bytes), times=1)
            page.click('#verifyFeeds')
            assert 'Portraits 0/1 verified' in verify('warning')
            expect(page.locator('#portraitIssues')).to_contain_text('image content differs')
            page.click('#verifyFeeds')
            assert 'Portraits 1/1 verified' in verify('ok')
            expect(page.locator('#portraitIssues')).to_be_hidden()
            assert writes == ['publish']
            # A newer guide observed after image checks invalidates the result.
            held_media = []
            page.route(media_pattern, lambda route: held_media.append(route), times=1)
            with page.expect_request(media_pattern):
                page.click('#verifyFeeds')
            verify('checking')
            page.route('**/api/lineup', lambda route: route.fulfill(json={**current,'revision':current['revision']+1}), times=1)
            held_media[0].continue_()
            assert 'Portrait checks not confirmed' in verify('warning')
            expect(page.locator('#portraitIssues')).to_be_hidden()
            page.click('#verifyFeeds')
            assert 'Portraits 1/1 verified' in verify('ok')
            # An old in-flight portrait must not update the newly mounted Publisher.
            held_media = []
            page.route(media_pattern, lambda route: held_media.append(route), times=1)
            with page.expect_request(media_pattern):
                page.click('#verifyFeeds')
            go('artists')
            page.wait_for_selector('#roster')
            go('publish')
            page.click('#verifyFeeds')
            assert 'Portraits 1/1 verified' in verify('ok')
            held_media[0].fulfill(status=404)
            page.wait_for_load_state('networkidle')
            assert page.get_attribute('#feedResult', 'data-result') == 'ok'
            assert writes == ['publish']
            print('PASS actual portrait bytes, HTTP and checksum failures, retry, newer revision and navigation; no writes')
            page.route('**/api/lineup', lambda route: route.fulfill(content_type='text/html', body='Home'), times=1)
            before_reads = len(portrait_reads)
            page.click('#verifyFeeds')
            assert 'Guest' in verify('warning')
            assert len(portrait_reads) == before_reads, 'Do not check media from an unverified guest feed'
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
            assert not page.locator('[name=approveProfiles]').count()
            assert 'hides all 40 public artist links' in page.text_content('#pop')
            page.check('[name=approveRelease]')
            before_reads = len(portrait_reads)
            click('publish')
            assert 'No public portraits in this release' in verify('ok')
            assert len(portrait_reads) == before_reads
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
            assert not page.locator('[name=approveProfiles]').count()
            page.check('[name=approveRelease]')
            latest = post('load')
            latest['draft']['artists'][1]['instagram'] = 'https://www.instagram.com/other_fixture/'
            post('save', version=latest['version'], draft=latest['draft'])
            with page.expect_response(lambda r: r.url.endswith('/api/backstage') and r.status == 409):
                click('publish')
            page.get_by_text('Saved draft changed', exact=True).wait_for()
            assert not page.request.get(site + '/lineup.json').json()['artists']
            assert not page.request.get(site + '/api/lineup').json()['artists']
            assert not errors, errors
            print('PASS added links reviewed and stale confirmation refused after a concurrent save')
        finally:
            browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)

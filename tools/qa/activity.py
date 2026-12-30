"""Offline Chrome checks for restoring a release. Uses a temporary local rehearsal only."""
import os
import subprocess
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

site = 'http://127.0.0.1:4267'
server = subprocess.Popen(['node', 'tools/rehearse.mjs'],
                          env={**os.environ, 'PORT': '4267'}, stdout=subprocess.PIPE)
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
    if req.method == 'POST' and req.post_data_json['action'] not in ['login', 'verify', 'load', 'past']:
        writes.append(req.post_data_json['action'])


try:
    assert site in server.stdout.readline().decode()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            page = browser.new_page(viewport={'width': 390, 'height': 820}, reduced_motion='reduce')
            page.set_default_timeout(5000)
            page.route('**/*', lambda route: route.continue_() if urlsplit(route.request.url).netloc ==
                       '127.0.0.1:4267' else route.abort())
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
            draft.update(length=15, change=3, reset=10, welcome=10, awards=20, notice='Past notice')
            minute = draft['welcome']
            for i, row in enumerate(draft['artists']):
                row.update(name=f'Fixture {i}', notes=f'Note {i}', owner='Joel', round=1+i//5,
                           nameOK=True, profileOK=True, start=minute, end=minute+15)
                minute += 15 + (10 if i % 5 == 4 else 3)
            post('save', version=0, draft=draft)
            past = post('publish', version=1, stage='times')['published']
            artists = draft['artists']
            expected = [row['id'] for row in artists]
            artists[0], artists[1] = artists[1], artists[0]
            artists[0].update(start=10, end=25, locked=True, bio='Working bio', profileOK=False)
            artists[1].update(start=28, end=43)
            draft.update(notice='Current notice')
            post('save', version=2, draft=draft)
            poster = page.request.get(site + '/lineup.json').json()
            click('refresh')
            page.wait_for_selector('[data-act=refresh]:enabled')
            page.locator('nav [data-act=go][data-val=history]').click()
            for width in (320, 390, 768, 1440):
                page.set_viewport_size({'width': width, 'height': 900})
                click('past')
                click('restore')
                assert page.evaluate('document.activeElement.id') == 'dlgtitle'
                text = page.inner_text('#pop')
                for label in ('Approvals cleared', 'Locks removed', 'Profile fields cleared',
                              'Working bio', 'Removes slot lock', 'Running order 2 → 1',
                              'Past notice', 'Current notice', '5:10 pm Sat', '5:28 pm Sat'):
                    assert label in text, label
                assert 'Note 1' not in text
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), width
                assert page.evaluate('document.querySelector("#pop").scrollWidth <= document.querySelector("#pop").clientWidth + 1'), width
                if width == 320:
                    page.keyboard.press('Escape')
                else:
                    page.locator('#pop button', has_text='Cancel').click()
                page.wait_for_selector('[data-act=past]:focus')
                assert not writes and not page.locator('[data-act=save]').count()
            assert post('load')['draft'] == draft
            click('past')
            click('restore')
            # Simulate a draft refresh in the background while the review is open.
            page.evaluate("document.querySelector('[data-act=refresh]').click()")
            page.wait_for_selector('[data-act=refresh]:enabled')
            click('confirmRestore')
            assert 'Draft changed' in page.inner_text('#modalmsg')
            click('close')
            assert not writes and not page.locator('[data-act=save]').count()
            click('past')
            click('restore')
            # A remote update with the same local tab state must be rejected.
            # Simulate a newly submitted reply after reviewing the whole release.
            def reply_arrived(route):
                if route.request.post_data_json['action'] == 'load':
                    result = route.fetch()
                    latest = result.json()
                    latest['invites'].append({'artist': expected[0], 'suggestion': {'city': 'Synthetic reply'}})
                    route.fulfill(response=result, json=latest)
                else:
                    route.continue_()
            page.route(site + '/api/backstage', reply_arrived)
            click('confirmRestore')
            page.get_by_text('The saved draft or artist reviews changed.', exact=False).wait_for()
            assert not writes and not page.locator('[data-act=save]').count()
            page.unroute(site + '/api/backstage', reply_arrived)
            click('close')
            click('past')
            click('restore')
            click('confirmRestore')
            page.wait_for_selector('[data-act=save]')
            assert not writes and post('load')['draft'] == draft
            page.locator('nav [data-act=go][data-val=times]').click()
            actual = page.locator('[data-set]').evaluate_all('(sets) => sets.map(el => el.dataset.set)')
            assert actual == expected, 'Out of sequence after restore'
            click('arrange')
            assert 'already match' in page.text_content('#pop')
            click('close')
            click('save')
            page.wait_for_selector('[data-act=refresh]')
            saved = post('load')['draft']
            assert saved['notice'] == 'Past notice'
            for i, row in enumerate(saved['artists']):
                assert row['id'] == expected[i]
                assert row['owner'] == 'Joel' and row['notes'] == f'Note {i}' and not row['bio']
                assert not any(row[key] for key in ['locked', 'nameOK', 'profileOK', 'photoOK'])
            assert writes == ['save']
            assert page.request.get(site + '/api/lineup').json() == past
            assert page.request.get(site + '/lineup.json').json() == poster
            assert not errors, errors
            print('PASS Activity preview, cancel, focus, widths, restored order, fitting, reapproval, private notes, explicit save and unchanged feeds')
        finally:
            browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)

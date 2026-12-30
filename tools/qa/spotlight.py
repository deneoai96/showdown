"""Offline only. Build with node scripts/build.mjs --rehearsal before running."""
import base64
import os
import re
import socket
import struct
import subprocess

from playwright.sync_api import expect, sync_playwright


def action(page, key, value=None):
    selector = f'[data-act="{key}"]'
    if value is not None:
        selector += f'[data-val="{value}"]'
    page.locator(selector + ':visible').first.click()


def synthetic_photo(page, shade):
    data = page.evaluate("""shade => {
        const canvas = document.createElement('canvas');
        canvas.width = 128;
        canvas.height = 112;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = shade;
        ctx.fillRect(0, 0, 128, 112);
        return canvas.toDataURL('image/png').split(',')[1];
    }""", shade)
    return {'name': 'fixture.png', 'mimeType': 'image/png', 'buffer': base64.b64decode(data)}


def approve_and_save(page):
    for flag in ('profileOK', 'photoOK'):
        expect(page.locator(f'[name={flag}]')).not_to_be_checked()
    for flag in ('nameOK', 'profileOK', 'photoOK'):
        page.check(f'[name={flag}]')
    action(page, 'save')
    page.wait_for_selector('[data-act=refresh]')


def publish(page, stage='lineup'):
    action(page, 'go', 'publish')
    action(page, 'stage', stage)
    action(page, 'confirmRelease')
    if page.locator('dialog [name=approveLinks]').count():
        page.check('dialog [name=approveLinks]')
    if page.locator('dialog [name=approveProfiles]').count():
        page.check('dialog [name=approveProfiles]')
    page.check('dialog [name=approveRelease]')
    action(page, 'publish')
    page.wait_for_selector('dialog', state='hidden')
    page.wait_for_selector('#feedResult[data-result=ok]')


def artwork(page, source, credit):
    expect(page.locator('#artSource')).to_have_value(source)
    expect(page.locator('.studio textarea')).to_have_value(
        re.compile('Photo by ' + re.escape(credit) + '$'))
    expect(page.get_by_role('button', name='Download PNG')).to_be_enabled()
    canvas = page.locator('.studio canvas')
    expect(canvas).to_be_visible()
    # A real pixel proves the selected photo changed rather than just the caption.
    return canvas.evaluate("c => c.getContext('2d').getImageData(540, c.height * 0.36, 1, 1).data[0]")


def export(page, height):
    with page.expect_download() as result:
        page.get_by_role('button', name='Download PNG').click()
    download = result.value
    with download.path().open('rb') as image:
        header = image.read(24)
    assert header.startswith(b'\x89PNG\r\n\x1a\n')
    assert struct.unpack('>II', header[16:24]) == (1080, height)
    download.delete()


def verify(browser, site):
    errors = []

    def new_page(width, context=None):
        ctx = context or browser.new_context(viewport={'width': width, 'height': 900},
                                              service_workers='block', reduced_motion='reduce')
        tab = ctx.new_page()
        tab.set_default_timeout(7000)
        tab.route('**/*', lambda route: route.continue_() if route.request.url.startswith(site + '/')
                  else route.abort())
        tab.on('pageerror', lambda error: errors.append(str(error)))
        return tab

    page = new_page(1440)
    page.goto(site + '/admin/')
    page.wait_for_selector('[name=email]')
    page.click('#access [type=submit]')
    page.wait_for_selector('[name=code]')
    page.click('#access [type=submit]')
    page.wait_for_selector('.hero')

    def feed():
        return page.request.get(site + '/api/lineup', max_redirects=0).json()

    def state():
        response = page.request.post(site + '/api/backstage', headers={'Origin': site},
                                     data={'action': 'load'}, max_redirects=0)
        assert response.status == 200
        return response.json()

    def portrait_status(photo):
        return page.request.get(site + '/api/portrait?id=' + photo, max_redirects=0).status

    initial = feed()
    record = initial['artists'][2]
    artist_id = record['id']
    choice = 'artist/' + artist_id

    def current():
        return next(act for act in feed()['artists'] if act['id'] == artist_id)

    def draft():
        return next(act for act in state()['draft']['artists'] if act['id'] == artist_id)

    def studio():
        action(page, 'go', 'studio')
        expect(page.locator('#artSubject')).to_have_value(choice)

    action(page, 'go', 'studio')
    page.select_option('#artSubject', choice)
    expect(page.locator('#artSource')).to_be_disabled()
    artwork(page, 'crowd', 'Yvette de Wit')
    page.click('#artInvite')
    page.wait_for_selector('#follow')
    assert page.locator('#follow').evaluate('box => box.contains(document.activeElement)')
    assert page.input_value('[name=name]') == record['name']
    assert not state()['invites']
    action(page, 'invite')
    url = page.input_value('#privateLink')
    assert url.startswith(site + '/admin/#review=')
    action(page, 'close')

    artist = new_page(390)
    artist.goto(url)
    artist.check('[name=approve]')
    artist.set_input_files('#file', synthetic_photo(artist, '#ffffff'))
    artist.wait_for_selector('#artistPreview img')
    expect(artist.locator('[name=approve]')).not_to_be_checked()
    artist.fill('[name=credit]', 'Artist fixture')
    artist.check('[name=approve]')
    action(artist, 'submitArtist')
    artist.get_by_text('Details received').wait_for()
    suggestion = state()['invites'][0]['suggestion']
    photo = suggestion['photo']
    assert photo and not draft()['photo'] and portrait_status(photo) == 404 and feed() == initial
    print('PASS private artist submission, consent reset and no automatic invitation')

    action(page, 'back')
    action(page, 'refresh')
    page.locator('[data-act=edit][data-val="' + artist_id + '"]').get_by_text('New reply').wait_for()
    action(page, 'edit', artist_id)
    action(page, 'suggestion')
    action(page, 'accept')
    expect(page.locator('[name=credit]')).to_have_value('Artist fixture')
    approve_and_save(page)
    assert draft()['photo'] == photo and portrait_status(photo) == 404
    studio()
    artwork(page, 'crowd', 'Yvette de Wit')
    assert feed() == initial
    publish(page)
    assert current()['credit'] == 'Artist fixture' and portrait_status(photo) == 200
    studio()
    expect(page.locator('#artSource')).to_be_enabled()
    assert artwork(page, 'portrait', 'Artist fixture') > 130
    export(page, 1920)
    page.select_option('#artSource', 'crowd')
    artwork(page, 'crowd', 'Yvette de Wit')
    page.select_option('#artSource', 'portrait')
    page.locator('.art-formats button').last.click()
    assert artwork(page, 'portrait', 'Artist fixture') > 130
    export(page, 1080)
    print('PASS publication boundary, spotlight credit, story and square PNG exports')

    page.set_viewport_size({'width': 390, 'height': 844})
    with page.expect_file_chooser() as chooser:
        page.click('#artUpload')
    chooser.value.set_files(synthetic_photo(page, '#101010'))
    page.wait_for_selector('#file:enabled')
    expect(page.locator('[name=photoOK]')).not_to_be_checked()
    assert page.input_value('[name=name]') == record['name']
    page.fill('[name=credit]', 'Organiser fixture')
    approve_and_save(page)
    replacement = draft()['photo']
    assert replacement and replacement != photo and portrait_status(replacement) == 404
    studio()
    assert artwork(page, 'portrait', 'Artist fixture') > 130
    publish(page)
    assert portrait_status(photo) == 404 and portrait_status(replacement) == 200
    studio()
    assert artwork(page, 'portrait', 'Organiser fixture') < 35
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    print('PASS admin replacement, consent reset, last public image retained until republished')

    other = new_page(390, page.context)
    other.goto(site + '/admin/')
    other.wait_for_selector('.hero')
    publish(other, 'hidden')
    assert not feed()['artists'] and portrait_status(replacement) == 404
    downloads = []
    page.on('download', downloads.append)
    page.get_by_role('button', name='Download PNG').click()
    page.wait_for_selector('.studio canvas', state='detached')
    assert not downloads and not errors, errors
    print('PASS withdrawal blocks stale export and both portrait URLs')


if __name__ == '__main__':
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = str(sock.getsockname()[1])
    site = 'http://127.0.0.1:' + port
    server = subprocess.Popen(['node', 'tools/rehearse.mjs'], stdout=subprocess.PIPE,
                              env={**os.environ, 'PORT': port})
    try:
        assert site + '/admin/' in server.stdout.readline().decode()
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
            try:
                verify(browser, site)
            finally:
                browser.close()
    finally:
        server.terminate()
        server.wait(timeout=10)

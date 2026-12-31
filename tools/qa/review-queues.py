"""Exercise the Backstage queues using a synthetic, read-only browser fixture."""
import copy
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path('dist').resolve()
BASE = 'https://showdown.test/admin/'


def exercise(browser, width, actor):
    artists = [
        dict(id=f'fixture-{i}', name=f'Synthetic artist {i:02}', city='Fixture city',
             genres='Fixture sound', owner='Dene' if i < 10 else 'Joel' if i < 20 else '',
             nameOK=True, profileOK=True, photoOK=False, photo='',
             instagram=f'https://www.instagram.com/fixture_{i}/', soundcloud='')
        for i in range(25)
    ]
    artists[0]['nameOK'] = False
    artists[1]['profileOK'] = False
    artists[10].update(nameOK=False, profileOK=False)
    artists[5].update(photo='a' * 64, photoOK=True)
    artists[6].update(photo='b' * 64)
    artists[5]['bio'] = 'Synthetic public bio'
    artists[6]['bio'] = 'Synthetic approved bio'
    artists[1]['bio'] = 'Synthetic unapproved bio'
    artists[7]['bio'] = 'Synthetic replacement bio'
    artists[20]['profileOK'] = False
    public = [
        {'id': a['id'], 'name': a['name']}
        for a in artists
    ]
    public[5].update(photo='https://showdownaus.com/api/portrait?id=' + 'a' * 64,
                     bio=artists[5]['bio'])
    public[6]['photo'] = 'https://showdownaus.com/api/portrait?id=' + 'c' * 64
    public[7]['bio'] = 'Synthetic earlier bio'
    public[8].update(photo='https://showdownaus.com/api/portrait?id=' + 'd' * 64,
                     bio='Synthetic earlier bio')
    fixture = dict(actor=actor, version=1, initialRevision=1,
                   draft=dict(artists=artists, notice='', length=10, change=2, reset=5, welcome=10, awards=10),
                   published=dict(schema=1, event='melbourne-2027', notice='', stage='lineup', revision=4, publishedAt='2026-12-29T00:00:00Z',
                                  artists=public),
                   invites=[dict(artist='fixture-10', suggestion={'name': 'Synthetic reply'}),
                            dict(artist='fixture-11', suggestion={'name': 'Synthetic reply'}),
                            dict(artist='fixture-4')],
                   history=[])
    before = copy.deepcopy(fixture)
    requests, errors = [], []
    context = browser.new_context(viewport={'width': width, 'height': 900},
                                  reduced_motion='reduce', service_workers='block')
    page = context.new_page()
    page.set_default_timeout(5000)
    page.on('pageerror', lambda error: errors.append(str(error)))

    def intercept(route):
        req = route.request
        url = urlsplit(req.url)
        if url.hostname != 'showdown.test':
            errors.append('Unexpected host: ' + url.hostname)
            return route.abort()
        if url.path == '/api/backstage':
            action = json.loads(req.post_data)['action']
            requests.append(action)
            assert action == 'load', action
            return route.fulfill(json=fixture)
        assert req.method == 'GET'
        file = (ROOT / url.path.lstrip('/')).resolve()
        if file.is_dir():
            file /= 'index.html'
        assert file.is_relative_to(ROOT)
        return route.fulfill(path=file)

    context.route('**/*', intercept)
    page.goto(BASE)
    expect(page.locator('.dashboard-hero')).to_be_visible()

    def home():
        page.locator('nav [data-val=home]').click()
        expect(page.locator('.dashboard-hero')).to_be_visible()

    def ids():
        return page.locator('#roster [data-act=edit]').evaluate_all(
            '(rows) => rows.map(row => row.dataset.val)')

    def queue(status, owner, expected):
        expect(page.locator('[name=filter]')).to_have_value(status)
        expect(page.locator('[name=ownerQueue]')).to_have_value(owner)
        expect(page.locator('#rosterCount')).to_have_text(f'{len(expected)} of 25 artists')
        assert ids() == [f'fixture-{i}' for i in expected]
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')

    attention = page.locator('.dash-metric').filter(has_text='Needs attention')
    expect(attention.locator('strong')).to_have_text('5')
    expect(page.locator('.dashboard-columns').first).to_contain_text('Action needed')
    attention.click()
    queue('attention', '', [0, 1, 10, 11, 20])
    page.locator('[name=ownerQueue]').select_option('Joel')
    queue('attention', 'Joel', [10, 11])
    page.locator('#find').fill('@fixture_10')
    queue('attention', 'Joel', [10])
    page.locator('#find').fill('missing')
    queue('attention', 'Joel', [])
    expect(page.locator('#roster')).to_contain_text('No artists match')
    home()
    page.get_by_role('button', name='Open Dene artists').click()
    expect(page.locator('#find')).to_have_value('')
    queue('', 'Dene', list(range(10)))
    page.locator('[name=filter]').select_option('waiting')
    queue('waiting', 'Dene', [4])
    page.locator('[data-act=clearArtists]').click()
    queue('', '', list(range(25)))
    expect(page.locator('#find')).to_be_focused()
    page.locator('[name=ownerQueue]').select_option('mine')
    queue('', 'mine', list(range(10)) if actor == 'Dene' else list(range(10, 20)))
    home()
    page.get_by_role('button', name='Open unassigned artists').click()
    queue('', 'unassigned', list(range(20, 25)))

    for label, status, expected in [
        ('Review artist replies', 'reply', [10, 11]),
        ('Clear name approvals', 'name', [0, 10]),
        ('Complete profile review', 'profile', [1, 10, 20]),
        ('Review spotlight portraits', 'photo', [i for i in range(25) if i != 5]),
        ('Find missing portraits', 'missingPhoto', [i for i in range(25) if i not in (5, 6)]),
        ('Find missing bios', 'missingBio', [i for i in range(25) if i not in (1, 5, 6, 7)]),
        ('Public portraits', 'noLivePhoto', [i for i in range(25) if i not in (5, 6, 8)]),
        ('Public bios', 'noLiveBio', [i for i in range(25) if i not in (5, 7, 8)]),
    ]:
        home()
        page.locator('.dash-action').filter(has_text=label).click()
        queue(status, '', expected)
    home()
    page.locator('.dash-metric').filter(has_text='Portraits').click()
    queue('portrait', '', [5])
    home()
    page.get_by_role('button', name='Open Joel artists').click()
    queue('', 'Joel', list(range(10, 20)))
    home()
    page.locator('.dash-metric').filter(has_text='Confirmed roster').click()
    queue('', '', list(range(25)))
    def row(i):
        return page.locator(f'#roster [data-val="fixture-{i}"]')
    expect(row(5)).to_contain_text('Portrait: Public')
    expect(row(5)).to_contain_text('Bio: Public')
    expect(row(6)).to_contain_text('Portrait: Draft needs approval; public version retained')
    expect(row(6)).to_contain_text('Bio: Draft approved; not public')
    expect(row(7)).to_contain_text('Bio: Draft approved; not public; public version retained')
    expect(row(8)).to_contain_text('Portrait: Empty draft; public version retained')
    expect(row(8)).to_contain_text('Bio: Empty draft; public version retained')
    expect(row(0)).to_contain_text('Portrait: Missing in draft')
    expect(row(1)).to_contain_text('Bio: Draft needs approval')
    page.locator('[name=filter]').select_option('noLivePhoto')
    page.locator('[name=ownerQueue]').select_option('Joel')
    queue('noLivePhoto', 'Joel', list(range(10, 20)))
    home()
    expect(page.get_by_role('button', name='Public portraits 3 of 25 public · 2 in draft')).to_be_visible()
    expect(page.get_by_role('button', name='Public bios 3 of 25 public · 4 in draft')).to_be_visible()
    expect(page.locator('[data-act=save]')).to_have_count(0)
    assert requests == ['load'], requests
    assert fixture == before and not errors, errors
    context.close()
    print(f'PASS {width}px {actor}: unique attention, direct queues, combined filters, search, no writes')


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    try:
        for width, actor in [(320, 'Dene'), (390, 'Joel'), (768, 'Dene'), (1440, 'Joel')]:
            exercise(browser, width, actor)
    finally:
        browser.close()

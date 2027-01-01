"""Private crew draft review, exact print snapshot, no real printing or API writes."""
import copy
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

import pymupdf
from playwright.sync_api import expect, sync_playwright

ROOT = Path('dist').resolve()


def exercise(browser, width, owner, zone):
    acts = [dict(id=f'fixture-{i}', name=f'Synthetic {i:02}', city='', genres='',
                 owner=owner, nameOK=True, profileOK=True, photoOK=True,
                 notes='Crew note', credit='', bio='', listen='', instagram='',
                 soundcloud='', spotify='', website='', photo='', round=1+i//5,
                 start=8+i*20, end=23+i*20, locked=False) for i in range(25)]
    acts[0]['notes'] = 'Crew note <safe> [Profile files] https://drive.google.com/fixture [/Profile files]'
    acts[1]['notes'] = 'Long private note ' + 'wrapword ' * 48
    acts[2]['locked'] = True
    state = dict(actor=owner, version=2, initialRevision=1,
                 draft=dict(artists=acts, notice='', length=15, change=3, reset=5,
                            welcome=8, awards=10),
                 published=dict(schema=1, event='melbourne-2027', notice='', stage='lineup',
                                revision=7, publishedAt='2026-12-29T00:00:00Z',
                                artists=[dict(id=a['id'], name=a['name']) for a in acts]),
                 invites=[], history=[])
    clean = copy.deepcopy(state)
    mode = 'ok'
    requests, errors = [], []
    ctx = browser.new_context(viewport={'width': width, 'height': 820},
                              timezone_id=zone, has_touch=width < 500,
                              is_mobile=width < 500, service_workers='block')
    p = ctx.new_page()
    p.set_default_timeout(5000)
    p.on('pageerror', lambda error: errors.append(str(error)))

    def intercept(route):
        request = route.request
        url = urlsplit(request.url)
        assert url.hostname == 'showdown.test', url
        if url.path == '/api/backstage':
            data = json.loads(request.post_data)
            requests.append(data)
            assert data['action'] == 'load', data
            if len(requests) > 1:
                assert data['expectedOwner'] == owner
            if mode == 'unavailable':
                return route.fulfill(status=503, json={'error': 'Unavailable'})
            if mode == 'expired':
                return route.fulfill(status=401, json={'error': 'Session expired'})
            if mode == 'wrong_owner':
                return route.fulfill(json={**state, 'actor': 'Joel' if owner == 'Dene' else 'Dene'})
            if mode == 'changed':
                return route.fulfill(status=409, json={'error': 'Owner changed', 'code': 'OWNER_CHANGED'})
            if mode in ('false_public', 'false_draft', 'epoch'):
                invalid = copy.deepcopy(state)
                if mode == 'false_public':
                    invalid['published']['notice'] = 'False same-version public content'
                elif mode == 'false_draft':
                    invalid['draft']['artists'][0]['notes'] = 'False saved note'
                else:
                    invalid['initialRevision'] -= 1
                return route.fulfill(json=invalid)
            return route.fulfill(json=state)
        assert request.method == 'GET'
        path = (ROOT / url.path.lstrip('/')).resolve()
        if path.is_dir():
            path /= 'index.html'
        assert path.is_relative_to(ROOT)
        return route.fulfill(path=path)

    ctx.route('**/*', intercept)
    p.add_init_script("""window.prints=[];
        window.print=()=>prints.push(document.querySelector('#printsheet')?.innerHTML);""")

    def open_sheet():
        before = len(requests)
        p.locator('[data-act=sheet]').click()
        expect(p.locator('#crewSheetReview')).to_be_visible()
        expect(p.locator('#crewSheetReview [data-crew-row]')).to_have_count(25)
        expect(p.locator('[data-act=printCrewSheet]')).to_be_enabled()
        assert len(requests) == before + 1
        assert not p.evaluate('prints')
        assert p.evaluate('document.querySelector("#pop").scrollWidth <= document.querySelector("#pop").clientWidth + 1')

    def print_copy(planning):
        p.locator('[data-act=printCrewSheet]').click()
        assert p.evaluate('prints.length') == 1
        assert not p.locator('#printsheet').count()
        p.evaluate("""() => {let el=document.createElement('div');el.id='printsheet';
            el.innerHTML=prints.pop();document.body.append(el)}""")
        with pymupdf.open(stream=p.pdf(format='A4'), filetype='pdf') as doc:
            assert len(doc) >= 2
            alltext = ' '.join(' '.join(pg.get_text() for pg in doc).split()).lower()
            for i in range(25):
                assert f'synthetic {i:02}' in alltext, (i, alltext)
            assert 'crew note <safe>' in alltext and 'drive.google.com' not in alltext
            assert '11:48 pm sat' in alltext and '12:03 am sun' in alltext
            assert 'melbourne' in alltext and 'draft 2' in alltext
            for sheet in doc:
                text = ' '.join(sheet.get_text().lower().split())
                assert 'private crew draft' in text, text
                assert ('planning only' in text) == planning, text
                for x0, y0, x1, y1, *_ in sheet.get_text('words'):
                    assert x0 >= 0 and y0 >= 0 and x1 <= sheet.rect.width and y1 <= sheet.rect.height
            if planning:
                assert 'outside venue hours' in alltext and 'needs a valid set' in alltext and 'unset' in alltext
                assert 'minutes clear between sets' in alltext and '2:01 am sun' not in alltext
                assert 'set length needs' in alltext
                assert 'synthetic 00 → synthetic 02 overlaps by 15 min' in alltext
                assert 'final checks and awards run past 2 am' in alltext
        p.evaluate("document.querySelector('#printsheet').remove()")
        expect(p.locator('[data-act=sheet]')).to_be_focused()

    try:
        p.goto('https://showdown.test/admin/')
        p.locator('nav [data-act=go][data-val=times]').click()
        open_sheet()
        expect(p.locator('#crewSheetReview')).to_contain_text('Saved draft 2 checked')
        expect(p.locator('[data-act=printCrewSheet]')).to_have_text('Print private draft')
        print_copy(False)

        # A complete but contradictory response must not mark the private
        # running sheet as freshly checked, even if its version matches.
        for mode in ('false_public', 'false_draft', 'epoch'):
            open_sheet()
            expect(p.locator('#crewSheetReview')).to_contain_text('Saved draft could not be checked')
            expect(p.locator('[data-act=printCrewSheet]')).to_have_text('Print planning copy')
            expect(p.locator('#crewSheetReview')).not_to_contain_text('False saved note')
            p.get_by_role('button', name='Close', exact=True).click()
        mode = 'ok'
        open_sheet()
        expect(p.locator('[data-act=printCrewSheet]')).to_have_text('Print private draft')
        p.get_by_role('button', name='Close', exact=True).click()

        # The long first set intersects several subsequent sets; the
        # final invalid slot must not hide a closing overrun of a valid one.
        p.locator('[data-set=fixture-0] [data-time=end]').fill('18:53')
        p.locator('[data-set=fixture-22] [data-time=end]').fill('')
        p.locator('[data-set=fixture-23] [data-time=start]').fill('01:40')
        p.locator('[data-set=fixture-23] [data-time=end]').fill('01:59')
        p.locator('[data-set=fixture-24] [data-time=start]').fill('02:00')
        p.locator('[data-set=fixture-24] [data-time=end]').fill('02:01')
        p.locator('[name=length]').fill('')
        check = p.locator('#scheduleErrors')
        if check.get_attribute('open') is None:
            check.locator('summary').click()
        nested = 'Synthetic 00 → Synthetic 02 overlaps by 15 min.'
        closing = 'Final checks and awards run past 2 am.'
        expect(check).to_contain_text(nested)
        expect(check).to_contain_text(closing)
        expect(check).to_contain_text('Synthetic 22 needs a valid set inside venue hours.')
        expect(p.locator('#scheduleSets')).to_have_text('23 / 25')
        open_sheet()
        expect(p.locator('#crewSheetReview')).to_contain_text(nested)
        expect(p.locator('#crewSheetReview')).to_contain_text(closing)
        expect(p.locator('#crewSheetReview')).to_contain_text('PLANNING ONLY')
        expect(p.locator('#crewSheetReview')).to_contain_text('Unsaved edits')
        expect(p.locator('#crewSheetReview')).to_contain_text('Outside venue hours')
        expect(p.locator('[data-act=printCrewSheet]')).to_have_text('Print planning copy')
        print_copy(True)

        # A newer stored draft must not be loaded into or overwrite the local one.
        state['version'] = 3
        open_sheet()
        expect(p.locator('#crewSheetReview')).to_contain_text('Saved draft 3 is newer')
        expect(p.locator('[data-act=printCrewSheet]')).to_have_text('Print planning copy')
        p.keyboard.press('Escape')
        expect(p.locator('[data-act=sheet]')).to_be_focused()
        assert p.locator('[data-set=fixture-24] [data-time=end]').input_value() == '02:01'

        # Cancel the freshness check while the fetch is in flight; a late answer
        # must not restore the modal or print anything.
        p.evaluate("""() => {const original=window.fetch;
          window.fetch=async (...args)=>{const response=await original(...args);
            if(args[0]==='/api/backstage'){
              window.fetch=original;
              await new Promise(resolve=>window.resumeSheet=resolve);
            }
            return response;
          }}""")
        p.locator('[data-act=sheet]').click()
        p.wait_for_function('!!window.resumeSheet')
        p.get_by_role('button', name='Close', exact=True).click()
        expect(p.locator('#pop')).not_to_be_visible()
        p.evaluate('resumeSheet()')
        expect(p.locator('[data-act=sheet]')).to_be_enabled()
        expect(p.locator('[data-act=sheet]')).to_be_focused()
        assert not p.evaluate('prints')

        mode = 'unavailable'
        open_sheet()
        expect(p.locator('#crewSheetReview')).to_contain_text('Saved draft could not be checked')
        expect(p.locator('[data-act=printCrewSheet]')).to_have_text('Print planning copy')
        p.get_by_role('button', name='Close', exact=True).click()
        mode = 'expired'
        p.locator('[data-act=sheet]').click()
        expect(p.locator('#dlgtitle')).to_have_text('Check your session')
        assert not p.evaluate('prints')
        p.get_by_role('button', name='Close', exact=True).click()
        mode = 'changed'
        p.locator('[data-act=sheet]').click()
        expect(p.locator('#dlgtitle')).to_have_text('Your owner session changed')
        assert not p.evaluate('prints')
        p.get_by_role('button', name='Close', exact=True).click()
        mode = 'wrong_owner'
        p.locator('[data-act=sheet]').click()
        expect(p.locator('#dlgtitle')).to_have_text('Your owner session changed')
        assert not p.evaluate('prints')
        assert state['draft'] == clean['draft'] and not errors
    finally:
        ctx.close()
    print(width, owner, zone, 'passed private draft review, warned planning copy, A4, owner recovery, no writes')


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    try:
        for args in [(390, 'Dene', 'America/Los_Angeles'), (1440, 'Joel', 'Australia/Brisbane')]:
            exercise(browser, *args)
    finally:
        browser.close()

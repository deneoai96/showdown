"""Single-portrait receipt integrity against a disposable, local rehearsal only."""
import base64
import copy
import hashlib
import os
import socket
import subprocess
import sys
from playwright.sync_api import expect, sync_playwright


def exercise(browser, site, owner, width, touch):
    context = browser.new_context(viewport={'width': width, 'height': 860},
                                  reduced_motion='reduce', has_touch=touch,
                                  service_workers='block')
    page, sign = context.new_page(), context.new_page()
    writes, receipts, errors = [], [], []
    mode = None
    pattern = site + '/api/backstage'
    for tab in (page, sign):
        tab.set_default_timeout(6000)
        tab.on('pageerror', lambda exc: errors.append(str(exc)))
        tab.route('**/*', lambda route: route.continue_() if route.request.url.startswith(site + '/')
                  else route.abort())

    def post(action, **values):
        response = sign.request.post(pattern, headers={'Origin': site},
                                     data={'action': action, **values}, max_redirects=0)
        assert response.status == 200, (action, response.status)
        return response.json()

    def act(tab, key, value=None):
        selector = f'[data-act="{key}"]'
        if value is not None:
            selector += f'[data-val="{value}"]'
        tab.locator(selector + ':visible').first.click()

    def login(tab, who):
        tab.goto(site+'/admin/')
        tab.fill('[name=email]', who+'@example.invalid')
        tab.click('#access [type=submit]')
        tab.wait_for_selector('[name=code]')
        tab.click('#access [type=submit]')
        tab.wait_for_selector('.hero')

    login(sign, owner)
    initial = post('load')
    guest = sign.request.get(site+'/api/lineup').body()
    poster = sign.request.get(site+'/lineup.json').body()
    a, b = initial['draft']['artists'][:2]
    old = sign.evaluate("""() => {
        const c=document.createElement('canvas');c.width=c.height=64;
        const x=c.getContext('2d');x.fillStyle='#888';x.fillRect(0,0,64,64);
        return c.toDataURL('image/jpeg').split(',')[1];
    }""")
    prior_id = post('upload', jpeg=old)['id']
    a.update(name='Receipt fixture A', photo=prior_id, credit='Original synthetic credit',
             profileOK=True, photoOK=True, nameOK=True)
    b.update(name='Receipt fixture B')
    baseline = post('save', version=initial['version'], draft=initial['draft'])
    page.goto(site+'/admin/')
    page.wait_for_selector('.hero')
    assert baseline['actor'].lower() == owner

    def intercept(route):
        nonlocal mode
        req = route.request
        payload = req.post_data_json
        action = payload['action']
        if action in ('upload','save','publish','publishProfiles'):
            writes.append(action)
        if action != 'upload':
            return route.continue_()
        assert payload['expectedOwner'].lower() == owner
        jpeg = payload['jpeg']
        expected = hashlib.sha256(jpeg.encode()).hexdigest()
        assert expected != prior_id
        response = route.fetch(max_redirects=0)
        receipts.append((jpeg, expected, response.status))
        if response.status != 200:
            return route.fulfill(response=response)
        assert response.json()['id'] == expected
        if mode == 'wrong':
            return route.fulfill(json={'id':prior_id})
        if mode == 'missing':
            return route.fulfill(json={})
        if mode == 'malformed':
            return route.fulfill(json={'id':{'id':expected}})
        if mode == 'lost':
            # The actual private upload already succeeded; the response never reaches the UI.
            return route.abort()
        return route.fulfill(response=response)

    page.route(pattern, intercept)
    act(page,'go','artists')
    act(page,'edit',a['id'])
    expect(page.locator('#portraitSample')).to_have_attribute('src','data:image/jpeg;base64,'+old)
    png = page.evaluate("""() => {
        const c=document.createElement('canvas');c.width=180;c.height=64;
        const x=c.getContext('2d');x.fillStyle='#222';x.fillRect(0,0,180,64);
        x.fillStyle='#fff';x.fillRect(0,0,64,64);
        return c.toDataURL('image/png').split(',')[1];
    }""")
    page.set_input_files('#file',{'name':'synthetic.png','mimeType':'image/png','buffer':base64.b64decode(png)})
    expect(page.get_by_role('button',name='Adjust framing')).to_be_visible()
    expect(page.locator('[name=photoOK]')).not_to_be_checked()
    # Verify the exact user-selected framing, rather than the automatic centre.
    page.get_by_role('button',name='Adjust framing').click()
    dialog=page.get_by_role('dialog',name='Adjust portrait framing')
    slider=dialog.get_by_role('slider')
    expect(slider).to_be_visible()
    slider.focus()
    page.keyboard.press('Home')
    dialog.get_by_role('button',name='Use this crop').click()
    expect(dialog).to_have_count(0)
    chosen = page.locator('#portraitSample').get_attribute('src').split(',')[1]
    expected = hashlib.sha256(chosen.encode()).hexdigest()
    assert expected != prior_id
    page.fill('[name=credit]','New synthetic credit')
    page.fill('[name=bio]','Unsent synthetic bio')
    page.check('[name=profileOK]')
    page.check('[name=photoOK]')

    def intact():
        expect(page.locator('#reviewArtistTitle')).to_have_text(a['name'])
        expect(page.locator('#editorOperation')).to_be_hidden()
        expect(page.locator('#portraitSample')).to_have_attribute('src','data:image/jpeg;base64,'+chosen)
        expect(page.locator('[name=credit]')).to_have_value('New synthetic credit')
        expect(page.locator('[name=bio]')).to_have_value('Unsent synthetic bio')
        expect(page.locator('[name=profileOK]')).to_be_checked()
        expect(page.locator('[name=photoOK]')).to_be_checked()
        expect(page.locator('#file')).to_be_enabled()
        assert not page.locator('#profile').evaluate('el=>el.inert')
        assert post('load')==baseline, 'Saved draft or history changed despite unverified receipt'
        assert page.request.get(site+'/api/lineup').body()==guest
        assert page.request.get(site+'/lineup.json').body()==poster
        assert page.request.get(site+'/api/portrait?id='+expected).status==404

    # All four editor exits must refuse an unverified upload before applying or navigating.
    for mode, button, value in [('wrong','save',None),('missing','applyNext',None),
                                ('malformed','go','home'),('lost','apply',None)]:
        count = len(writes)
        act(page,button,value)
        # On the old implementation, a plausible existing ID commits the wrong image.
        try:
            expect(page.locator('#alert')).to_contain_text('Your chosen photo is still in this card')
        except AssertionError:
            actual=post('load')
            item=actual['draft']['artists'][0]
            print('RECEIPT FAILURE',mode,'writes',writes[count:],
                  'version advanced',actual['version']>baseline['version'],
                  'old image with new credit',item['photo']==prior_id and item['credit']=='New synthetic credit',
                  'photo approved',item['photoOK'],flush=True)
            raise
        intact()
        assert writes[count:]==['upload'], (mode,writes[count:])
        assert receipts[-1]==(chosen,expected,200)
        assert post('photo',id=expected)['jpeg']==chosen
        assert post('photo',id=prior_id)['jpeg']==old
        print('PASS receipt',owner,mode,button,flush=True)

    mode = None
    # A different signed-in owner must not be able to attach the retained photo.
    sign.goto(site+'/admin/'); sign.wait_for_selector('.hero')
    act(sign,'logout')
    other='joel' if owner=='dene' else 'dene'
    login(sign,other)
    count=len(writes)
    act(page,'save')
    page.get_by_text('Your owner session changed',exact=True).wait_for()
    assert writes[count:]==['upload'] and receipts[-1][2]==409
    act(page,'resumeSession')
    page.get_by_text('Your owner session changed',exact=True).wait_for()
    assert writes[count:]==['upload']
    act(sign,'logout')
    login(sign,owner)
    act(page,'resumeSession')
    page.wait_for_selector('#pop',state='hidden')
    intact()
    assert writes[count:]==['upload']
    print('PASS receipt',owner,'owner-switch',flush=True)

    # Expired/signed-out session must leave the selected image, approvals and
    # unsent text in the original editor. Resume does not retry the upload.
    act(sign,'logout')
    count=len(writes)
    act(page,'save')
    page.get_by_text('Check your session',exact=True).wait_for()
    assert writes[count:]==['upload'] and receipts[-1][2]==401
    login(sign,owner)
    act(page,'resumeSession')
    page.wait_for_selector('#pop',state='hidden')
    intact()
    assert writes[count:]==['upload']
    print('PASS receipt',owner,'signed-out-resume',flush=True)

    # Explicit retry sends exactly the same bytes; content-addressed server storage
    # makes multiple confirmations of the upload safe. Only one draft save occurs.
    count=len(writes)
    act(page,'save')
    expect(page.locator('#roster')).to_be_visible()
    expect(page.locator('[data-act=refresh]')).to_be_visible()
    assert writes[count:]==['upload','save']
    assert all(jpeg==chosen and h==expected for jpeg,h,_ in receipts)
    after = post('load')
    saved=after['draft']['artists'][0]
    target=copy.deepcopy(baseline['draft'])
    target['artists'][0].update(photo=expected,credit='New synthetic credit',
                               bio='Unsent synthetic bio',profileOK=True,photoOK=True)
    assert after['draft']==target
    assert after['version']==baseline['version']+1 and after['history'][0]['actor'].lower()==owner
    assert post('photo',id=saved['photo'])['jpeg']==chosen
    assert post('photo',id=prior_id)['jpeg']==old
    assert page.request.get(site+'/api/lineup').body()==guest
    assert page.request.get(site+'/lineup.json').body()==poster
    assert page.request.get(site+'/api/portrait?id='+expected).status==404
    act(page,'edit',a['id'])
    expect(page.locator('#portraitSample')).to_have_attribute('src','data:image/jpeg;base64,'+chosen)
    assert not errors, errors
    print('PASS receipt',owner,'exact retry and private save',flush=True)
    context.close()


if __name__ == '__main__':
    for owner,width,touch in [('dene',1440,False),('joel',320,True)]:
        if len(sys.argv)>1 and owner not in sys.argv[1:]:
            continue
        with socket.socket() as sock:
            sock.bind(('127.0.0.1',0))
            port=str(sock.getsockname()[1])
        site='http://127.0.0.1:'+port
        server=subprocess.Popen(['node','tools/rehearse.mjs'],stdout=subprocess.PIPE,
                                env={**os.environ,'PORT':port})
        try:
            assert site+'/admin/' in server.stdout.readline().decode()
            with sync_playwright() as pw:
                browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
                try:
                    exercise(browser,site,owner,width,touch)
                finally:
                    browser.close()
        finally:
            server.terminate()
            server.wait(timeout=10)

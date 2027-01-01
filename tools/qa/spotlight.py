"""Offline only. Build with node scripts/build.mjs --rehearsal before running."""
import base64
import os
import re
import socket
import struct
import subprocess
import sys

from PIL import Image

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
        if (shade === '#ffffff') {
            ctx.fillStyle = '#101010';
            ctx.fillRect(74, 0, 54, 112);
        }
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


def export(page, height, expected_pixel=None):
    with page.expect_download() as result:
        page.get_by_role('button', name='Download PNG').click()
    download = result.value
    with download.path().open('rb') as image:
        header = image.read(24)
    assert header.startswith(b'\x89PNG\r\n\x1a\n')
    assert struct.unpack('>II', header[16:24]) == (1080, height)
    if expected_pixel is not None:
        with Image.open(download.path()) as image:
            assert image.getpixel((540, int(height * .36)))[0] == expected_pixel
    download.delete()


def crop_probe(page, owner, touch):
    canvas = page.locator('.studio canvas')
    slider = page.locator('.studio input[type=range]')
    download = page.get_by_role('button', name='Download PNG')
    original_width = page.viewport_size['width']
    original_height = page.viewport_size['height']
    for width,height in ([(390,844),(320,568)] if touch else [(390,844),(1440,900)]):
        page.set_viewport_size({'width':width,'height':height})
        slider.evaluate("el=>el.scrollIntoView({block:'center',behavior:'instant'})")
        geometry=slider.evaluate("""el=>{
          const c=document.querySelector('.studio canvas'),a=c.getBoundingClientRect(),b=el.getBoundingClientRect();
          return {width:innerWidth,height:innerHeight,canvas:[a.top,a.bottom],slider:[b.top,b.bottom],
            together:c.closest('figure')===el.closest('figure'),canvasCenter:(a.top+a.bottom)/2};
        }""")
        print('CROP GEOMETRY',owner,geometry,flush=True)
        assert geometry['together'], 'Crop control must sit with its preview'
        assert 0 <= geometry['canvasCenter'] <= geometry['height'], 'Cannot see crop while adjusting'
        assert geometry['slider'][1]-geometry['slider'][0]>=44, 'Touch target too small'
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
    page.set_viewport_size({'width':original_width,'height':original_height})
    slider.scroll_into_view_if_needed()
    def pixel():
        return canvas.evaluate("c=>c.getContext('2d').getImageData(540,Math.floor(c.height*.36),1,1).data[0]")
    if touch:
        box=slider.bounding_box()
        page.touchscreen.tap(box['x']+4, box['y']+box['height']/2)
    else:
        slider.focus();page.keyboard.press('Home')
    expect(download).to_be_enabled()
    left=pixel()
    if touch:
        box=slider.bounding_box()
        page.touchscreen.tap(box['x']+box['width']-4, box['y']+box['height']/2)
    else:
        page.keyboard.press('End')
    expect(download).to_be_enabled()
    right=pixel()
    assert left>130 and right<35,(left,right)
    # A burst of inputs split by microtasks used to render synchronously for
    # each value. Keep the visible canvas and coalesce to the final frame.
    burst=slider.evaluate("""async el=>{
      const c=document.querySelector('.studio canvas'),btn=document.querySelector('.art-primary');
      const ctx=CanvasRenderingContext2D.prototype,draw=ctx.drawImage;
      let paints=0,exposed=false,hidden=false;
      ctx.drawImage=function(...args){if(this.canvas===c)paints++;return draw.apply(this,args)};
      try{
        for(let i=0;i<12;i++){
          el.value=String(i===11?100:i*7);
          el.dispatchEvent(new Event('input',{bubbles:true}));
          hidden ||= c.hidden; exposed ||= !btn.disabled;
          await Promise.resolve();
        }
        await new Promise(requestAnimationFrame);
        return {paints,hidden,exposed,active:document.activeElement===el,value:el.value};
      }finally{ctx.drawImage=draw}
    }""")
    print('CROP BURST',owner,burst,flush=True)
    assert not burst['hidden'] and not burst['exposed'],burst
    if not touch: assert burst['active'],burst
    assert burst['paints']==2 and burst['value']=='100',burst
    expect(download).to_be_enabled()
    assert pixel()==right
    export(page,1920,right)
    # An export recheck already in flight must not download the old crop.
    held=[]; downloads=[]
    def hold_feed(route):
        held.append(route)
    page.route('**/api/lineup',hold_feed)
    page.on('download',downloads.append)
    try:
        download.click()
        for _ in range(100):
            if held: break
            page.wait_for_timeout(20)
        assert len(held)==1,held
        slider.evaluate("el=>{el.value='0';el.dispatchEvent(new Event('input',{bubbles:true}))}")
        expect(download).to_be_enabled()
        assert pixel()==left
        with page.expect_response(lambda r:r.url.endswith('/api/lineup')):
            held[0].fulfill(response=held[0].fetch())
        page.wait_for_timeout(150)
        assert not downloads,'Old crop downloaded after change'
    finally:
        page.unroute('**/api/lineup',hold_feed)
        page.remove_listener('download',downloads.append)
    # Format switches must invalidate a queued story crop.
    slider.evaluate("""el=>{
      el.value='100';el.dispatchEvent(new Event('input',{bubbles:true}));
      document.querySelector('.art-formats button:last-child').click()
    }""")
    expect(slider).to_be_hidden()
    expect(download).to_be_enabled()
    assert canvas.evaluate('c=>c.height')==1080
    page.locator('.art-formats button').first.click()
    expect(slider).to_be_visible()
    expect(download).to_be_enabled()
    assert pixel()==right
    slider.focus();page.keyboard.press('Home')
    expect(download).to_be_enabled()
    slider.evaluate("el=>{el.value='50';el.dispatchEvent(new Event('input',{bubbles:true}))}")
    expect(download).to_be_enabled()
    print('PASS crop preview, touch/keyboard endpoints, coalesced render and exact PNG',owner,left,right,flush=True)


def preview_recovery(page, studio, photo):
    pattern='**/api/portrait?id='+photo
    # Delay the selected approved portrait, pick crowd, then complete the
    # obsolete image request. Neither the selected source nor caption can revert.
    held=[]
    def hold_photo(route):
        held.append(route)
    page.route(pattern,hold_photo)
    try:
        studio()
        for _ in range(100):
            if held: break
            page.wait_for_timeout(20)
        assert len(held)==1,held
        expect(page.get_by_role('button',name='Download PNG')).to_be_disabled()
        page.select_option('#artSource','crowd')
        crowd=artwork(page,'crowd','Yvette de Wit')
        with page.expect_response(lambda r:r.url.endswith(photo)):
            held[0].fulfill(response=held[0].fetch())
        page.wait_for_timeout(100)
        assert artwork(page,'crowd','Yvette de Wit')==crowd
        page.select_option('#artSource','portrait')
        assert artwork(page,'portrait','Artist fixture')>130
    finally:
        page.unroute(pattern,hold_photo)
    # Reopen with a genuine image failure; retry is explicit and preserves
    # source and caption, with no mutable API action.
    choice=page.input_value('#artSubject')
    def fail_photo(route): route.abort()
    page.route(pattern,fail_photo)
    try:
        # A new document prevents the already-decoded image from being
        # served by Chromium's in-document image cache.
        page.reload()
        page.wait_for_selector('.hero')
        action(page,'go','studio')
        page.select_option('#artSubject',choice)
        retry=page.get_by_role('button',name='Retry preview')
        expect(retry).to_be_visible()
        expect(page.get_by_role('button',name='Download PNG')).to_be_disabled()
        expect(page.locator('.studio canvas')).to_be_hidden()
    finally:
        page.unroute(pattern,fail_photo)
    retry.click()
    assert artwork(page,'portrait','Artist fixture')>130
    expect(retry).to_be_hidden()
    print('PASS delayed old image ignored, explicit failed-image retry',flush=True)


def verify(browser, site, owner, touch):
    errors = []

    def new_page(width, context=None):
        ctx = context or browser.new_context(viewport={'width': width, 'height': 900},
                                              service_workers='block', reduced_motion='reduce', has_touch=touch)
        tab = ctx.new_page()
        tab.set_default_timeout(7000)
        tab.route('**/*', lambda route: route.continue_() if route.request.url.startswith(site + '/')
                  else route.abort())
        tab.on('pageerror', lambda error: errors.append(str(error)))
        return tab

    page = new_page(390 if touch else 1440)
    page.goto(site + '/admin/')
    page.wait_for_selector('[name=email]')
    page.fill('[name=email]',owner+'@example.invalid')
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

    assert state()['actor'].lower()==owner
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
    before_preview = state()
    live_before_preview = feed()
    preview_recovery(page,studio,photo)
    expect(page.locator('#artSource')).to_be_enabled()
    assert artwork(page, 'portrait', 'Artist fixture') > 130
    crop_probe(page,owner,touch)
    assert state()==before_preview and feed()==live_before_preview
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
    for owner,touch in [('dene',False),('joel',True)]:
        if len(sys.argv)>1 and owner not in sys.argv[1:]: continue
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
                    verify(browser, site, owner, touch)
                finally:
                    browser.close()
        finally:
            server.terminate()
            server.wait(timeout=10)

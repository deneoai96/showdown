from playwright.sync_api import sync_playwright
from pathlib import Path
import os,base64,io
from PIL import Image
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
 g=b.new_page(viewport={'width':390,'height':860})
 g.set_default_timeout(3500)
 g.clock.set_fixed_time('2027-01-01T00:00:00Z')
 g.route('https://**/*',lambda route:route.abort())
 errors=[]
 g.on('pageerror',lambda e:errors.append(str(e)))
 g.on('request',lambda r:errors.append(r.url[:55]) if r.url.startswith('http') else None)
 g.on('dialog',lambda d:d.accept())
 g.goto(Path('SHOWDOWN-Rehearsal.html').resolve().as_uri())
 try:
  g.wait_for_selector('.hero');g.wait_for_timeout(250)
  g.locator('a[href="/lineup/"]').click()
  f=g.frame_locator('#guestFrame')
  f.locator('#search').fill('@JESSJES_')
  assert f.locator('#artists [data-artist]').count()==1
  f.locator('#artists [data-artist]').filter(has_text='BASSBREWER').press('Enter')
  # Wait for the moving profile and its embedded typeface before tapping checkout.
  f.locator('dialog[open]').evaluate('el => Promise.all([el.ownerDocument.fonts.ready, ...el.getAnimations().map(a => a.finished)]).then(() => true)')
  f.locator('[data-tickets]').click()
  f.locator('#feedback',has_text='Ticket checkout is disabled in this rehearsal.').wait_for()
  f.locator('#close').click()
  f.locator('#tickets').click()
  f.locator('#status',has_text='Ticket checkout is disabled in this rehearsal.').wait_for()
  g.click('#leaveGuest')
  # Exercise the actual offline editor and its public-only portrait route.
  g.click('nav [data-val=artists]')
  g.locator('#roster [data-act=edit]').first.click()
  png=g.evaluate("""() => {const c=document.createElement('canvas');c.width=160;c.height=64;const x=c.getContext('2d');x.fillStyle='#101010';x.fillRect(0,0,160,64);x.fillStyle='#ffffff';x.fillRect(0,0,64,64);return c.toDataURL('image/png').split(',')[1]}""")
  g.set_input_files('#file',{'name':'synthetic.png','mimeType':'image/png','buffer':base64.b64decode(png)})
  g.wait_for_selector('#portraitSample:visible')
  def pixel():
   src=g.locator('#portraitSample').get_attribute('src')
   with Image.open(io.BytesIO(base64.b64decode(src.split(',')[1]))) as image:
    assert image.size==(64,64)
    return image.getpixel((32,32))[0]
  assert pixel()<35
  g.get_by_role('button',name='Adjust framing').click()
  crop=g.get_by_role('dialog',name='Adjust portrait framing')
  slider=crop.get_by_role('slider')
  slider.focus();g.keyboard.press('Home')
  crop.get_by_role('button',name='Use this crop').click()
  crop.wait_for(state='detached')
  assert pixel()>200
  print('PASS offline standalone portrait framing',flush=True)
  g.fill('[name=credit]','Synthetic rehearsal image')
  g.check('[name=profileOK]');g.check('[name=photoOK]')
  g.click('[data-act=apply]');g.click('[data-act=save]');g.wait_for_selector('[data-act=refresh]')
  g.click('nav [data-val=publish]');g.click('[data-act=selectProfiles]')
  g.check('[name=profileArtist]');g.click('[data-act=reviewSelectedProfiles]')
  g.check('[name=approveRelease]');g.click('[data-act=publishSelectedProfiles]')
  g.wait_for_selector('#feedResult[data-result=ok]')
  assert 'Portraits 1/1 verified' in g.inner_text('#feedResult')
  # Edit one field privately then restore it from the simulated public history.
  g.click('nav [data-val=artists]')
  g.locator('#roster [data-act=edit]').first.click()
  g.fill('[name=bio]','Private portable draft')
  g.click('[data-act=apply]');g.click('[data-act=save]');g.wait_for_selector('[data-act=refresh]')
  g.click('nav [data-val=history]')
  g.locator('[data-act=past]').first.click()
  g.click('[data-act=restoreProfiles]')
  assert 'Private portable draft' in g.inner_text('#profileRestore')
  assert g.locator('[name=restoreField]:checked').count()==0
  g.check('[name=restoreField][value$=":bio"]')
  g.click('[data-act=confirmProfileRestore]');g.click('[data-act=save]');g.wait_for_selector('[data-act=refresh]')
  g.locator('#roster [data-act=edit]').first.click()
  assert g.input_value('[name=bio]')==''
  assert not g.is_checked('[name=profileOK]') and g.is_checked('[name=photoOK]')
  g.check('[name=profileOK]');g.click('[data-act=apply]');g.click('[data-act=save]');g.wait_for_selector('[data-act=refresh]')
  # The same downloadable draft comparison works entirely offline.
  g.click('nav [data-val=history]')
  with g.expect_download() as backup:
   g.click('[data-act=backup]')
  data=Path(backup.value.path()).read_bytes()
  g.click('nav [data-val=artists]');g.locator('#roster [data-act=edit]').first.click()
  g.fill('[name=bio]','Private backup comparison');g.click('[data-act=apply]');g.click('[data-act=save]');g.wait_for_selector('[data-act=refresh]')
  g.click('nav [data-val=history]');g.click('[data-act=recoverBackup]')
  g.set_input_files('#backupFile',{'name':'private-draft.json','mimeType':'application/json','buffer':data})
  g.click('[data-act=previewBackup]')
  assert g.locator('[name=backupField]:checked').count()==0
  g.check('[name=backupField][value$=":bio"]');g.click('[data-act=applyBackup]')
  g.click('[data-act=save]');g.wait_for_selector('[data-act=refresh]')
  g.click('nav [data-val=artists]');g.locator('#roster [data-act=edit]').first.click()
  assert g.input_value('[name=bio]')==''
  assert not g.is_checked('[name=profileOK]') and g.is_checked('[name=photoOK]')
  g.check('[name=profileOK]');g.click('[data-act=apply]');g.click('[data-act=save]');g.wait_for_selector('[data-act=refresh]')
  g.click('nav [data-val=home]')
  g.click('[data-act=sample]')
  g.fill('[name=welcome]', '11')
  g.click('[data-act=arrange]')
  assert '25 changes' in g.inner_text('#pop') and '12:12 am Sun' in g.inner_text('#pop')
  g.click('[data-act=confirmFit]')
  assert g.locator('[data-time=start]').first.input_value() == '17:11'
  g.fill('[name=welcome]', '10')
  g.click('[data-act=arrange]')
  g.click('[data-act=confirmFit]')
  g.click('[data-act=save]');g.click('nav [data-val=publish]');g.click('[data-act=stage][data-val=times]');g.click('[data-act=confirmRelease]');g.check('[name=approveRelease]');g.click('[data-act=publish]');g.wait_for_selector('#feedResult[data-result=ok]')
  assert 'Portraits 1/1 verified' in g.inner_text('#feedResult')
  g.click('nav [data-val=studio]');g.wait_for_selector('canvas')
  g.wait_for_selector('canvas:visible')
  # Reopening the sandbox must give the embedded document a real layout.
  for _ in range(2):
   g.locator('a[href="/screen/"]').click()
   f.locator('#artists .row').first.wait_for()
   assert f.locator('#artists .row').count()==5
   f.locator('#next').click()
   f.locator('#refresh').click()
   f.locator('#refresh:enabled').wait_for()
   assert f.locator('#headline').text_content()=='Round 02 / 05'
   g.click('#leaveGuest')
   g.locator('#guestFrame:not([srcdoc])').wait_for(state='attached')
  assert not errors,errors
  print('Passed offline release, selected historical and backup restoration, guest details, artwork and repeated venue previews.',errors)
 except Exception as e:
  print(str(e),errors,g.locator('body').inner_text()[:1000]);raise
 finally:b.close()

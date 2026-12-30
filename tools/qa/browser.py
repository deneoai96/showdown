from playwright.sync_api import sync_playwright
from pathlib import Path
import subprocess,os,json,tempfile
temp=tempfile.TemporaryDirectory()
d=Path(temp.name)
server=subprocess.Popen(['node','tools/rehearse.mjs'],env={**os.environ,'PORT':'4229'},stdout=subprocess.PIPE)
print(server.stdout.readline().decode())
site='http://127.0.0.1:4229'
try:
 with sync_playwright() as pw:
  br=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),args=['--no-proxy-server'])
  ctx=br.new_context(viewport={'width':1440,'height':1024},timezone_id="Australia/Brisbane",accept_downloads=True)
  errors=[]
  def setup(pg):
   pg.set_default_timeout(4000)
   pg.on('pageerror',lambda e:errors.append(str(e)))
   pg.on('console',lambda m:errors.append(m.text) if m.type=='error' and '401' not in m.text else None)
   pg.on('dialog',lambda f:f.accept())
  page=ctx.new_page();setup(page)
  def click(action,val=None,p=None):
   if p is None:p=page
   sel=f'[data-act="{action}"]'+(f'[data-val="{val}"]' if val!=None else '')
   p.locator(sel+':visible').first.click()
  def go(dest):click('go',dest)
  def pic(name,p=page):
   p.wait_for_timeout(130);p.screenshot(path=str(d/(name+'.png')))
  def get():return ctx.request.get(site+'/api/lineup').json()
  def publish(stage):
   go('publish');click('stage',stage);click('confirmRelease')
   page.check('[name=approveRelease]');click('publish')
   page.wait_for_selector('dialog',state='hidden');page.wait_for_timeout(150)
   assert get()['stage']==stage
  def save():
   click('save');page.wait_for_selector('[data-act=refresh]')
  try:
   page.goto(site+'/admin/')
   page.wait_for_selector('[name=email]');pic('login')
   page.click('#access [type=submit]');page.wait_for_selector('[name=code]');page.click('#access [type=submit]')
   page.wait_for_selector('.hero');pic('overview')
   assert get()['stage']=='lineup'
   go('artists');assert page.locator('[data-act=edit]').count()==25
   click('edit','ae0fbe13-fb6f-4074-9f70-c573a58a8e3f');pic('profile');click('invite');token=page.locator('#privateLink').input_value();click('close')
   extra=br.new_page(viewport={'width':390,'height':844});setup(extra)
   extra.goto(token);extra.fill('[name=city]','Melbourne');extra.fill('[name=listen]','Review check only.');extra.check('[name=approve]');click('submitArtist',p=extra);extra.get_by_text('Details received').wait_for()
   click('back');click('refresh');click('edit','ae0fbe13-fb6f-4074-9f70-c573a58a8e3f');click('suggestion');click('accept')
   page.wait_for_selector('[data-act=invite]');assert page.input_value('[name=city]')=='Melbourne'
   page.check('[name=nameOK]');page.check('[name=profileOK]')
   page.fill('[name=notes]','PRIVATE TEST');save()
   publish('lineup');assert 'PRIVATE TEST' not in json.dumps(get())
   guest=ctx.new_page();setup(guest);guest.goto(site+'/');guest.wait_for_selector('#guest-lineup:visible')
   poster=ctx.request.get(site+'/lineup.json').json()
   assert len(poster['artists'])==25
   for platform in ('instagram','soundcloud'):
    expected=[artist[platform+'_url'] for artist in poster['artists'] if artist.get(platform+'_url')]
    assert guest.locator('#dj-list a.'+platform).evaluate_all('as => as.map(a=>a.href)')==expected
    assert guest.locator('.profile-key .'+platform+' b').inner_text()==str(len(expected))
   artist=next(a for a in poster['artists'] if a.get('instagram_url'))
   guest.fill('#dj-search','@'+artist['instagram_url'].split('/')[3].upper())
   assert guest.locator('#dj-'+artist['id']).is_visible()
   assert guest.locator('#dj-list .dj:visible').count()<25
   guest.fill('#dj-search','')
   assert guest.locator('#dj-list .dj:visible').count()==25
   guest.goto(site+'/lineup/');guest.get_by_text('BASSBREWER',exact=True).first.wait_for();pic('lineup',guest)
   go('artists');click('paste');names=json.loads(subprocess.check_output(['node','--input-type=module','-e','import {names} from "./backstage/seed.js";console.log(JSON.stringify(names))']))
   page.fill('#paste','\n'.join(f'{n}\t\t\t{1+i//5}' for i,n in enumerate(names)));click('import');click('applyBulk');go('rounds');pic('rounds');save()
   go('publish');click('stage','rounds');click('allRounds')
   for n in (1,3):page.check(f'input[data-reveal="{n}"]')
   click('confirmRelease');page.check('[name=approveRelease]');click('publish')
   page.wait_for_selector('dialog',state='hidden')
   half=get()
   assert half['releasedRounds']==[1,3] and sum(1 for dj in half['artists'] if 'round' in dj)==10
   guest.reload();guest.wait_for_selector('[data-round="3"]:visible')
   assert not guest.locator('[data-round="2"]').is_visible()
   go('publish');click('stage','rounds');click('allRounds');publish('rounds')
   assert sum(1 for dj in get()['artists'] if 'round' in dj)==25
   go('times');click('arrange');click('confirmFit');pic('times');save()
   publish('times');pic('publisher');assert get()['artists'][21]['end']=='2027-01-23T13:11:00.000Z'
   previous={x['id']:x for x in get()['artists']}
   go('rounds');click('place',next(iter(previous)))
   page.select_option('[name=other]',list(previous)[21]);click('swap');click('confirmSlot')
   save();assert get()['artists']==list(previous.values())
   go('publish');click('stage','times')
   assert '2 changes' in page.locator('#releaseCheck').inner_text()
   publish('times')
   assert sum(x!=previous[x['id']] for x in get()['artists'])==2
   go('studio');page.get_by_text('Download PNG').wait_for();page.wait_for_timeout(500);pic('studio')
   for w in (320,390,768,1440):
    page.set_viewport_size({'width':w,'height':900})
    for section in ['home','artists','rounds','times','publish','studio','history']:
     go(section);page.wait_for_timeout(150)
     if w==390 and section in ['home','times','artists']:pic('mobile'+section)
     overflow=page.evaluate('document.documentElement.scrollWidth-window.innerWidth')
     assert overflow<=2, (section,w,overflow)
   go('history');click('past',poster['revision'])
   page.wait_for_selector('#dlgtitle')
   assert page.locator('#dlgtitle').text_content()=='Revision '+str(poster['revision'])
   click('close')
   guest.goto(site+'/');guest.wait_for_selector('.profile-key:visible')
   publish('hidden');assert get()['artists']==[]
   guest.evaluate("window.dispatchEvent(new Event('online'))")
   guest.wait_for_selector('.profile-key',state='hidden')
   assert guest.locator('#dj-list .dj').count()==0
   assert guest.locator('#guest-lineup').is_hidden()
   click('logout');page.wait_for_selector('[name=email]')
   assert not errors,errors
   print('CHECKED login, private review, 25 roster, bulk, approval, publication, timings, studio, withdrawal and logout. Browser errors',errors)
  except Exception as ex:
   print(str(ex),page.locator('body').inner_text()[-1250:],errors);pic('failure');raise
  finally:br.close()
finally:
 server.terminate();server.wait();temp.cleanup()

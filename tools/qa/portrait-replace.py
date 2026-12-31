"""Offline browser regression for explicitly replacing a matching public portrait."""
import base64
import copy
import hashlib
import io
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from PIL import Image
from playwright.sync_api import expect, sync_playwright

ROOT = Path('dist').resolve()
BASE = 'https://showdown.test/admin/'
PHOTO = 'https://showdownaus.com/api/portrait?id='

def jpeg(colour):
    buf = io.BytesIO()
    Image.new('RGB', (56,56), colour).save(buf, format='JPEG')
    b64 = base64.b64encode(buf.getvalue()).decode()
    return hashlib.sha256(b64.encode()).hexdigest(), b64

def file(i, colour):
    buf = io.BytesIO()
    Image.new('RGB',(84,56),colour).save(buf,format='PNG')
    return dict(name=f'fixture-{i}.png', mimeType='image/png',buffer=buf.getvalue())

def exercise(browser, width, mode):
    actor = 'Joel' if width in (390,1440) else 'Dene'
    artists, images, public = [], {}, []
    for i in range(25):
        id, b64 = jpeg((i*8,120,150))
        images[id] = b64
        a = dict(id=f'fixture-{i}', name=f'Synthetic {i:02}', photo=id, credit='', nameOK=True,
                 profileOK=True, photoOK=True, genres='Fixture sound', city='Fixture city', bio='Public bio',
                 instagram=f'https://www.instagram.com/fixture_{i}/', notes='Private note',
                 owner='Joel' if i%2 else 'Dene', locked=False)
        artists.append(a)
        public.append(dict(id=a['id'],name=a['name'],photo=PHOTO+id,credit='', genres=a['genres'],
                           city=a['city'],bio=a['bio'],instagram=a['instagram']))
    artists[2]['credit'] = 'Credits to keep'
    public[2]['credit'] = 'Credits to keep'
    artists[3]['bio'] = 'Pending private bio'
    artists[4]['photo'] = ''
    artists[5]['photoOK'] = False
    artists[6]['name'] = 'Private rename'
    artists[7]['photo'], b64 = jpeg('purple')
    images[artists[7]['photo']] = b64
    artists[8]['photo'] = ''
    public[8].pop('photo')
    state=dict(actor=actor,version=8,initialRevision=1,history=[],
               draft=dict(artists=artists,notice='',length=10,change=2,reset=5,welcome=10,awards=10),
               invites=[dict(artist='fixture-9', expires=9999999999999),
                        dict(artist='fixture-10', suggestion={'bio':'New reply'},expires=9999999999999)],
               published=dict(schema=1,event='melbourne-2027',notice='',stage='lineup',revision=4,
                publishedAt='2026-12-29T00:00:00Z',artists=public))
    before=copy.deepcopy(state)
    calls, errors, uploads = [], [], {}
    ctx=browser.new_context(viewport=dict(width=width,height=900),service_workers='block')
    page=ctx.new_page()
    page.set_default_timeout(6500)
    page.on('pageerror',lambda e: errors.append(str(e)))

    def route(r):
        u=urlsplit(r.request.url)
        if u.hostname!='showdown.test':
            errors.append('Unexpected external request')
            return r.abort()
        if u.path=='/api/backstage':
            b=r.request.post_data_json
            action=b['action']
            calls.append(action)
            if len(calls)>1:
                assert b['expectedOwner']==actor
            if action=='photo':
                out=images[b['id']]
                if mode=='badPreview' and b['id']==artists[1]['photo']:
                    out=images[artists[0]['photo']]
                return r.fulfill(json={'jpeg':out})
            if action=='upload':
                id=hashlib.sha256(b['jpeg'].encode()).hexdigest()
                if mode=='partial' and calls.count('upload')==2:
                    return r.fulfill(status=503,json={'error':'Synthetic upload outage'})
                if mode=='wrongHash':
                    return r.fulfill(json={'id':'a'*64})
                uploads[id]=b['jpeg']
                images[id]=b['jpeg']
                return r.fulfill(json={'id':id})
            if action=='save':
                assert b['version']==state['version']
                state['version']+=1
                state['draft']=b['draft']
            else:
                assert action=='load'
            return r.fulfill(json=state)
        assert r.request.method=='GET'
        p=(ROOT / u.path.lstrip('/')).resolve()
        if p.is_dir(): p/='index.html'
        assert p.is_relative_to(ROOT)
        return r.fulfill(path=p)
    ctx.route('**/*',route)
    page.goto(BASE)
    page.locator('nav [data-val=artists]').click()
    def btn(action):
        return page.locator(f'[data-act="{action}"]:visible').first
    def choose():
        btn('portraitBatch').click()
        expect(page.locator('#portraitFiles')).to_be_focused()
        page.locator('#replacePortraits').check()

    choose()
    page.locator('#portraitFiles').set_input_files([file(i,(15,10+i*18,225)) for i in range(11)])
    btn('previewPortraitBatch').click()
    expect(page.locator('#dlgtitle')).to_have_text('Review portrait matches')
    chosen=page.locator('#pop [data-portrait-choice]')
    want=1 if mode=='badPreview' else 2
    expect(chosen).to_have_count(want)
    expect(page.locator('#pop [data-portrait-choice]:checked')).to_have_count(0)
    expect(page.locator('#pop img')).to_have_count(want*2)
    expect(page.locator('#pop')).to_contain_text('Current public portrait')
    expect(page.locator('#pop')).to_contain_text('Proposed replacement')
    for text in ['credit','profile fields','published portrait','approval','artist review']:
        expect(page.locator('#pop')).to_contain_text(text)
    assert page.evaluate("document.querySelector('#pop').scrollWidth <= document.querySelector('#pop').clientWidth+1")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")
    assert not uploads and state==before
    btn('applyPortraitBatch').click()
    expect(page.locator('#modalmsg')).to_contain_text('Select at least one portrait')
    assert calls.count('upload')==0
    chosen.nth(0).check()
    if want==2:chosen.nth(1).check()
    if mode=='conflict':
        state['version']+=1
        state['draft']['artists'][0]['bio']='Concurrent draft'
    if mode=='invite':
        state['invites'].append(dict(artist='fixture-1',expires=9999999999999))
    if mode=='drift':
        state['published']['artists'][0]['photo']=public[1]['photo']
    beforeApply=copy.deepcopy(state)
    btn('applyPortraitBatch').click()
    expect(page.locator('#dlgtitle')).to_have_text('Private portrait upload result')
    assert state==beforeApply
    if mode in ('conflict','wrongHash','drift'):
        assert not uploads
        expect(page.locator('#pop')).to_contain_text('0 portraits')
        expect(page.locator('#pop')).to_contain_text('Not uploaded')
        expect(page.locator('#pop')).to_contain_text('Synthetic 00')
    else:
        count=2 if mode=='normal' else 1
        assert len(uploads)==count
        if mode=='partial':
            expect(page.locator('#pop')).to_contain_text('Not uploaded')
            expect(page.locator('#pop')).to_contain_text('Synthetic 01')
        if mode=='invite':
            expect(page.locator('#pop')).to_contain_text('Has an open artist review or reply')
    btn('close').click()
    if uploads:
        if mode=='partial':
            choose()
            page.locator('#portraitFiles').set_input_files([file(0,'red'),file(1,'blue')])
            btn('previewPortraitBatch').click()
            expect(page.locator('#pop [data-portrait-choice]')).to_have_count(1)
            expect(page.locator('#pop')).to_contain_text('Synthetic 00')
            expect(page.locator('#pop')).to_contain_text('published portrait')
            btn('close').click()
        btn('save').click()
        expect(btn('refresh')).to_be_visible()
        for idx,a in enumerate(state['draft']['artists']):
            orig=before['draft']['artists'][idx]
            if idx==0 or (idx==1 and mode=='normal'):
                assert a['photo'] in uploads and not a['profileOK'] and not a['photoOK']
                assert a['nameOK']
                orig={**orig,'photo':a['photo'],'profileOK':False,'photoOK':False}
            for key,val in orig.items():
                assert a[key]==val,(idx,key)
    assert state['published']==beforeApply['published']
    assert not any(c.startswith('publish') for c in calls)
    assert not errors,errors
    ctx.close()
    print('PASS',width,actor,mode,'explicit opt-in, protected draft and unchanged release')

with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    try:
        for width,mode in [(320,'normal'),(390,'partial'),(768,'badPreview'),(1440,'normal'),
                           (390,'conflict'),(390,'invite'),(390,'wrongHash'),(390,'drift')]:
            exercise(b,width,mode)
    finally:
        b.close()


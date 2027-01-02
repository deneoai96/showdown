"""Offline Chrome end-to-end. Real Backstage, SQLite and WebAuthn, simulated RPC and email."""
import json
import os
import subprocess
import time
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

SERVER = r"""
import {handle} from './backstage/server.js';
import {database} from './tools/local-db.mjs';
import {owners} from './backstage/owners.js';
import {createHash} from 'node:crypto';
import {createInterface} from 'node:readline';
const db=database(),site='https://showdownaus.com';
const env={SHOWDOWN_BACKSTAGE_KEY:'0'.repeat(64),SUPABASE_URL:'https://tnagrhznsoieoqozeycw.supabase.co'};
owners.set(createHash('sha256').update('fixture@example.invalid').digest('hex'),'Dene');
let code,proof,key,challenge,ticket;
global.fetch=async(url,opts)=>{
 if(!url.endsWith('/rpc/showdown_access_v1'))throw Error('Unexpected call');
 const p=JSON.parse(opts.body).p;
 const res=Response.json;
 switch(p.op){
  case 'email':return res({ok:true});
  case 'account':return res({actor:'Dene',fresh:true,password:!!proof,devices:[],keys:key?[{id:key.id,created:Date.now(),label:'Chrome'}]:[]});
  case 'setPassword':proof=p.proof;return res({ok:true});
  case 'assertBegin':case 'enrolBegin':challenge=p.challenge;ticket=p.ticket;return res({ok:true});
  case 'assertRead':case 'enrolRead':
   if(ticket!==p.ticket)return res({error:'challenge'});
   ticket=null;return res({challenge,pub:key?.pub,counter:key?.counter});
  case 'enrolFinish':key=p;return res({ok:true});
  case 'password':case 'assertFinish':
   if(p.op==='password'&&(!proof||p.proof!==proof))return res({error:'invalid'});
   db.sqlite.prepare('insert into sessions values(?,?,?)').run(p.newSid,'Dene',Date.now()+28800000);
   return res({actor:'Dene'});
 }
 throw Error('Unexpected operation');
};
for await(const line of createInterface({input:process.stdin})){
 const {cookie,body}=JSON.parse(line);
 const req=new Request(site+'/api/backstage',{method:'POST',headers:{Origin:site,Cookie:cookie,'Content-Type':'application/json'},body});
 const r=await handle(req,db,{env,send:async(_,c)=>{code=c}});
 console.log(JSON.stringify({status:r.status,body:await r.json(),cookie:r.headers.get('set-cookie'),code}));
}
"""
root = Path('dist').resolve()
site = 'https://showdownaus.com'
server = subprocess.Popen(['node','--input-type=module','-e',SERVER], stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, text=True, encoding='utf-8')
codes, errors = [], []

def intercept(route):
    req = route.request
    assert req.url.startswith(site+'/')
    path = urlsplit(req.url).path
    if path == '/api/backstage':
        server.stdin.write(json.dumps(dict(cookie=req.all_headers().get('cookie',''),body=req.post_data))+'\n')
        server.stdin.flush()
        r = json.loads(server.stdout.readline())
        if r.get('code'):
            codes.append(r['code'])
        return route.fulfill(status=r['status'],json=r['body'],headers={'Set-Cookie':r['cookie']} if r['cookie'] else {})
    file = (root / path.lstrip('/')).resolve()
    assert file.is_relative_to(root)
    if file.is_dir():
        file /= 'index.html'
    return route.fulfill(path=file)

try:
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        ctx = browser.new_context(viewport={'width':390,'height':844},service_workers='block')
        ctx.route('**/*',intercept)
        page = ctx.new_page()
        page.on('pageerror',lambda e: errors.append(str(e)))
        page.set_default_timeout(5000)
        cdp = ctx.new_cdp_session(page)
        cdp.send('WebAuthn.enable')
        cdp.send('WebAuthn.addVirtualAuthenticator',{'options':dict(protocol='ctap2',transport='internal',
            hasResidentKey=True,hasUserVerification=True,isUserVerified=True,automaticPresenceSimulation=True)})
        page.goto(site+'/admin/')
        page.click('#recoverAccount')
        page.fill('[name=email]','fixture@example.invalid')
        page.check('#trustedDevice')
        page.click('#access [type=submit]')
        page.wait_for_selector('[name=code]')
        page.fill('[name=code]',codes[-1])
        page.click('#access [type=submit]')
        page.wait_for_selector('#passwordSetup')
        def trusted():
            session=next(x for x in ctx.cookies() if x['name']=='__Host-sd-session')
            assert session['httpOnly'] and session['secure'] and session['sameSite']=='Strict'
            assert abs(session['expires']-time.time()-2592000)<90
        trusted()
        assert page.get_attribute('#passwordSetup [name=password]', 'minlength') == '10'
        for invalid in ['abcdefghij', 'abcdefghi ', 'abcdefgh!']:
            page.fill('[name=password]',invalid)
            page.fill('[name=confirmation]',invalid)
            page.click('#passwordSetup [type=submit]')
            if len(invalid) >= 10:
                expect(page.locator('.account-panel [role=status]')).to_contain_text('special character')
            else:
                assert not page.eval_on_selector('#passwordSetup [name=password]', 'e=>e.checkValidity()')
        password='TestOnly9!'
        page.fill('[name=password]',password)
        page.fill('[name=confirmation]',password)
        page.click('#passwordSetup [type=submit]')
        status=page.locator('.account-panel [role=status]')
        expect(status).to_contain_text('Password saved')
        page.click('#newPasskey')
        expect(status).to_contain_text('Passkey added')
        assert page.eval_on_selector('.account-panel','e=>e.scrollWidth<=e.clientWidth+1')
        page.click('#closeAccount')
        page.click('[data-act=logout]:visible')
        page.click('#passwordMode')
        page.fill('[name=email]','fixture@example.invalid')
        page.fill('[name=password]','not correct')
        page.click('#access [type=submit]')
        expect(page.locator('#signerror')).to_contain_text('Sign-in failed')
        page.fill('[name=password]',password)
        page.check('#trustedDevice')
        page.click('#access [type=submit]')
        page.wait_for_selector('#openAccount')
        trusted()
        page.click('[data-act=logout]:visible')
        page.check('#trustedDevice')
        page.click('#keyLogin')
        page.wait_for_selector('#openAccount')
        trusted()
        assert not errors,errors
        print('PASS email recovery, password, rejected password, virtual passkey and trusted sessions')
        browser.close()
finally:
    server.terminate()


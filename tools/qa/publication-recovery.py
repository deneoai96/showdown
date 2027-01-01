"""Interrupted publication uses disposable local accounts and no production writes."""
import os
import json
import sys
import socket
import subprocess
from playwright.sync_api import expect, sync_playwright


def exercise(browser, site, mode, width, owner, resume=""):
    ctx = browser.new_context(viewport={'width': width, 'height': 860}, service_workers='block', reduced_motion='reduce', has_touch=mode.startswith('cleanup-') and width<768)
    p = ctx.new_page()
    p.set_default_timeout(6500)
    calls, faults, errors, held, changed = [], [], [], [], []
    actor = 'Dene' if owner == 'dene' else 'Joel'
    other = 'Joel' if owner == 'dene' else 'Dene'
    receipt_key = 'showdown.backstage.publication.v1.'+actor
    cleanup = mode.startswith('cleanup-')
    reloaded = mode.startswith('reload-')
    dropped = mode in ('dropped','reload-dropped','reload-held','read-false-draft','read-false-public')
    p.on('pageerror', lambda e: errors.append(str(e)))

    def api(action, **fields):
        r = p.request.post(site+'/api/backstage', headers={'Origin': site}, data={'action': action, **fields})
        assert r.status == 200, r.json()
        return r.json()

    def act(key, value=None):
        sel = f'[data-act="{key}"]' + (f'[data-val="{value}"]' if value else '')
        p.locator(sel+':visible').first.click()

    def intercept(r):
        if not r.request.url.startswith(site+'/'):
            return r.abort()
        if r.request.url == site+'/api/backstage':
            action = r.request.post_data_json['action']
            calls.append(action)
            # Only the explicit reauthentication step receives a synthetic
            # interrupted verification acknowledgement. The local server
            # actually redeems the code and establishes the owner cookie.
            if resume and action == 'verify' and calls.count('verify') > 1:
                response = r.fetch()
                assert response.status == 200
                return r.fulfill(response=response, json={'ok': True})
            if action in ('publishProfiles', 'publish'):
                assert sum(a in ('publishProfiles','publish') for a in calls)==1
                if mode=='storage-blocked':
                    raise AssertionError('Publication was sent despite unavailable receipt storage')
                if mode=='rejected':
                    return r.fulfill(status=409,json={'error':'Synthetic changed draft'})
                if mode in ('dropped','reload-dropped','read-false-draft','read-false-public'):
                    return r.abort('failed')
                if mode=='reload-inflight-commit':
                    response=r.fetch()
                    assert response.status==200
                    held.append(r)
                    return
                if mode in ('held','reload-held'):
                    held.append(r)
                    return
                response = r.fetch()
                assert response.status == 200
                if mode=='success' or (cleanup and 'lost' not in mode):
                    return r.fulfill(response=response)
                if mode == 'partial':
                    return r.fulfill(response=response, json={'ok': True})
                if mode == 'receipt-epoch':
                    data = response.json()
                    data['initialRevision'] -= 1
                    return r.fulfill(response=response, json=data)
                if mode == 'different':
                    data = response.json()
                    data['published']['notice'] = 'Synthetic wrong reply'
                    return r.fulfill(response=response, json=data)
                if mode == 'actor':
                    data = response.json()
                    data['actor'] = other
                    return r.fulfill(response=response, json=data)
                return r.abort('failed')
            if action == 'load' and faults:
                fault = faults.pop(0)
                if fault == 'partial':
                    return r.fulfill(status=200, json={})
                if fault == 'held':
                    held.append(r)
                    return
                if fault == 'expired':
                    return r.fulfill(status=401, json={'error': 'Please sign in.'})
                if fault == 'wrong-owner':
                    response = r.fetch()
                    data = response.json()
                    data['actor'] = other if data['actor'] == actor else actor
                    return r.fulfill(response=response, json=data)
                if fault in ('false-draft', 'false-public', 'epoch'):
                    response = r.fetch()
                    data = response.json()
                    if fault == 'false-draft':
                        data['draft']['artists'][5]['notes'] = 'False same-version draft'
                    elif fault == 'false-public':
                        data['published']['notice'] = 'False same-version public release'
                    else:
                        data['initialRevision'] -= 1
                    return r.fulfill(response=response, json=data)
        if r.request.url == site+'/lineup.json' and mode in ('feeds','reload-feeds') and not getattr(intercept, 'ready', False):
            return r.fulfill(status=503, json={'error':'Synthetic outage'})
        if (r.request.url == site+'/lineup.json' and mode == 'race'
                and 'publishProfiles' in calls and not changed):
            current=api('load')
            current['draft']['artists'][5]['notes']='Concurrent edit during feed verification'
            changed.append(api('save',version=current['version'],draft=current['draft']))
        r.continue_()

    def sign_in_again(who, raw, load_fault=''):
        before_counts = {key: calls.count(key) for key in ('login', 'verify', 'sessionStatus')}
        p.fill('[name=email]', who.lower()+'@example.invalid')
        p.click('#access [type=submit]')
        p.wait_for_selector('[name=code]')
        p.click('#access [type=submit]')
        if resume:
            expected = 'Dene' if who.lower() == 'dene' else 'Joel'
            expect(p.locator('#verifyRecovery')).to_be_visible()
            p.get_by_role('button', name='Check current sign-in').click()
            go = p.get_by_role('button', name='Continue as '+expected)
            expect(go).to_be_visible()
            assert p.evaluate('(key)=>sessionStorage.getItem(key)', receipt_key) == raw
            if load_fault:
                faults.append(load_fault)
                go.click()
                expect(p.locator('#verifyRecoveryStatus')).to_contain_text('Could not open the confirmed owner workspace')
                assert p.locator('.hero').count() == 0
                assert p.locator('#publicationRecoveryHome').count() == 0
                assert p.evaluate('(key)=>sessionStorage.getItem(key)', receipt_key) == raw
                p.get_by_role('button', name='Check current sign-in').click()
                expect(go).to_be_visible()
            # Exercise explicit owner confirmation with keyboard on desktop.
            if width >= 768:
                go.focus()
                p.keyboard.press('Enter')
            else:
                go.click()
        p.wait_for_selector('.hero')
        if resume:
            expect(p.locator('#view h1')).to_be_focused()
            assert calls.count('login') == before_counts['login']+1
            assert calls.count('verify') == before_counts['verify']+1
            assert calls.count('sessionStatus') == before_counts['sessionStatus']+(2 if load_fault else 1)
            assert p.evaluate('(key)=>sessionStorage.getItem(key)', receipt_key) == raw
            assert sum(a in ('publishProfiles','publish') for a in calls)==1

    preflight = mode.startswith('storage-preflight-')
    fault = mode.removeprefix('storage-preflight-')
    if preflight:
        p.add_init_script("""(() => {
          const get=Storage.prototype.getItem,set=Storage.prototype.setItem,remove=Storage.prototype.removeItem;
          const applies=(key)=>String(key).startsWith('showdown.backstage.publication.');
          window.__storageFault='none';
          Storage.prototype.getItem=function(key){
            if(applies(key)&&window.__storageFault==='read')throw Error('Synthetic storage read denied');
            return get.call(this,key);
          };
          Storage.prototype.setItem=function(key,value){
            if(applies(key)&&window.__storageFault==='write')throw Error('Synthetic storage write denied');
            if(applies(key)&&window.__storageFault==='silent-write')return;
            return set.call(this,key,value);
          };
          Storage.prototype.removeItem=function(key){
            if(applies(key)&&window.__storageFault==='remove')throw Error('Synthetic storage remove denied');
            if(applies(key)&&window.__storageFault==='silent-remove')return;
            return remove.call(this,key);
          };
        })()""")
    if cleanup:
        # Only the actual owner receipt fails removal. The preflight probe
        # and marker retention still succeed; the publication can commit.
        p.add_init_script("""(() => {
          const remove=Storage.prototype.removeItem;
          window.__cleanupFault='"""+('silent' if 'silent' in mode else 'throw')+"""';
          const key="""+json.dumps(receipt_key)+""";
          Storage.prototype.removeItem=function(name){
            if(name===key && window.__cleanupFault==='throw')throw Error('Synthetic receipt removal denied');
            if(name===key && window.__cleanupFault==='silent')return;
            return remove.call(this,name);
          };
        })()""")
    p.route('**/*', intercept)
    p.goto(site+'/admin/')
    p.fill('[name=email]', owner+'@example.invalid')
    p.click('#access [type=submit]')
    p.wait_for_selector('[name=code]')
    p.click('#access [type=submit]')
    p.wait_for_selector('.hero')
    before = api('load')
    draft = before['draft']
    draft['artists'][0].update(bio='Approved '+mode, profileOK=True)
    draft['artists'][1].update(bio='Private unseen '+mode, profileOK=False, notes='Private note')
    draft['artists'][2].update(bio='Another approved '+mode, profileOK=True)
    draft['notice'] = 'Synthetic private notice '+mode
    saved = api('save', version=before['version'], draft=draft)
    old_public = saved['published']
    act('refresh')
    if preflight and fault not in ('late','marker'):
        p.evaluate('(fault)=>window.__storageFault=fault',fault)
    act('go','publish')
    if preflight:
        status=p.locator('#publicationStorageStatus')
        review=p.locator('[data-act=selectProfiles]')
        retry=p.locator('[data-act=retryPublicationStorage]')
        if fault in ('late','marker'):
            act('selectProfiles')
            p.check(f'[name=profileArtist][value="{draft["artists"][0]["id"]}"]')
            if fault=='marker':
                raw=json.dumps({'version':saved['version'],'before':old_public['revision']},separators=(',',':'))
                p.evaluate('([key,value])=>sessionStorage.setItem(key,value)',[receipt_key,raw])
                act('reviewSelectedProfiles')
                expect(p.locator('#dlgtitle')).to_have_text('Check publication')
                assert p.evaluate('(key)=>sessionStorage.getItem(key)',receipt_key)==raw
                assert not any(a in ('publishProfiles','publish') for a in calls)
                assert api('load')==saved
                assert not errors, errors
                print('PASS',mode,width,owner,'late receipt opens read-only recovery',flush=True)
                ctx.close()
                return
            p.evaluate("window.__storageFault='write'")
            act('reviewSelectedProfiles')
            expect(p.locator('#modalmsg')).to_contain_text('No publication was sent')
            expect(p.locator('#dlgtitle')).to_have_text('Select artist profile updates')
            act('close')
        expect(status).to_be_visible()
        expect(status).to_contain_text('Publishing is paused')
        expect(review).to_be_disabled()
        # Stage/preview and read-only public checks remain available.
        expect(p.locator('#verifyFeeds')).to_be_enabled()
        act('stage','hidden')
        expect(p.locator('[data-act=confirmRelease]')).to_be_disabled()
        expect(p.locator('[name=notice]')).to_be_editable()
        p.fill('[name=notice]','Synthetic new private draft')
        expect(p.locator('#releaseCheck [data-act=save]')).to_be_enabled()
        p.evaluate("window.__storageFault='none'")
        expect(retry).to_be_visible()
        retry.click()
        expect(status).to_be_hidden()
        expect(review).to_be_enabled()
        assert not any(a in ('publishProfiles','publish','sessionStatus') for a in calls),calls
        assert calls.count('login')==1 and calls.count('verify')==1
        assert api('load')==saved
        assert p.evaluate('sessionStorage.length===0 && localStorage.length===0')
        assert not errors,errors
        print('PASS',mode,width,owner,'storage gate, private editing, explicit retry, no publication',flush=True)
        ctx.close()
        return
    if mode in ('withdraw','reload-withdraw') or (cleanup and 'withdraw' in mode):
        act('stage','hidden')
        act('confirmRelease')
        p.check('[name=approveRelease]')
        act('publish')
    else:
        act('selectProfiles')
        p.check(f'[name=profileArtist][value="{draft["artists"][0]["id"]}"]')
        act('reviewSelectedProfiles')
        for key in ('approveLinks','approveProfiles','approveRelease'):
            box=p.locator(f'[name={key}]')
            if box.count():
                box.check()
        if mode=='storage-blocked':
            p.evaluate("""() => {
            const original=Storage.prototype.setItem;
            Storage.prototype.setItem=function(key,value){
                if(key.startsWith('showdown.backstage.publication.v1.'))throw Error('Synthetic storage denied');
                return original.call(this,key,value);
            };
        }""")
        act('publishSelectedProfiles')
    if cleanup:
        if 'lost' in mode:
            expect(p.locator('#dlgtitle')).to_have_text('Check publication')
        else:
            expect(p.locator('#feedResult')).to_have_attribute('data-result','ok')
        raw=p.evaluate('(key)=>sessionStorage.getItem(key)',receipt_key)
        assert json.loads(raw)=={'version':saved['version'],'before':old_public['revision']},raw
        actual=api('load')
        assert actual['published']['revision']==old_public['revision']+1
        assert actual['draft']==saved['draft']
        if 'withdraw' in mode:
            assert actual['published']['stage']=='hidden'
        else:
            assert actual['published']['artists'][0]['bio']=='Approved '+mode
            assert actual['published']['artists'][1:]==old_public['artists'][1:]
        # A distinct owner marker must never be removed by this recovery.
        other_key='showdown.backstage.publication.v1.'+other
        other_raw=json.dumps({'version':2,'before':1},separators=(',',':'))
        p.evaluate('([key,value])=>sessionStorage.setItem(key,value)',[other_key,other_raw])
        if 'lost' not in mode:
            expect(p.locator('#feedResult')).to_contain_text('could not clear the receipt')
            expect(p.locator('#pendingPublication')).to_contain_text('could not clear the receipt')
            act('openPublicationCheck')
            expect(p.locator('#releaseRecoveryStatus')).to_contain_text('could not clear the receipt')
        else:
            expect(p.locator('#dlgtitle')).to_have_text('Check publication')
        act('checkPublication')
        # Reconciliation succeeded, but the local marker is retained: keep
        # the action visible and accurately explain the remaining failure.
        expect(p.locator('#releaseRecoveryStatus')).to_contain_text('public feeds agree')
        expect(p.locator('#releaseRecoveryStatus')).to_contain_text('could not clear the receipt')
        expect(p.locator('#pop')).to_be_visible()
        expect(p.locator('[data-act=checkPublication]')).to_have_text('Check again and clear receipt')
        assert p.evaluate('(key)=>sessionStorage.getItem(key)',receipt_key)==raw
        assert p.evaluate('(key)=>sessionStorage.getItem(key)',other_key)==other_raw
        if 'reload' in mode:
            act('close')
            expect(p.locator('#pendingPublication')).to_contain_text('could not clear the receipt')
            # Private editing is still allowed, and a later saved draft must
            # be adopted on an explicit retry without republishing.
            expect(p.locator('[name=notice]')).to_be_editable()
            latest=api('load')
            latest['draft']['artists'][5]['notes']='Later private draft after cleanup failure'
            actual=api('save',version=latest['version'],draft=latest['draft'])
            p.reload()
            expect(p.locator('#publicationRecoveryHome')).to_be_visible()
            act('go','publish')
            act('openPublicationCheck')
            # After reload only the numeric marker is known, never the
            # previous confirmation. Reconcile again, still with failed cleanup.
            act('checkPublication')
            expect(p.locator('#releaseRecoveryStatus')).to_contain_text('public feeds agree')
            expect(p.locator('#releaseRecoveryStatus')).to_contain_text('could not clear the receipt')
            assert api('load')==actual
            assert p.evaluate('(key)=>sessionStorage.getItem(key)',receipt_key)==raw
        p.evaluate("window.__cleanupFault='none'")
        retry=p.locator('[data-act=checkPublication]')
        if width>=768:
            retry.focus()
            p.keyboard.press('Enter')
        else:
            retry.tap()
        expect(p.locator('#pop')).to_be_hidden()
        expect(p.locator('#pendingPublication')).to_have_count(0)
        expect(p.locator('#feedResult')).to_have_attribute('data-result','ok')
        assert p.evaluate('(key)=>sessionStorage.getItem(key)',receipt_key) is None
        assert p.evaluate('(key)=>sessionStorage.getItem(key)',other_key)==other_raw
        assert api('load')==actual
        assert p.request.get(site+'/api/lineup').json()==actual['published']
        assert sum(a in ('publishProfiles','publish') for a in calls)==1,calls
        assert calls.count('login')==1 and calls.count('verify')==1,calls
        assert not errors,errors
        print('PASS',mode,width,owner,'confirmed release, failed cleanup keeps explicit recovery open, later retry clears only owner receipt; one publication',flush=True)
        ctx.close()
        return
    if mode in ('storage-blocked','rejected','success'):
        if mode=='storage-blocked':
            expect(p.locator('#modalmsg')).to_contain_text('No publication was sent')
            assert not any(a in ('publishProfiles','publish') for a in calls)
            assert api('load')==saved
        elif mode=='rejected':
            expect(p.locator('#dlgtitle')).to_have_text('Saved draft changed')
            assert api('load')==saved
        else:
            p.wait_for_selector('#feedResult[data-result=ok]')
            expect(p.locator('#feedResult')).to_contain_text('saved')
            assert api('load')['published']['revision']==old_public['revision']+1
        assert p.evaluate('localStorage.length===0 && sessionStorage.length===0')
        assert not errors, errors
        print('PASS',mode,width,'receipt write failure sends nothing; definitive outcome clears marker',flush=True)
        ctx.close()
        return
    if mode in ('reload-held','reload-inflight-commit'):
        for _ in range(50):
            if held: break
            p.wait_for_timeout(50)
        assert len(held)==1
        # Reload before the interrupted request has returned any receipt.
        expect(p.locator('#pop')).to_be_visible()
        p.reload()
        p.wait_for_selector('.hero')
        try: held.pop().abort('failed')
        except Exception: pass
        expect(p.locator('#publicationRecoveryHome')).to_be_visible()
        act('go','publish')
        act('selectProfiles')
    if mode=='held':
        for _ in range(50):
            if held: break
            p.wait_for_timeout(50)
        assert len(held)==1
        p.keyboard.press('Escape')
        expect(p.locator('#pop')).to_be_visible()
        response=held[0].fetch()
        assert response.status==200
        held.pop().abort('failed')

    expect(p.locator('#dlgtitle')).to_have_text('Check publication', timeout=3500)
    expect(p.locator('#dlgtitle')).to_be_focused()
    expect(p.locator('[data-act=publishSelectedProfiles]')).to_have_count(0)
    expect(p.locator('[data-act=publish]')).to_have_count(0)
    assert p.evaluate('document.querySelector("#pop").scrollWidth <= document.querySelector("#pop").clientWidth+1')
    actual=api('load')
    if dropped:
        assert actual['published']==old_public
    else:
        assert actual['published']['revision']==old_public['revision']+1
        if mode in ('withdraw','reload-withdraw'):
            assert actual['published']['stage']=='hidden'
        else:
            now=actual['published']
            assert now['notice']==old_public['notice'] and now['stage']==old_public['stage']
            assert now['artists'][0]['bio']=='Approved '+mode
            assert now['artists'][1:]==old_public['artists'][1:]
        assert actual['draft']==saved['draft']

    if reloaded:
        # The marker must contain only the original numeric versions, never
        # approvals, owner addresses, selected IDs, drafts or public candidates.
        raw=p.evaluate('(key)=>sessionStorage.getItem(key)',receipt_key)
        assert json.loads(raw)=={'version':saved['version'],'before':old_public['revision']}, raw
        assert p.evaluate('localStorage.length===0 && sessionStorage.length===1')
        if mode=='reload-owner':
            act('close')
            act('logout')
            sign_in_again(other, raw)
            assert p.locator('#publicationRecoveryHome').count()==0
            act('go','publish')
            assert p.locator('#pendingPublication').count()==0
            assert api('load')['actor']==other
            assert p.evaluate('(key)=>sessionStorage.getItem(key)',receipt_key)==raw
            act('logout')
            sign_in_again(owner, raw, resume if resume in ('partial','wrong-owner') else '')
        elif mode not in ('reload-held','reload-inflight-commit'):
            if mode=='reload-expired' or resume:
                faults.append('expired')
            p.reload()
            if mode=='reload-expired' or resume:
                p.wait_for_selector('[name=email]')
                sign_in_again(owner, raw, resume if resume in ('partial','wrong-owner') else '')
            p.wait_for_selector('.hero')
        if mode not in ('reload-held','reload-inflight-commit'):
            expect(p.locator('#publicationRecoveryHome')).to_be_visible()
            act('go','publish')
            expect(p.locator('#pendingPublication')).to_be_visible()
            act('openPublicationCheck' if mode=='reload-withdraw' else 'selectProfiles')
        expect(p.locator('#dlgtitle')).to_have_text('Check publication')
        expect(p.locator('#dlgtitle')).to_be_focused()
        assert p.evaluate('(key)=>sessionStorage.getItem(key)',receipt_key)==raw
        assert sum(a in ('publishProfiles','publish') for a in calls)==1
    if mode=='superseded':
        actual=api('publish',version=actual['version'], stage='hidden')
    if mode in ('laterdraft','reload-laterdraft'):
        latest=api('load')
        latest['draft']['artists'][4]['notes']='Separate later edit'
        actual=api('save',version=latest['version'],draft=latest['draft'])
    if mode in ('read-false-draft', 'read-false-public', 'read-epoch', 'read-late-epoch'):
        # A contradictory complete success must not be mistaken for an
        # authoritative read, including the second read after feed verification.
        fault = {'read-false-draft':'false-draft', 'read-false-public':'false-public',
                 'read-epoch':'epoch', 'read-late-epoch':'epoch'}[mode]
        # Two identical fabricated reads used to pass the equality check
        # when the public feeds still matched the genuine saved revision.
        repeated = mode in ('read-false-draft', 'read-epoch')
        faults.extend(['pass', fault] if mode=='read-late-epoch' else [fault, fault] if repeated else [fault])
        act('checkPublication')
        expect(p.locator('#releaseRecoveryStatus')).to_contain_text('could not be checked')
        assert faults == ([fault] if repeated else [])
        faults.clear()
        assert p.evaluate('(key)=>sessionStorage.getItem(key)', receipt_key) is not None
        assert sum(a in ('publishProfiles','publish') for a in calls)==1
        assert api('load')==actual
    if mode=='retry':
        faults.append('partial')
        act('checkPublication')
        expect(p.locator('#releaseRecoveryStatus')).to_contain_text('could not')
    if mode=='expired':
        faults.append('expired')
        act('checkPublication')
        expect(p.locator('#dlgtitle')).to_have_text('Check your session')
        act('resumeSession')
        p.wait_for_selector('#pop',state='hidden')
        act('selectProfiles')
        expect(p.locator('#dlgtitle')).to_have_text('Check publication')
    if mode in ('feeds','reload-feeds'):
        act('checkPublication')
        expect(p.locator('#releaseRecoveryStatus')).to_contain_text('Poster unavailable')
        expect(p.locator('#pop')).to_be_visible()
        act('close')
        p.wait_for_selector('#pop',state='hidden')
        act('selectProfiles')
        expect(p.locator('#dlgtitle')).to_have_text('Check publication')
        intercept.ready=True
    if mode=='race':
        act('checkPublication')
        expect(p.locator('#releaseRecoveryStatus')).to_contain_text('changed during verification')
        assert len(changed)==1
        actual=changed[0]
    if mode=='cancelcheck':
        faults.append('held')
        act('checkPublication')
        for _ in range(50):
            if held: break
            p.wait_for_timeout(50)
        assert len(held)==1
        p.keyboard.press('Escape')
        p.wait_for_selector('#pop',state='hidden')
        expect(p.locator('#pendingPublication')).to_be_visible()
        held.pop().continue_()
        p.wait_for_load_state('networkidle')
        expect(p.locator('#pop')).to_be_hidden()
        act('openPublicationCheck')
        expect(p.locator('#dlgtitle')).to_have_text('Check publication')
    act('checkPublication')
    p.wait_for_selector('#pop',state='hidden')
    p.wait_for_selector('#feedResult[data-result=ok]')
    result=p.locator('#feedResult').inner_text()
    if dropped:
        assert 'No new public release was visible' in result
        assert actual['published']==old_public
    elif reloaded:
        assert 'cannot confirm that it matches the previously reviewed release' in result
        assert 'matches the reviewed release' not in result
    elif mode=='superseded':
        assert 'differs from the reviewed release' in result
    else:
        assert 'matches the reviewed release' in result
    assert api('load')==actual
    assert p.request.get(site+'/api/lineup').json()==actual['published']
    assert sum(a in ('publishProfiles','publish') for a in calls)==1, calls
    assert p.evaluate('(key)=>sessionStorage.getItem(key)',receipt_key) is None
    assert p.evaluate('sessionStorage.length===0 && localStorage.length===0')
    assert not errors, errors
    ctx.close()
    print('PASS', mode, width, owner, 'reauth='+resume if resume else '', 'single explicit publish; exact current release; private draft preserved', flush=True)


if __name__ == '__main__':
    modes=('partial','lost','dropped','different','actor','superseded','laterdraft','retry','expired','feeds','held','withdraw','race','cancelcheck',
           'reload-lost','reload-dropped','reload-held','reload-owner','reload-expired','reload-laterdraft','reload-feeds','storage-blocked','rejected','success','reload-withdraw','reload-inflight-commit',
           'receipt-epoch','read-false-draft','read-false-public','read-epoch','read-late-epoch')
    cases=[(mode,(320,390,768,1440)[i%4],('dene','joel')[i%2],'') for i,mode in enumerate(modes)]
    # Committed, dropped and withdrawn dispatches; explicit owner switch;
    # rejected workspace snapshot followed by read-only recovery.
    cases += [
        ('reload-expired',320,'dene','normal'),
        ('reload-expired',1440,'joel','normal'),
        ('reload-dropped',390,'joel','normal'),
        ('reload-dropped',768,'dene','normal'),
        ('reload-owner',390,'dene','wrong-owner'),
        ('reload-owner',1440,'joel','partial'),
        ('reload-withdraw',768,'joel','normal'),
        ('reload-withdraw',320,'dene','normal'),
    ]
    cases += [
        ('storage-preflight-read',320,'dene',''),
        ('storage-preflight-read',1440,'joel',''),
        ('storage-preflight-write',390,'joel',''),
        ('storage-preflight-remove',768,'dene',''),
        ('storage-preflight-silent-write',1440,'dene',''),
        ('storage-preflight-silent-remove',390,'dene',''),
        ('storage-preflight-late',768,'joel',''),
        ('storage-preflight-marker',320,'joel',''),
    ]
    cases += [
        ('cleanup-ack',320,'dene',''),
        ('cleanup-ack-silent',1440,'joel',''),
        ('cleanup-lost',390,'joel',''),
        ('cleanup-lost-silent-reload',768,'dene',''),
        ('cleanup-ack-reload',390,'dene',''),
        ('cleanup-withdraw-silent',1440,'joel',''),
    ]
    for mode,width,owner,resume in cases:
        if len(sys.argv)>1 and ('verify-resume' if resume else 'storage-preflight' if mode.startswith('storage-preflight-') else 'cleanup' if mode.startswith('cleanup-') else mode) not in sys.argv[1:]: continue
        with socket.socket() as sock:
            sock.bind(('127.0.0.1',0))
            port=str(sock.getsockname()[1])
        site='http://127.0.0.1:'+port
        server=subprocess.Popen(['node','tools/rehearse.mjs'], stdout=subprocess.PIPE,
                                env={**os.environ,'PORT':port})
        try:
            assert site+'/admin/' in server.stdout.readline().decode()
            with sync_playwright() as pw:
                browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
                try:
                    exercise(browser,site,mode,width,owner,resume)
                finally:
                    browser.close()
        finally:
            server.terminate()
            server.wait(timeout=10)

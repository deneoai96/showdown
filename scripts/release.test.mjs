import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,cp,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {melbourne} from './event.mjs';

test('successful withdrawal replaces all public sales surfaces and is reversible',async t=>{
  const cwd=await mkdtemp(join(tmpdir(),'showdown-release-'));
  t.after(()=>rm(cwd,{recursive:true,force:true}));
  for(const path of ['index.template.html','vercel.json','public','data']) {
    await cp(path,join(cwd,path),{recursive:true});
  }
  const build=new URL('./build.mjs',import.meta.url).href;
  const preview=new URL('./standalone.mjs',import.meta.url).href;
  const env={...process.env,SUPABASE_URL:'https://tnagrhznsoieoqozeycw.supabase.co',
    SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',CF_PAGES:'1',CF_PAGES_BRANCH:'main',
    SHOWDOWN_BACKSTAGE_KEY:'c'.repeat(64),BACKSTAGE:''};
  function release(rows,status=200,gateStatus=200){
    const program=`let checked=false;
      globalThis.fetch=async(url,options)=>{
        const path=new URL(url).pathname;
        if(path==='/rest/v1/rpc/showdown_backstage_v1'){
          const {p_ops}=JSON.parse(options.body);
          if(p_ops.length!==1 || p_ops[0].op!=='publication') throw Error('Unexpected operation');
          checked=true;
          return Response.json([{results:[]}],{status:${gateStatus}});
        }
        if(path!=='/rest/v1/showdown_events') throw Error('Unexpected source');
        return Response.json(${JSON.stringify(rows)},{status:${status}});
      };
      await import(${JSON.stringify(build)});
      if(!checked)throw Error('Production gate skipped');
      await import(${JSON.stringify(preview)});`;
    execFileSync(process.execPath,['--input-type=module','-e',program],{cwd,env,stdio:'pipe'});
  }
  const fixture=fileURLToPath(new URL('../tools/qa/release-fixture.mjs',import.meta.url));
  const check=(...args)=>execFileSync(process.execPath,[fixture,...args],{cwd,env,stdio:'pipe'});
  const read=path=>readFile(join(cwd,'dist',path),'utf8');
  release([melbourne]);
  check();
  check('--launch');
  const initial=await read('index.html');
  // Keep the live reader and calendar correct while introducing stale static assets.
  for(const [file,change,reason] of [
    ['index.html',s=>s.replace('href="/directions"','href="/other"'),/Missing directions fallback/],
    ['_routes.json',s=>{
      const routes=JSON.parse(s);
      routes.include=routes.include.filter(path=>path!=='/directions');
      return JSON.stringify(routes);
    },/Melbourne tickets/],
    ['index.html',s=>s.replace('href="/tickets"','href="/other"'),/Missing verified ticket route/],
    ['_routes.json',s=>{
      const routes=JSON.parse(s);
      routes.include=routes.include.filter(path=>path!=='/tickets');
      return JSON.stringify(routes);
    },/Melbourne tickets/],
    ['site.js',s=>s+'// older script',/site.js differs/],
    ['index.html',s=>s.replace('data-start="'+melbourne.starts_at+'"','data-start="2027-01-23T07:00:00Z"'),/Built listing differs/],
    ['index.html',s=>s.replace('id="venue-address">'+melbourne.address,'id="venue-address">Fixture'),/Built venue differs/],
    ['_routes.json',s=>{
      const routes=JSON.parse(s);
      routes.include=routes.include.filter(path=>path!=='/event.json');
      return JSON.stringify(routes);
    },/Matching event snapshots/]
  ]){
    const path=join(cwd,'dist',file), original=await read(file);
    await writeFile(path,change(original));
    assert.throws(()=>check('--launch'),e=>reason.test(e.stderr.toString()));
    await writeFile(path,original);
  }
  assert.equal(initial.match(/data-ticket-url=/g)?.length,4);
  assert.equal(initial.match(/href="\/tickets"/g)?.length,4);
  assert.equal(initial.match(/data-venue-url=/g)?.length,5);
  assert.equal(initial.match(/id="(?:apple-maps|google-maps|venue-uber|venue-didi)" href=/g)?.length || 0,0);
  assert.ok(JSON.parse(await read('_routes.json')).include.includes('/tickets'));
  assert.doesNotMatch(await readFile(join(cwd,'Showdown-Preview.html'),'utf8'),/href="\/(tickets|directions)"/);
  assert.equal(initial.includes('href="'+melbourne.ticket_url+'"'),false);
  assert.ok(initial.includes(melbourne.ticket_url));
  // Only the function may serve artist records, even after a rebuild.
  await assert.rejects(read('lineup.json'),{code:'ENOENT'});
  assert.ok(JSON.parse(await read('_routes.json')).include.includes('/lineup.json'));
  assert.doesNotMatch(initial,/id="dj-[0-9a-f]{8}-|www\.instagram\.com\/|soundcloud\.com\//);
  assert.match(initial,/class="profile-key" hidden/);
  assert.ok((await read('showdown.ics')).includes('DTEND:20270123T150000Z'));
  assert.throws(()=>release([melbourne],200,403),/Production build stopped/);
  assert.equal(await read('index.html'),initial);
  assert.throws(()=>release([],503));
  assert.equal(await read('index.html'),initial);
  release([]);
  check('--expect-unavailable');
  assert.deepEqual(JSON.parse(await read('event.json')),{slug:melbourne.slug,published:false});
  await assert.rejects(read('lineup.json'),{code:'ENOENT'});
  const html=await read('index.html');
  assert.ok(html.includes('Listing unavailable') && html.includes('id="interest-form"'));
  assert.doesNotMatch(html,/ra[.]co|showdown[.]ics|MusicEvent|QQQ ST|instagram[.]com|soundcloud[.]com/);
  await assert.rejects(read('showdown.ics'),{code:'ENOENT'});
  assert.ok((await read('404.html')).includes('Listing unavailable'));
  assert.throws(()=>release([{...melbourne,ticket_url:'https://ra.co/events/123'}]));
  assert.equal(await read('index.html'),html);
  release([melbourne]);
  assert.equal(await read('index.html'),initial);
  await assert.rejects(read('lineup.json'),{code:'ENOENT'});
  assert.ok((await read('showdown.ics')).includes(melbourne.ticket_url));
});

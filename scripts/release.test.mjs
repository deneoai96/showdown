import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,cp,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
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
    SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture'};
  function release(rows,status=200){
    const program=`globalThis.fetch=async()=>Response.json(${JSON.stringify(rows)},{status:${status}});
      await import(${JSON.stringify(build)});
      await import(${JSON.stringify(preview)});`;
    execFileSync(process.execPath,['--input-type=module','-e',program],{cwd,env,stdio:'pipe'});
  }
  const read=path=>readFile(join(cwd,'dist',path),'utf8');
  release([melbourne]);
  const initial=await read('index.html');
  assert.ok(initial.includes(melbourne.ticket_url));
  const {artists}=JSON.parse(await read('lineup.json'));
  const igLinks=[...initial.matchAll(/class="dj-profile instagram" href="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(new Set(igLinks).size,25);
  assert.deepEqual(igLinks,artists.map(a=>a.instagram_url));
  assert.ok(initial.includes('Instagram <b>25</b>'));
  assert.ok(initial.includes('SoundCloud <b>'+artists.filter(a=>a.soundcloud_url).length+'</b>'));
  assert.ok((await read('showdown.ics')).includes('DTEND:20270123T150000Z'));
  assert.throws(()=>release([],503));
  assert.equal(await read('index.html'),initial);
  release([]);
  assert.deepEqual(JSON.parse(await read('event.json')),{slug:melbourne.slug,published:false});
  assert.deepEqual(JSON.parse(await read('lineup.json')),
    {slug:melbourne.slug,published:false,schema_version:1,artists:[]});
  const html=await read('index.html');
  assert.ok(html.includes('Listing unavailable') && html.includes('id="interest-form"'));
  assert.doesNotMatch(html,/ra[.]co|showdown[.]ics|MusicEvent|QQQ ST|instagram[.]com|soundcloud[.]com/);
  await assert.rejects(read('showdown.ics'),{code:'ENOENT'});
  assert.ok((await read('404.html')).includes('Listing unavailable'));
  assert.throws(()=>release([{...melbourne,ticket_url:'https://ra.co/events/123'}]));
  assert.equal(await read('index.html'),html);
  release([melbourne]);
  assert.equal(await read('index.html'),initial);
  assert.equal(JSON.parse(await read('lineup.json')).artists.length,25);
  assert.ok((await read('showdown.ics')).includes(melbourne.ticket_url));
});

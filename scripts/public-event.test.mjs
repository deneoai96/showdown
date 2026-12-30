import test from 'node:test';
import assert from 'node:assert/strict';
import {onRequest as snapshot} from '../functions/event.json.js';
import {onRequest as download} from '../functions/showdown.ics.js';
import {melbourne} from './event.mjs';
import {decodeEvent} from '../public/lineup/release.js';

const env={SUPABASE_URL:'https://tnagrhznsoieoqozeycw.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_testonly'};
const corrected={...melbourne,venue:'Fixture Hall',address:'Fixture A, B',
  starts_at:'2027-01-23T07:00:00Z',ends_at:'2027-01-23T16:30:00Z'};
const handlers=[snapshot,download];
const run=(handler,fetch,method='GET',bindings=env)=>handler({fetch,env:bindings,
  request:new Request('https://showdown.test/'+(handler===snapshot?'event.json':'showdown.ics')+'?slug=other',{
    method,headers:{Cookie:'fixture=ignored',Range:'bytes=0-6','If-None-Match':'"old"'}
  })});

test('calendar and guest feed use the latest public row, never caller inputs or private columns',async()=>{
  const reads=[];
  const source=async(url,options)=>{
    reads.push({url,options});
    return Response.json([{...corrected,private_note:'private fixture'}]);
  };
  const json=await run(snapshot,source);
  assert.equal(json.status,200);
  assert.match(json.headers.get('content-type'),/^application\/json/);
  const event=await json.json();
  assert.deepEqual(event,corrected);
  assert.deepEqual(decodeEvent(event),corrected);
  const ics=await (await run(download,source)).text();
  assert.match(ics,/LOCATION:Fixture Hall\\, Fixture A\\, B\r\n/);
  assert.match(ics,/DTSTART:20270123T070000Z\r\nDTEND:20270123T163000Z/);
  assert.doesNotMatch(ics,/private fixture/);
  assert.equal(reads.length,2);
  for(const {url,options} of reads) {
    assert.equal(url.origin,env.SUPABASE_URL);
    assert.equal(url.pathname,'/rest/v1/showdown_events');
    assert.deepEqual(Object.fromEntries(url.searchParams),{
      slug:'eq.melbourne-2027',published:'eq.true',select:Object.keys(melbourne).join(',')
    });
    assert.deepEqual(options.headers,{apikey:env.SUPABASE_PUBLISHABLE_KEY,'Cache-Control':'no-cache, no-store'});
    assert.equal(options.redirect,'manual');
    assert.ok(options.signal);
  }
});

test('confirmed withdrawal returns a minimal guest tombstone and no calendar, then recovers',async()=>{
  let visible=false;
  const source=async()=>Response.json(visible?[melbourne]:[]);
  for(const handler of handlers) {
    for(const method of ['GET','HEAD']) {
      const r=await run(handler,source,method);
      assert.equal(r.status,handler===snapshot?200:404);
      assert.equal(r.headers.get('cache-control'),'no-store');
      assert.equal(r.headers.has('content-disposition'),false);
      if(handler===snapshot && method==='GET') {
        const body=await r.json();
        assert.deepEqual(body,{slug:melbourne.slug,published:false});
        assert.equal(decodeEvent(body),null);
      } else assert.equal(await r.text(),'');
    }
  }
  visible=true;
  assert.deepEqual(await (await run(snapshot,source)).json(),melbourne);
  assert.equal((await run(download,source)).status,200);
});

test('missing runtime bindings never select the rehearsal fallback or contact a provider',async()=>{
  let called=false;
  for(const handler of handlers)for(const bindings of [{},{SUPABASE_URL:env.SUPABASE_URL},undefined]){
    const r=await handler({request:new Request('https://showdown.test/'),env:bindings,
      fetch:async()=>{called=true;return Response.json([melbourne])}});
    assert.equal(r.status,503);
    assert.equal(await r.text(),'');
  }
  assert.equal(called,false);
});

test('unverified results cannot retire the listing, disclose errors or produce an attachment',async()=>{
  for(const handler of handlers)for(const source of [
    async()=>Response.json([],{status:206}),
    async()=>new Response('[]',{headers:{'content-type':'text/html'}}),
    async()=>new Response('broken',{headers:{'content-type':'application/json'}}),
    async()=>Response.redirect('https://example.invalid/'),
    async()=>Response.json([melbourne,melbourne]),
    async()=>{throw Error('private fixture')},
    ...[{contestant_count:30},{round_count:1},{venue:'Bad\u2028Line'},{address:'\u202eBad'},
        {city:'Other'},{ticket_url:melbourne.ticket_url+'?extra'}].map(change=>async()=>Response.json([{...melbourne,...change}]))
  ]) {
    const r=await run(handler,source);
    assert.equal(r.status,503);
    assert.equal(r.headers.get('cache-control'),'no-store');
    assert.equal(r.headers.has('content-disposition'),false);
    assert.equal(await r.text(),'');
  }
});

test('guest metadata is bodyless on HEAD and unsupported methods never query the event',async()=>{
  let count=0;
  const source=async()=>{count++;return Response.json([corrected])};
  const r=await run(snapshot,source,'HEAD');
  assert.equal(r.status,200);
  assert.equal(r.headers.get('cache-control'),'no-store');
  assert.equal(r.headers.get('x-content-type-options'),'nosniff');
  assert.equal(await r.text(),'');
  for(const handler of handlers){
    const denied=await run(handler,source,'POST');
    assert.equal(denied.status,405);
    assert.equal(denied.headers.get('allow'),'GET, HEAD');
  }
  assert.equal(count,1);
});

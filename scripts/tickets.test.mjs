import test from 'node:test';
import assert from 'node:assert/strict';
import {onRequest} from '../functions/tickets.js';
import {melbourne} from './event.mjs';

const env={SUPABASE_URL:'https://tnagrhznsoieoqozeycw.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture'};
const run=(fetch,method='GET',bindings=env)=>onRequest({env:bindings,fetch,request:new Request(
  'https://showdown.test/tickets?destination=https://example.invalid/&ref=ignored',{
    method,headers:{Cookie:'private=fixture',Authorization:'ignored','If-None-Match':'"old"'}
  })});

test('an old ticket link checks each activation and can only open the fixed Melbourne checkout',async()=>{
  const reads=[];
  let rows=[{...melbourne,venue:'Fixture Hall'}];
  const source=async(url,options)=>{
    reads.push({url,options});
    return Response.json(rows);
  };
  for (const method of ['GET','HEAD']) {
    const response=await run(source,method);
    assert.equal(response.status,302);
    assert.equal(response.headers.get('location'),'https://ra.co/events/2581346');
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.equal(response.headers.get('referrer-policy'),'no-referrer');
    assert.equal(await response.text(),'');
  }
  rows=[];
  for(const method of ['GET','HEAD']){
    const r=await run(source,method);
    assert.equal(r.status,404);
    assert.equal(r.headers.get('cache-control'),'no-store');
    assert.ok(!r.headers.has('location'));
    const html=await r.text();
    if(method==='HEAD')assert.equal(html,'');
    else {
      assert.match(html,/Listing unavailable/);
      assert.match(html,/href="\/"/);
      assert.doesNotMatch(html,/ra\.co|href="\/tickets"|cancelled|sold out/i);
    }
  }
  rows=[melbourne];
  assert.equal((await run(source)).status,302);
  assert.equal(reads.length,5);
  for (const {url,options} of reads) {
    assert.equal(url.origin,env.SUPABASE_URL);
    assert.equal(url.pathname,'/rest/v1/showdown_events');
    assert.equal(url.searchParams.get('published'),'eq.true');
    assert.equal(url.searchParams.get('slug'),'eq.melbourne-2027');
    assert.equal(url.searchParams.size,3);
    assert.deepEqual(options.headers,{apikey:env.SUPABASE_PUBLISHABLE_KEY,'Cache-Control':'no-cache, no-store'});
    assert.equal(options.redirect,'manual');
  }
});

test('ambiguous ticket checks return an accessible retry without sales links or provider fields',async()=>{
  for(const fetch of [
    async()=>Response.json([melbourne],{status:206}),
    async()=>Response.json([melbourne,melbourne]),
    async()=>Response.json([{...melbourne,ticket_url:melbourne.ticket_url+'?ref=ignored'}]),
    async()=>Response.json([{...melbourne,slug:'other'}]),
    async()=>Response.json([{...melbourne,published:false}]),
    async()=>new Response('[]',{headers:{'Content-Type':'text/html'}}),
    async()=>Response.redirect('https://example.invalid/'),
    async()=>{throw Error('private fixture')}
  ])for(const method of ['GET','HEAD']){
    const r=await run(fetch,method);
    assert.equal(r.status,503);
    assert.ok(!r.headers.has('location'));
    assert.equal(r.headers.get('cache-control'),'no-store');
    assert.match(r.headers.get('content-security-policy'),/default-src 'none'/);
    const html=await r.text();
    if(method==='HEAD')assert.equal(html,'');
    else {
      assert.match(html,/href="\/tickets">Try again/);
      assert.doesNotMatch(html,/ra\.co|example\.invalid|private|fixture|<script|sold out|cancelled/i);
    }
  }
});

test('ticket route rejects writes and missing bindings without making a request',async()=>{
  let called=false;
  const read=async()=>{called=true;return Response.json([melbourne])};
  for(const method of ['POST','PUT','OPTIONS']){
    const r=await run(read,method);
    assert.equal(r.status,405);
    assert.equal(r.headers.get('allow'),'GET, HEAD');
    assert.ok(!r.headers.has('location'));
  }
  assert.equal((await run(read,'GET',{})).status,503);
  assert.equal(called,false);
});

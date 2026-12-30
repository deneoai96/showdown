import test from 'node:test';
import assert from 'node:assert/strict';
import {onRequest} from '../functions/directions.js';
import {melbourne} from './event.mjs';
import {venueLinks} from './venue.mjs';
import {escapeHTML} from './homepage.mjs';

const env={SUPABASE_URL:'https://tnagrhznsoieoqozeycw.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture'};
const run=(fetch,method='GET',bindings=env)=>onRequest({env:bindings,fetch,request:new Request(
  'https://showdown.test/directions?to=https://example.invalid/',{
    method,headers:{Cookie:'session=ignored',Authorization:'ignored','If-None-Match':'"old"'}
  })});

test('directions use a fresh, public event and discard caller input and old pins',async()=>{
  const corrected={...melbourne,venue:'<Fixture Hall> & Co',address:'Fixture "B" & <script>',private:'unexpected'};
  for (const row of [melbourne,corrected,melbourne]){
    const reads=[];
    const source=async(url,options)=>{
      reads.push({url,options});
      return Response.json([row]);
    };
    const reply=await run(source);
    assert.equal(reply.status,200);
    assert.equal(reply.headers.get('cache-control'),'no-store');
    assert.equal(reply.headers.get('referrer-policy'),'no-referrer');
    assert.equal(reply.headers.get('location'),null);
    assert.match(reply.headers.get('content-security-policy'),/default-src 'none'/);
    const html=await reply.text();
    assert.doesNotMatch(html,/unexpected|<script|example\.invalid|ignored|ra\.co|<form/i);
    assert.ok(html.includes(escapeHTML(row.address)) && html.includes(escapeHTML(row.venue)));
    const {apple,google,uber,didi}=venueLinks(row);
    assert.deepEqual([...html.matchAll(/href="(https:[^"]+)"/g)].map(m=>m[1]),
      [apple,google,uber,didi].map(escapeHTML));
    if(row===corrected)assert.doesNotMatch(html,/destination_place_id|drop%5B|Peel St|QQQ/);
    const head=await run(source,'HEAD');
    assert.equal(head.status,200);
    assert.equal(await head.text(),'');
    assert.equal(reads.length,2);
    assert.doesNotMatch(JSON.stringify(reads),/ignored|example\.invalid|If-None-Match|unexpected/i);
  }
});

test('directions distinguish withdrawal from invalid or unavailable event data',async()=>{
  for(const [fetch,status] of [
    [async()=>Response.json([]),404],
    [async()=>Response.json([melbourne,melbourne]),503],
    [async()=>Response.json([{...melbourne,ticket_url:'https://example.invalid/'}]),503],
    [async()=>{throw Error('private')},503]
  ]){
    for(const method of ['GET','HEAD']){
      const r=await run(fetch,method);
      assert.equal(r.status,status);
      assert.equal(r.headers.get('cache-control'),'no-store');
      const body=await r.text();
      assert.doesNotMatch(body,/href="https:|Peel St|QQQ|private|cancelled/i);
      if(method==='HEAD')assert.equal(body,'');
      else assert.equal(body.includes('href="/directions"'),status===503);
    }
  }
});

test('directions never use a bundled venue or read on unsupported methods',async()=>{
  let reads=0;
  const source=async()=>{reads++; return Response.json([melbourne])};
  assert.equal((await run(source,'GET',{})).status,503);
  const response=await run(source,'POST');
  assert.equal(response.status,405);
  assert.equal(response.headers.get('allow'),'GET, HEAD');
  assert.equal(reads,0);
});

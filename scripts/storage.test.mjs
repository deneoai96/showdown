import assert from 'node:assert/strict';
import test from 'node:test';
import {pages} from '../backstage/server.js';
import {storageFor,statement} from '../backstage/storage.js';
const site='https://showdownaus.com';
const env={SUPABASE_URL:'https://tnagrhznsoieoqozeycw.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_mock',SHOWDOWN_BACKSTAGE_KEY:'b'.repeat(64)};
test('missing, wrong-project and conflicting Backstage storage fail closed',async t=>{
 let calls=0;
 t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('unexpected request')});
 for (const patch of [{SHOWDOWN_BACKSTAGE_KEY:''},{SHOWDOWN_BACKSTAGE_KEY:undefined},{SHOWDOWN_BACKSTAGE_KEY:'X'.repeat(64)},
   {SUPABASE_URL:'https://example.invalid'},{SUPABASE_PUBLISHABLE_KEY:'bad'},{BACKSTAGE:{}}]){
  const out=await pages({request:new Request(site+'/api/lineup'),env:{...env,...patch}});
  assert.equal(out.status,503);assert.doesNotMatch(await out.text(),/mock|Dene|Joel/);
 }
 assert.equal(calls,0);
});
test('receipt storage only accepts a real boolean and never falls back',async t=>{
 let reply;
 const hash='a'.repeat(64),db=storageFor(env);
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  assert.equal(url,env.SUPABASE_URL+'/rest/v1/rpc/showdown_backstage_receipt_v1');
  assert.deepEqual(JSON.parse(options.body),{p_hash:hash});
  assert.equal(options.headers['x-showdown-backstage'],env.SHOWDOWN_BACKSTAGE_KEY);
  return reply();
 });
 reply=()=>Response.json(true);
 assert.deepEqual(await statement(db,'receipt',hash,Date.now()).first(),{received:true});
 reply=()=>Response.json(false);
 assert.equal(await statement(db,'receipt',hash,Date.now()).first(),null);
 for(const value of [null,{},[],1,'true',{received:true}]){
  reply=()=>Response.json(value);
  await assert.rejects(statement(db,'receipt',hash,Date.now()).first(),/Invalid receipt/);
 }
 reply=()=>new Response('unavailable',{status:503});
 await assert.rejects(statement(db,'receipt',hash,Date.now()).first(),/storage unavailable/);
});
test('a rejected storage request never exposes credentials, private data or an older roster',async t=>{
 const calls=[];
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  calls.push(url);assert.equal(url,env.SUPABASE_URL+'/rest/v1/rpc/showdown_backstage_v1');
  assert.equal(options.redirect,'manual');
  assert.equal(options.headers['x-showdown-backstage'],env.SHOWDOWN_BACKSTAGE_KEY);
  assert.deepEqual(JSON.parse(options.body),{p_ops:[{op:'publication',args:[]}]});
  return new Response('Private upstream error',{status:403});
 });
 assert.throws(()=>statement(storageFor(env),'unknown'));
 for(const path of ['/lineup.json','/api/lineup','/api/portrait']){
  const res=await pages({request:new Request(site+path),env});
  assert.equal(res.status,503);assert.match(res.headers.get('cache-control'),/no-store/);
  assert.doesNotMatch(await res.text(),/Private|BASSBREWER|mock|bbb/);
 }
 assert.equal(calls.length,3);
});

test('only a successful, unambiguous event query can confirm or withdraw the listing',async t=>{
 let event;
 t.mock.method(globalThis,'fetch',async url=>url.includes('/rpc/')
  ? Response.json([{results:[]}]) : event());
 const row={slug:'melbourne-2027'};
 for(const path of ['/api/lineup','/lineup.json','/api/portrait']){
  const request=new Request(site+path);
  for(const invalid of [[row,row],[{}],[null],[{slug:'wrong'}],{},null]){
   event=()=>Response.json(invalid);
   const result=await pages({request,env});
   assert.equal(result.status,503);
   assert.match(result.headers.get('cache-control'),/no-store/);
   assert.doesNotMatch(await result.text(),/eventWithdrawn|artists|published/);
  }
  for(const options of [{status:206},{headers:{'Content-Type':'text/html'}}]){
   event=()=>Response.json([],options);
   assert.equal((await pages({request,env})).status,503);
  }
  event=()=>Response.json([]);
  const withdrawn=await pages({request,env});
  if(path==='/api/portrait')assert.equal(withdrawn.status,404);
  else {
   const body=await withdrawn.json();
   assert.deepEqual(body.artists,[]);
   if(path==='/api/lineup')assert.equal(body.eventWithdrawn,true);
   else assert.equal(body.published,false);
  }
 }
});

test('malformed storage results must never look like an empty first release',async t=>{
 let rows;
 t.mock.method(globalThis,'fetch',async url=>url.includes('/rpc/')
  ? Response.json([{results:rows}]) : Response.json([{slug:'melbourne-2027'}]));
 for(rows of [[null],[false],[{published:'{}'},{published:'{}'}]]){
  for(const path of ['/api/lineup','/lineup.json']){
   const result=await pages({request:new Request(site+path),env});
   assert.equal(result.status,503);
   assert.doesNotMatch(await result.text(),/artists|published|BASSBREWER/);
  }
 }
});

test('invalid stored snapshots cannot leak private fields or replace roster IDs through either feed',async t=>{
 const {seed,initialRevision}=await import('../backstage/seed.js');
 const {release,sanitise}=await import('../public/admin/model.js');
 const valid=release(sanitise(seed()),'lineup',initialRevision);
 let published;
 t.mock.method(globalThis,'fetch',async url=>url.includes('/rpc/')
  ? Response.json([{results:[{published}]}]) : Response.json([{slug:'melbourne-2027'}]));
 for(const mutate of [
   r=>r.artists[0].notes='private fixture', r=>r.draft='private fixture',
   r=>r.artists[0].id='unexpected', r=>r.artists[0].instagram={private:true},
   r=>r.revision--, r=>r.artists.pop(), r=>r.stage='hidden'
 ]){
  const data=structuredClone(valid);
  mutate(data);
  published=JSON.stringify(data);
  for(const path of ['/api/lineup','/lineup.json','/api/portrait']){
   const response=await pages({request:new Request(site+path),env});
   assert.equal(response.status,503);
   assert.doesNotMatch(await response.text(),/private fixture|unexpected|artists|published/);
  }
 }
 published=JSON.stringify(valid);
 assert.deepEqual(await (await pages({request:new Request(site+'/api/lineup'),env})).json(),valid);
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {handle} from '../backstage/server.js';
import {checkLaunchFeeds,delegation,verifyAsset,verifyLaunchFiles,checkFeedAgreement,checkRosterProjection} from './deployment.mjs';

test('the Pages roster loads without JSON import attributes and matches the approved source',async()=>{
  const seedSource=await readFile(new URL('../backstage/seed.js',import.meta.url),'utf8');
  assert.doesNotMatch(seedSource,/\.json['"]\s+(?:with|assert)\s*\{/);
  const {default:roster}=await import('../backstage/roster.cjs');
  const approved=JSON.parse(await readFile(new URL('../data/melbourne-2027.json',import.meta.url)));
  assert.deepEqual(roster,approved);
});

test('launch accepts the empty-desk projection only, never publishes or logs unexpected fields',async()=>{
  const db={statement(op){
    assert.equal(op,'publication');
    return {first:async()=>null};
  }};
  const get=async path=>(await handle(new Request('https://showdownaus.com'+path),db,{listed:async()=>true})).json();
  const poster=await get('/lineup.json'),api=await get('/api/lineup');
  const approved=JSON.parse(await readFile(new URL('../data/melbourne-2027.json',import.meta.url)));
  assert.equal(poster.artists.length,25);
  assert.equal(poster.artists.filter(a=>a.instagram_url).length,25);
  assert.equal(poster.artists.filter(a=>a.soundcloud_url).length,16);
  for(const name of ['MOSHLA BOYS','NUKED'])assert.ok(poster.artists.some(a=>a.display_name===name));
  checkLaunchFeeds(poster,api,approved);
  for(const edit of [
    p=>p.revision++,p=>p.stage='hidden',p=>p.artists[1].round=1,
    p=>p.artists.at(-1).notes='private fixture',p=>delete p.artists[0].instagram
  ]){
    const copy=structuredClone(api);
    edit(copy);
    assert.throws(()=>checkLaunchFeeds(poster,copy,approved),e=>/Initial release/.test(e.message)&&!e.message.includes('fixture'));
  }
  assert.throws(()=>checkLaunchFeeds({...poster,artists:[]},api,approved),/Initial release/);
});

test('launch rejects a homepage fallback, missing file, stale import or unexpected Backstage response',async()=>{
  const response=(type,text,status=200)=>new Response(text,{status,headers:{'content-type':type}});
  const file='/admin/restore.js';
  await verifyAsset(file,response('application/javascript; charset=UTF-8','ok\n'),'ok\r\n');
  await assert.rejects(verifyAsset(file,response('text/html','ok'),'ok'),/type/);
  await assert.rejects(verifyAsset(file,response('text/javascript','ok',404),'ok'),/type/);
  await assert.rejects(verifyAsset(file,response('text/javascript','old'),'new'),/differs/);
  await assert.rejects(verifyLaunchFiles(async path=>{
    assert.equal(path,'/api/backstage');
    return response('text/html','homepage');
  },'test'),/unauthenticated/);
});

test('both hosts must agree on the complete public projection, even for later profile releases',()=>{
  const snapshot={poster:{revision:8,artists:[{id:'fixture-1',display_name:'Fixture A'}]},
    api:{revision:8,stage:'lineup',artists:[{id:'fixture-1',name:'Fixture A',bio:'Fixture bio'}]},
    withdrawn:null};
  checkFeedAgreement(snapshot, structuredClone(snapshot));
  // Each origin can be internally consistent yet point at different revisions.
  const stale=structuredClone(snapshot);
  stale.poster.revision=stale.api.revision=7;
  assert.throws(()=>checkFeedAgreement(snapshot,stale),/poster differs between origins/);
  // Identical revision and compatibility cards do not prove the profiles match.
  const conflict=structuredClone(snapshot);
  conflict.api.artists[0].bio='UNEXPECTED_FIXTURE_FIELD';
  assert.throws(()=>checkFeedAgreement(snapshot,conflict),e=>
    /api differs between origins/.test(e.message)&&!e.message.includes('UNEXPECTED_FIXTURE_FIELD'));
  assert.throws(()=>checkFeedAgreement(snapshot,{...snapshot,withdrawn:'true'}),/withdrawn differs/);
  const hidden={poster:{revision:9,artists:[]},api:{revision:9,stage:'hidden',artists:[],eventWithdrawn:true},withdrawn:'true'};
  checkFeedAgreement(hidden, structuredClone(hidden));
  assert.throws(()=>checkFeedAgreement(hidden,snapshot),/poster differs/);
});

test('approved profile-only edits preserve stable IDs and poster order on later releases',()=>{
  const approved={artists:[{id:'fixture-a'},{id:'fixture-b'}]};
  const poster={artists:[{id:'fixture-a',display_name:'Corrected Fixture A',instagram_url:'fixture-ig'},
    {id:'fixture-b',display_name:'Fixture B'}]};
  const release={artists:[{id:'fixture-b',name:'Fixture B',instagram:'',soundcloud:''},
    {id:'fixture-a',name:'Corrected Fixture A',instagram:'fixture-ig',soundcloud:''}]};
  checkRosterProjection(poster,release,approved);
  assert.throws(()=>checkRosterProjection({artists:poster.artists.toReversed()},release,approved),/poster order/);
  const otherPoster=structuredClone(poster), otherRelease=structuredClone(release);
  otherPoster.artists[0].id=otherRelease.artists[1].id='fixture-replacement';
  assert.throws(()=>checkRosterProjection(otherPoster,otherRelease,approved),/selected roster/);
  assert.throws(()=>checkRosterProjection(poster,otherRelease,approved),/release IDs/);
  assert.throws(()=>checkRosterProjection(poster,{artists:[release.artists[0],{...release.artists[1],instagram:''}]},approved),/projections differ/);
});

test('delegation retries a refused resolver but rejects invalid, duplicate or conflicting DNS evidence',async()=>{
  const a='first.ns.cloudflare.com',b='second.ns.cloudflare.com';
  const lookup=async()=>{throw Object.assign(Error(),{code:'ECONNREFUSED'})};
  const reply=(names,options={})=>async url=>{
    assert.equal(url,'https://dns.google/resolve?name=showdownaus.com&type=NS');
    return Response.json({Status:0,TC:false,Answer:names.map(data=>({name:'showdownaus.com.',type:2,data})),...options});
  };
  assert.equal(await delegation(async()=>[a,b],assert.fail),'system DNS');
  assert.match(await delegation(lookup,reply([a+'.',b+'.'])),/HTTPS/);
  await assert.rejects(delegation(async()=>[a,'unexpected.example'],reply([a,b])),/pending/);
  await assert.rejects(delegation(lookup,reply([a,a+'.'])),/pending/);
  await assert.rejects(delegation(lookup,reply([a,b],{TC:true})),/Incomplete/);
  await assert.rejects(delegation(lookup,reply([a,b],{Status:3})),/Incomplete/);
  await assert.rejects(delegation(async()=>{throw Error('NXDOMAIN')},reply([a,b])),/NXDOMAIN/);
});

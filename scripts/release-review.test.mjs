import test from 'node:test';
import assert from 'node:assert/strict';
import {release,sanitise} from '../public/admin/model.js';
import {linkReview,verifyPublicFeeds,expectedPoster} from '../public/admin/release-review.js';

function fixture(){
 return sanitise({notice:'',change:3,reset:10,welcome:10,awards:20,length:15,
  artists:Array.from({length:25},(_,i)=>({
   name:'Fixture '+i,id:'test-'+i,nameOK:true,profileOK:true,
   instagram:'https://www.instagram.com/test_'+i+'/',
   soundcloud:i<16?'https://soundcloud.com/test_'+i:'',
   notes:'confidential'
  }))});
}
const project=(draft,stage='lineup')=>release(draft,stage,7,0);
const record=project(fixture());
const poster=expectedPoster(record);
const check=(guide,short)=>verifyPublicFeeds(record,async path=>Response.json(path==='/lineup.json'?short:guide));

test('public changes use IDs and include removed URLs even if a profile is withheld',()=>{
 const d=fixture();
 Object.assign(d.artists[0],{profileOK:false,website:'https://private.invalid/'});
 Object.assign(d.artists[1],{name:'Renamed',instagram:'https://www.instagram.com/new_one/',
  spotify:'https://open.spotify.com/artist/test',website:'https://example.invalid/'});
 const plan=linkReview(record,project(sanitise(d)));
 assert.deepEqual([plan.removed,plan.replaced,plan.added,plan.confirm],[2,1,2,true]);
 assert.equal(plan.rows.length,5);
 const changed=plan.rows.find(row=>row.id==='test-1'&&row.field==='instagram');
 assert.deepEqual(changed,{id:'test-1',previous:'Fixture 1',name:'Renamed',field:'instagram',
  from:'https://www.instagram.com/test_1/',to:'https://www.instagram.com/new_one/'});
 assert.doesNotMatch(JSON.stringify(plan),/confidential|private\.invalid/);
});

test('moving one destination between artists is still a replacement on both cards',()=>{
 const d=fixture();
 const [a,b]=d.artists;
 [a.soundcloud,b.soundcloud]=[b.soundcloud,a.soundcloud];
 const plan=linkReview(record,project(d));
 assert.equal(plan.replaced,2);
 assert.ok(plan.confirm);
});

test('a reorder needs no link review and withdrawal keeps its separate confirmation',()=>{
 assert.equal(linkReview(record,{...record,artists:record.artists.toReversed()}).rows.length,0);
 const hidden=project(fixture(),'hidden');
 const removing=linkReview(record,hidden);
 assert.equal(removing.removed,41);
 assert.ok(removing.withdrawal&&!removing.confirm);
 const restoring=linkReview(hidden,record);
 assert.equal(restoring.added,41);
 assert.equal(restoring.confirm,false);
});

test('poster can follow a different order, while duplicate IDs and same-revision drift fail',async()=>{
 const reordered={...poster,artists:poster.artists.toReversed()};
 assert.ok((await check(record,reordered)).ok);
 for(const patch of [{id:poster.artists[1].id},{instagram_url:'https://www.instagram.com/other/'},
  {display_name:'Different'},{notes:'private'},{soundcloud_url:null}]){
  const copy=structuredClone(poster);
  Object.assign(copy.artists[0],patch);
  const result=await check(record,copy);
  assert.deepEqual(result,{guide:'matched',poster:'content differs',ok:false});
 }
 assert.equal((await check(record,{...poster,artists:poster.artists.slice(1)})).ok,false);
 assert.equal((await check({...record,notice:'changed'},poster)).guide,'content differs');
 assert.equal((await check({...record,artists:record.artists.toReversed()},poster)).ok,false);
});

test('independent read failures, redirects and malformed HTML never count as verification',async()=>{
 for(const fail of [()=>{throw Error('offline')},()=>new Response('Homepage'),
  ()=>new Response('{',{headers:{'content-type':'application/json'}}),
  ()=>Response.json(poster,{status:503})]){
  const paths=[];
  const result=await verifyPublicFeeds(record,async (url,options)=>{
   paths.push(url);
   assert.equal(options.cache,'no-store');
   assert.equal(options.redirect,'error');
   assert.equal(options.method??'GET','GET');
   return url==='/api/lineup'?Response.json(record):fail();
  });
  assert.deepEqual(paths,['/api/lineup','/lineup.json']);
  assert.deepEqual(result,{ok:false,guide:'matched',poster:'unavailable'});
 }
 assert.equal((await check(record,{...poster,revision:6})).poster,'different revision (6)');
});

test('a hidden lineup is distinct from an event withdrawal',async()=>{
 const hidden=project(fixture(),'hidden');
 const short=expectedPoster(hidden);
 assert.deepEqual(short.artists,[]);
 assert.equal(short.published,false);
 assert.ok((await verifyPublicFeeds(hidden,async path=>Response.json(path==='/lineup.json'?short:hidden))).ok);
 const withdrawn=await verifyPublicFeeds(hidden,async path=>path==='/lineup.json'?
  Response.json(short,{headers:{'X-Showdown-Event-Withdrawn':'true'}}):
  Response.json({...hidden,eventWithdrawn:true}));
 assert.deepEqual(withdrawn,{ok:false,guide:'event withdrawn',poster:'event withdrawn'});
});

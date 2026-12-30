import test from 'node:test';
import assert from 'node:assert/strict';
import {release,sanitise} from '../public/admin/model.js';
import {linkReview,profileReview,withheldProfiles,verifyPublicFeeds,expectedPoster} from '../public/admin/release-review.js';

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

test('review compares exact public profiles, including portrait/credit removals and renamed stable IDs',()=>{
 const d=fixture();
 Object.assign(d.artists[0],{bio:'Public bio',city:'Public city',photo:'a'.repeat(64),credit:'Public credit',photoOK:true});
 Object.assign(d.artists[1],{bio:'Old bio',genres:'Old genre',photo:'b'.repeat(64),credit:'Old credit',photoOK:true});
 const before=project(sanitise(d));
 Object.assign(d.artists[0],{profileOK:false,bio:'Private draft bio',photo:'c'.repeat(64),credit:'Private credit',notes:'Private notes'});
 Object.assign(d.artists[1],{name:'New name',bio:'New bio',genres:'',listen:'New listening guide',photo:'d'.repeat(64),credit:'New credit'});
 Object.assign(d.artists[2],{bio:'Added bio',photo:'e'.repeat(64),credit:'Added credit',photoOK:false});
 const next=project(sanitise(d));
 const plan=profileReview(before,next);
 assert.deepEqual([plan.added,plan.replaced,plan.removed,plan.confirm],[2,4,5,true]);
 assert.equal(plan.artists.length,3);
 const dropped=plan.artists.find(a=>a.id==='test-0');
 assert.deepEqual(dropped.changes,[
  {field:'city',from:'Public city',to:''},{field:'bio',from:'Public bio',to:''},
  {field:'photo',from:'https://showdownaus.com/api/portrait?id='+'a'.repeat(64),to:''},
  {field:'credit',from:'Public credit',to:''}
 ]);
 const renamed=plan.artists.find(a=>a.id==='test-1');
 assert.equal(renamed.name,'New name');
 assert.deepEqual(renamed.changes.find(x=>x.field==='name'),{field:'name',from:'Fixture 1',to:'New name'});
 assert.doesNotMatch(JSON.stringify(plan),/Private|confidential|c{64}|e{64}|Added credit|instagram|soundcloud|notes/);
 assert.deepEqual(profileReview(before,{...before,artists:before.artists.toReversed()}).artists,[]);
});

test('no extra destructive confirmation for additions, withdrawal or schedule-only releases',()=>{
 const d=fixture();
 Object.assign(d.artists[0],{bio:'New bio',photo:'a'.repeat(64),photoOK:true});
 const next=project(d);
 const added=profileReview(record,next);
 assert.deepEqual([added.added,added.replaced,added.removed,added.confirm],[2,0,0,false]);
 const hidden=project(d,'hidden');
 const dropped=profileReview(next,hidden);
 assert.equal(dropped.removed,2);
 assert.ok(dropped.withdrawal&&!dropped.confirm);
 assert.ok(!profileReview(hidden,next).confirm);
 const times={...next,stage:'times',artists:next.artists.map((a,i)=>({...a,round:1,start:'2027-01-23T06:00:00.000Z',end:'2027-01-23T06:15:00.000Z'}))};
 assert.equal(profileReview(next,times).artists.length,0);
});

test('withheld review exposes counts and identities but never unapproved text, media or links',()=>{
 const d=fixture();
 Object.assign(d.artists[0],{profileOK:false,bio:'Hidden biography',photo:'a'.repeat(64),credit:'Private credit',photoOK:true});
 Object.assign(d.artists[1],{photo:'b'.repeat(64),photoOK:false});
 Object.assign(d.artists[2],{profileOK:false,instagram:'',soundcloud:'',notes:'Hidden notes only'});
 Object.assign(d.artists[3],{photo:'c'.repeat(64),photoOK:true});
 const plan=withheldProfiles(d,'lineup');
 assert.deepEqual(plan,{artists:[
  {id:'test-0',name:'Fixture 0',profile:true,portrait:true},
  {id:'test-1',name:'Fixture 1',profile:false,portrait:true}],profiles:1,portraits:2});
 assert.doesNotMatch(JSON.stringify(plan),/Hidden|Private|https:|a{64}|b{64}/);
 assert.deepEqual(withheldProfiles(d,'hidden'),{artists:[],profiles:0,portraits:0});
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

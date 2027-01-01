import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {release,sanitise} from '../public/admin/model.js';
import {linkReview,profileReview,withheldProfiles,verifyPublicFeeds,verifyPublicGuide,verifyPublicPortraits,expectedPoster,readPublicationReceipt,beginPublicationReceipt,clearPublicationReceipt,probePublicationStorage} from '../public/admin/release-review.js';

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
   assert.equal(options.credentials,'omit');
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

const fakeJpeg=n=>Uint8Array.of(255,216,255,n,30,255,217);
const photoId=bytes=>createHash('sha256').update(Buffer.from(bytes).toString('base64')).digest('hex');
const publicPhoto=id=>'https://showdownaus.com/api/portrait?id='+id;
const imageResponse=bytes=>new Response(bytes,{headers:{'Content-Type':'image/jpeg'}});
const testDecode=async()=>{};

test('verify only released canonical portraits, deduplicate, omit credentials and bound concurrent reads',async()=>{
 const payloads=Array.from({length:24},(_,i)=>fakeJpeg(i)),ids=payloads.map(photoId);
 const publication={...record,artists:record.artists.map((a,i)=>({...a,photo:publicPhoto(ids[i%24]),notes:'PRIVATE'}))};
 const seen=[],progress=[];
 let inFlight=0,high=0,decoded=0;
 const result=await verifyPublicPortraits(publication,async (path,options)=>{
  assert.equal(options.cache,'no-store');
  assert.equal(options.credentials,'omit');
  assert.equal(options.redirect,'error');
  assert.equal(options.method??'GET','GET');
  assert.ok(options.signal instanceof AbortSignal);
  const id=path.match(/^\/api\/portrait\?id=([a-f0-9]{64})$/)?.[1];
  assert.ok(ids.includes(id));seen.push(id);
  inFlight++;high=Math.max(high,inFlight);
  await new Promise(resolve=>setTimeout(resolve,3));
  inFlight--;
  return imageResponse(payloads[ids.indexOf(id)]);
 },{decode:async bytes=>{decoded++;assert.ok(photoId(bytes))},progress:(done,total)=>progress.push([done,total])});
 assert.deepEqual(result,{total:25,verified:25,issues:[],ok:true});
 assert.equal(seen.length,24);assert.equal(new Set(seen).size,24);assert.equal(decoded,24);
 assert.equal(high,4);assert.deepEqual(progress.at(-1),[25,25]);
});

test('invalid URLs, HTTP failures, incorrect MIME, size, bytes, digest and decode failures are distinguished',async()=>{
 const cases=[
  {url:'https://example.invalid/api/portrait?id='+photoId(fakeJpeg(1)),status:'invalid public portrait URL'},
  {url:publicPhoto(photoId(fakeJpeg(1)))+'\n',status:'invalid public portrait URL'},
  {bytes:fakeJpeg(2),response:()=>new Response(null,{status:404}),status:'unavailable (HTTP 404)'},
  {bytes:fakeJpeg(3),response:()=>new Response('HTML'),status:'not a JPEG response'},
  {bytes:fakeJpeg(4),response:()=>new Response(fakeJpeg(4),{headers:{'Content-Type':'image/jpeg','Content-Length':'220001'}}),status:'image exceeds size limit'},
  {bytes:fakeJpeg(5),response:()=>imageResponse(new Uint8Array(220001)),status:'image exceeds size limit'},
  {bytes:fakeJpeg(6),response:()=>imageResponse(Uint8Array.of(1,2,3)),status:'invalid JPEG bytes'},
  {bytes:fakeJpeg(7),response:()=>imageResponse(fakeJpeg(8)),status:'image content differs'},
  {bytes:fakeJpeg(9),response:()=>imageResponse(fakeJpeg(9)),status:'image could not be decoded'},
  {bytes:fakeJpeg(10),response:()=>{throw Error('offline')},status:'unavailable'},
  {bytes:fakeJpeg(11),response:()=>Response.redirect('https://example.invalid'),status:'unavailable (HTTP 302)'},
  {bytes:fakeJpeg(12),response:()=>imageResponse(fakeJpeg(12)),status:'verified'}
 ];
 const artists=cases.map((c,i)=>({id:'test-'+i,name:'Fixture '+i,photo:c.url||publicPhoto(photoId(c.bytes)),notes:'private'}));
 const seen=[];
 const result=await verifyPublicPortraits({...record,artists},async path=>{
  seen.push(path);
  const c=cases.find(c=>c.bytes&&path==='/api/portrait?id='+photoId(c.bytes));
  assert.ok(c,'only valid canonical paths are requested');
  return c.response();
 },{decode:async bytes=>{if(bytes[3]===9)throw Error('bad image')}});
 assert.equal(seen.length,cases.length-2);
 assert.equal(result.total,cases.length);assert.equal(result.verified,1);assert.equal(result.ok,false);
 assert.deepEqual(result.issues,cases.slice(0,-1).map((c,i)=>({id:'test-'+i,name:'Fixture '+i,status:c.status})));
 assert.doesNotMatch(JSON.stringify(result),/private|example\.invalid|https:/i);
});

test('hidden, missing and disconnected checks never fetch unpublished or remaining media',async()=>{
 let reads=0,active=true;
 const read=async()=>{reads++;active=false;return imageResponse(fakeJpeg(1))};
 assert.deepEqual(await verifyPublicPortraits(record,read,{decode:testDecode}),{total:0,verified:0,issues:[],ok:true});
 const artists=record.artists.map((a,i)=>({...a,photo:publicPhoto(photoId(fakeJpeg(i)))}));
 assert.deepEqual(await verifyPublicPortraits({...record,stage:'hidden',artists},read,{decode:testDecode}),{total:0,verified:0,issues:[],ok:true});
 assert.equal(reads,0);
 const result=await verifyPublicPortraits({...record,artists},read,{active:()=>active,decode:testDecode});
 assert.equal(reads,1);assert.equal(result.ok,false);assert.equal(result.issues.filter(x=>x.status==='not checked').length,24);
});

test('guide recheck independently detects a newer public revision or a same-revision content change',async()=>{
 assert.equal(await verifyPublicGuide(record,async(path,options)=>{
  assert.equal(path,'/api/lineup');assert.equal(options.credentials,'omit');
  return Response.json({...record,revision:record.revision+1});
 }),'different revision (8)');
 assert.equal(await verifyPublicGuide(record,async()=>Response.json({...record,notice:'different'})),'content differs');
});

function receiptStorage(){
 const data=new Map();
 return {data,getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key)};
}
test('publication receipt stores only counters before sending, scopes owners, and is not overwritten',()=>{
 const storage=receiptStorage();
 assert.equal(readPublicationReceipt(storage,'Dene'),null);
 assert.equal(beginPublicationReceipt(storage,'Dene',11,7),null);
 assert.deepEqual([...storage.data.values()],['{"version":11,"before":7}']);
 const pending={actor:'Dene',version:11,before:7,expected:null};
 assert.deepEqual(readPublicationReceipt(storage,'Dene'),pending);
 assert.deepEqual(beginPublicationReceipt(storage,'Dene',12,8),pending);
 assert.equal(readPublicationReceipt(storage,'Joel'),null);
 assert.equal(beginPublicationReceipt(storage,'Joel',12,8),null);
 clearPublicationReceipt(storage,'Dene');
 assert.equal(readPublicationReceipt(storage,'Dene'),null);
 assert.deepEqual(readPublicationReceipt(storage,'Joel'),{actor:'Joel',version:12,before:8,expected:null});
 assert.throws(()=>beginPublicationReceipt(storage,'Unverified',12,8),/Unknown/);
 assert.throws(()=>beginPublicationReceipt(storage,'Dene',-1,7),/Invalid/);
});
test('corrupt receipt needs a read-only check and unavailable storage refuses a new send',()=>{
 const storage=receiptStorage(),key='showdown.backstage.publication.v1.Dene';
 for(const value of ['','null','{}','{"version":1,"before":2,"expected":"private"}','{"version":-1,"before":2}','x'.repeat(121)]){
  storage.setItem(key,value);
  assert.deepEqual(beginPublicationReceipt(storage,'Dene',2,1),{actor:'Dene',version:null,before:null,expected:null});
  assert.equal(storage.getItem(key),value);
 }
 clearPublicationReceipt(storage,'Dene');
 assert.throws(()=>beginPublicationReceipt({...storage,setItem(){}},'Dene',11,7),/not retained/);
 assert.throws(()=>beginPublicationReceipt({...storage,getItem(){throw Error('denied')}},'Dene',11,7),/denied/);
 beginPublicationReceipt(storage,'Dene',11,7);
 assert.throws(()=>clearPublicationReceipt({...storage,removeItem(){}},'Dene'),/not be cleared/);
 assert.equal(readPublicationReceipt(storage,'Dene').before,7);
});

test('publication storage probe verifies read, write and removal without touching receipts',()=>{
 const key='showdown.backstage.publication.probe.v1',storage=receiptStorage();
 beginPublicationReceipt(storage,'Dene',11,7);
 beginPublicationReceipt(storage,'Joel',12,8);
 const original=[...storage.data];
 probePublicationStorage(storage);
 assert.deepEqual([...storage.data],original);
 assert.throws(()=>probePublicationStorage({...storage,getItem(){throw Error('denied')}}),/denied/);
 assert.throws(()=>probePublicationStorage({...storage,setItem(){throw Error('denied')}}),/denied/);
 assert.throws(()=>probePublicationStorage({...storage,removeItem(){throw Error('denied')}}),/denied/);
 assert.throws(()=>probePublicationStorage({...storage,setItem(){}}),/not retained/);
 assert.throws(()=>probePublicationStorage({...storage,removeItem(){}}),/not be cleared/);
 assert.equal(storage.getItem(key),'1');
 assert.throws(()=>probePublicationStorage({...storage,setItem(){}}),/not retained/);
 probePublicationStorage(storage);
 assert.deepEqual([...storage.data],original);
});

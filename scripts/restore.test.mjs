import test from 'node:test';
import assert from 'node:assert/strict';
import {arrange,release,sanitise} from '../public/admin/model.js';
import {planRestore,planProfileRestore,restoreReviewBlocks} from '../public/admin/restore.js';

function fixture(){
 const draft=sanitise({welcome:10,length:15,change:3,reset:10,awards:20,notice:'Published',
  artists:Array.from({length:25},(_,i)=>({
   id:'artist-'+i,name:'Fixture '+i,round:1+Math.floor(i/5),
   owner:i%2?'Joel':'Dene',notes:'Private '+i,nameOK:true,profileOK:true,
   instagram:'https://www.instagram.com/test_'+i+'/'
  }))});
 draft.artists=arrange(draft).artists;
 draft.artists[0].photo='a'.repeat(64);
 draft.artists[0].photoOK=true;
 return draft;
}

test('timed restore recovers running order by identity, then refitting keeps the same order',()=>{
 const d=fixture();
 const past=release(d,'times',5);
 const expected=structuredClone(d.artists);
 d.artists.reverse();
 d.notice='Draft';
 Object.assign(d.artists[0],{locked:true,start:3,end:42,bio:'Unpublished'});
 const original=structuredClone(d);
 const plan=planRestore(d,past,5);
 assert.deepEqual(d,original);
 assert.equal(plan.permissions,51);
 assert.equal(plan.locks,1);
 assert.equal(plan.cleared,1);
 assert.equal(plan.next.notice,'Published');
 assert.deepEqual(plan.next.artists,expected.map(a=>({...a,nameOK:false,profileOK:false,photoOK:false})));
 assert.deepEqual(arrange(plan.next).artists,plan.next.artists);
 assert.throws(()=>release(plan.next,'lineup',6),/Confirm display name/);
});

test('unpublished details are removed while partial rounds retain the private order and notes',()=>{
 const d=fixture();
 d.artists.reverse();
 const partial=release(d,'rounds',6,Date.now(),[2,4]);
 const lineup=release(d,'lineup',7);
 for(const past of [partial,lineup]){
  past.artists[0].notes='Not a source of private notes';
  past.artists[0].owner='Other';
  past.artists[0].locked=true;
  const {next}=planRestore(d,past,past.revision);
  next.artists.forEach((a,i)=>{
   const before=d.artists[i];
   assert.equal(a.id,before.id);
   assert.equal(a.owner,before.owner);
   assert.equal(a.notes,before.notes);
   assert.equal(a.round,past.releasedRounds?.includes(before.round)?before.round:undefined);
   assert.equal(a.start,undefined);
   assert.equal(a.end,undefined);
   assert.equal(a.locked,false);
  });
 }
 assert.equal(planRestore(d,release(d,'hidden',8),8),null);
});

test('bad revisions, identities, times or profiles fail atomically, including on the last row',()=>{
 const d=fixture();
 const original=structuredClone(d);
 for(const corrupt of [
  p=>p.revision++, p=>p.event='other', p=>p.artists.pop(),
  (p,last)=>last.id='unknown', (p,last)=>last.id=p.artists[0].id,
  (p,last)=>last.name=p.artists[0].name, (p,last)=>last.instagram=p.artists[0].instagram,
  (p,last)=>last.photo='https://example.org/?id='+'a'.repeat(64),
  (p,last)=>last.website='http://example.org/',
  (p,last)=>last.start=last.end,
  (p,last)=>last.end=last.end.replace(':00.000Z',':30.000Z')
 ]){
  const p=release(d,'times',6);
  corrupt(p,p.artists.at(-1));
  assert.throws(()=>planRestore(d,p,6));
  assert.deepEqual(d,original);
 }
});

test('selected historical fields restore privately without disturbing other approvals, notes or slots',()=>{
 const d=fixture(),a=d.artists[0],b=d.artists[1];
 Object.assign(a,{city:'Earlier city',bio:'Earlier bio',credit:'Earlier credit'});
 const past=release(d,'times',5);
 Object.assign(a,{city:'New city',bio:'Private bio',name:'New approved display name',photo:'b'.repeat(64),credit:'New credit',locked:true,notes:'Private update',round:3,start:430,end:445});
 Object.assign(b,{city:'Another private city',photo:'c'.repeat(64),photoOK:true,credit:'Other credit'});
 d.notice='Private announcement';
 const before=structuredClone(d),plan=planProfileRestore(d,past,5);
 assert.deepEqual(plan.rows.find(r=>r.id===a.id).changes.map(r=>r.key).sort(),['bio','city','portrait']);
 const {next,artists,fields,cleared}=plan.apply([{id:a.id,key:'city'},{id:a.id,key:'portrait'}]);
 assert.equal(artists,1);assert.equal(fields,2);assert.equal(cleared,0);
 assert.deepEqual(next,sanitise({...before,artists:before.artists.map(x=>x.id===a.id?{...x,city:'Earlier city',photo:'a'.repeat(64),credit:'Earlier credit',profileOK:false,photoOK:false}:x)}));
 assert.deepEqual(d,before);
 const justCity=plan.apply([{id:a.id,key:'city'}]).next.artists[0];
 assert.equal(justCity.photoOK,true);
 assert.equal(justCity.photo,'b'.repeat(64));
 const clear=plan.apply([{id:b.id,key:'city'}]);
 assert.equal(clear.cleared,1);assert.equal(clear.next.artists[1].city,'');
 assert.equal(clear.next.artists[1].photoOK,true);
 assert.equal(planProfileRestore(d,release(d,'hidden',6),6),null);
 for(const choices of [[],null,[{id:a.id,key:'city'},{id:a.id,key:'city'}],[{id:'unknown',key:'city'}],...[ 'name','credit','round','notes','locked','__proto__'].map(key=>[{id:a.id,key}]),[{id:a.id,key:'city',value:'Invented'}]]){
  assert.throws(()=>plan.apply(choices));assert.deepEqual(d,before);
 }
});

test('selected restoration of a moved link requires both affected artists and rejects corrupt history',()=>{
 const d=fixture(),[a,b]=d.artists,past=release(d,'lineup',5);
 [a.instagram,b.instagram]=[b.instagram,a.instagram];
 const before=structuredClone(d),plan=planProfileRestore(d,past,5);
 assert.throws(()=>plan.apply([{id:a.id,key:'instagram'}]),/Duplicate artist link/);
 assert.deepEqual(plan.apply([{id:a.id,key:'instagram'},{id:b.id,key:'instagram'}]).next.artists.slice(0,2).map(x=>x.instagram),[b.instagram,a.instagram]);
 for(const corrupt of [p=>p.revision++,p=>p.artists.pop(),p=>p.artists[0].photo='https://invalid.example/image.jpg',p=>p.artists[0].website='http://invalid.example/']){
  const p=structuredClone(past);corrupt(p);assert.throws(()=>planProfileRestore(d,p,5));
 }
 assert.deepEqual(d,before);
});

test('historical profile restoration protects open reviews and replies while allowing independent fields',()=>{
 const d=fixture(),[a,b,c]=d.artists,past=release(d,'lineup',5);
 for(const artist of [a,b,c])artist.city='Private city';
 const before=structuredClone(d),invites=[{artist:a.id},{artist:b.id,suggestion:{city:'Artist reply'}}];
 assert.deepEqual(restoreReviewBlocks(d,invites),[
  {id:a.id,name:a.name,reason:'Artist review link open'},
  {id:b.id,name:b.name,reason:'Artist reply awaiting review'}
 ]);
 const plan=planProfileRestore(d,past,5,invites);
 assert.equal(plan.rows.find(r=>r.id===a.id).reason,'Artist review link open');
 assert.equal(plan.rows.find(r=>r.id===b.id).reason,'Artist reply awaiting review');
 assert.equal(plan.rows.find(r=>r.id===c.id).reason,'');
 for(const id of [a.id,b.id]){
  assert.throws(()=>plan.apply([{id:c.id,key:'city'},{id,key:'city'}]),/Finish the artist review/);
  assert.deepEqual(d,before);
 }
 const {next}=plan.apply([{id:c.id,key:'city'}]);
 assert.deepEqual(next.artists.slice(0,2),before.artists.slice(0,2));
 assert.equal(next.artists[2].city,'');assert.equal(next.artists[2].profileOK,false);
 assert.throws(()=>restoreReviewBlocks(d,null),/review status is unavailable/);
});

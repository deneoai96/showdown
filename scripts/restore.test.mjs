import test from 'node:test';
import assert from 'node:assert/strict';
import {arrange,release,sanitise} from '../public/admin/model.js';
import {planRestore} from '../public/admin/restore.js';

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

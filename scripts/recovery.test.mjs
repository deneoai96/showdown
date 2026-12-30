import test from 'node:test';
import assert from 'node:assert/strict';
import {sanitise} from '../public/admin/model.js';
import {draftPlan,backupDraftPlan} from '../public/admin/recovery.js';

function setup(){
 const base=sanitise({notice:'',length:15,change:3,reset:10,welcome:10,awards:20,
  artists:Array.from({length:25},(_,i)=>({id:'id-'+i,name:'Fixture '+i,nameOK:true,profileOK:true}))});
 return [base,structuredClone(base),structuredClone(base)];
}
test('a reply-only version change retains all 25 private edits and clears local approvals',()=>{
 const [base,mine,saved]=setup();
 for(const a of mine.artists){a.city='Local';a.profileOK=false}
 const plan=draftPlan(base,mine,saved);
 assert.equal(plan.changes.filter(c=>c.kind==='conflict').length,0);
 assert.deepEqual(plan.combine(),mine);
 assert.deepEqual(base,saved);
});
test('combine by identity after a reorder without carrying approvals to mixed content',()=>{
 const [base,mine,saved]=setup();
 mine.artists[0].genres='Local'; mine.notice='Private draft';
 saved.artists[0].city='Remote'; saved.artists[0].owner='Joel';
 saved.artists[0].locked=true;
 saved.artists.reverse();
 const original=structuredClone(saved);
 const plan=draftPlan(base,mine,saved),result=plan.combine();
 assert.equal(result.artists.at(-1).id,'id-0');
 assert.equal(result.artists.at(-1).genres,'Local');
 assert.equal(result.artists.at(-1).city,'Remote');
 assert.equal(result.artists.at(-1).owner,'Joel');
 assert.equal(result.artists.at(-1).locked,true);
 assert.equal(result.artists.at(-1).profileOK,false);
 assert.equal(result.notice,'Private draft');
 assert.deepEqual(plan.resets,[{id:'id-0',key:'profileOK'}]);
 assert.deepEqual(saved,original);
});
test('conflicting text requires explicit decisions and identical edits need no choice',()=>{
 const [base,mine,saved]=setup();
 mine.artists[0].city='Left';saved.artists[0].city='Right';
 mine.artists[1].notes=saved.artists[1].notes='Same';
 const plan=draftPlan(base,mine,saved);
 const conflict=plan.changes.find(c=>c.kind==='conflict');
 assert.equal(conflict.key,'city');
 assert.throws(()=>plan.combine());
 assert.throws(()=>plan.combine({[conflict.index]:'other'}));
 for(const side of ['mine','saved']){
  const next=plan.combine({[conflict.index]:side});
  assert.equal(next.artists[0].city,conflict[side]);
  assert.equal(next.artists[1].notes,'Same');
  assert.equal(next.artists[0].profileOK,false);
 }
});
test('a whole local schedule survives an unrelated remote edit, competing schedules keep saved locks',()=>{
 const [base,mine,saved]=setup();
 mine.artists[0].round=1;mine.artists[1].notes='Local';
 mine.artists.reverse();saved.artists[0].city='Remote';
 assert.equal(draftPlan(base,mine,saved).combine().artists.at(-1).round,1);
 Object.assign(saved.artists[0],{round:2,start:432,end:447,locked:true});
 const plan=draftPlan(base,mine,saved);
 const slot=plan.changes.find(c=>c.key==='schedule');
 assert.throws(()=>plan.combine());
 assert.throws(()=>plan.combine({[slot.index]:'mine'}));
 const combined=plan.combine({[slot.index]:'saved'});
 assert.deepEqual(combined.artists[0],saved.artists[0]);
 assert.equal(combined.artists[1].notes,'Local');
});
test('never reuse permission on a different portrait, credit or artist name',()=>{
 const [base,mine,saved]=setup();
 Object.assign(mine.artists[0],{name:'First',photo:'a'.repeat(64),credit:'A',photoOK:true});
 Object.assign(saved.artists[0],{name:'Second',photo:'b'.repeat(64),credit:'B',photoOK:true});
 const plan=draftPlan(base,mine,saved);
 const choices=Object.fromEntries(plan.changes.filter(c=>c.kind==='conflict').map(c=>[c.index,c.key==='portrait'?'mine':'saved']));
 const artist=plan.combine(choices).artists[0];
 assert.equal(artist.name,'Second');
 assert.equal(artist.photo,mine.artists[0].photo);
 assert.equal(artist.credit,'A');
 for(const k of ['nameOK','profileOK','photoOK'])assert.equal(artist[k],false);
});
test('roster changes and invalid combined duplicates stop recovery before modifying either draft',()=>{
 const [base,mine,saved]=setup();
 saved.artists[1].name=mine.artists[0].name='Taken';
 assert.throws(()=>draftPlan(base,mine,saved).combine(),/Repeated name/);
 saved.artists[0].id='replacement';
 assert.throws(()=>draftPlan(base,mine,saved),/roster changed/);
});

test('a downloaded draft is not an authority: select explicit independent fields only',()=>{
 const [current,backup]=setup(),a=current.artists[0],b=current.artists[1];
 Object.assign(a,{city:'Saved city',bio:'Keep this local edit',notes:'Current private note',photo:'a'.repeat(64),
  credit:'Current credit',photoOK:true,owner:'Joel',round:3,start:430,end:445,locked:true});
 Object.assign(backup.artists[0],{city:'Earlier city',bio:'Earlier bio',notes:'Earlier private note',
  photo:'b'.repeat(64),credit:'Earlier credit',owner:'Dene',round:1,start:10,end:25,locked:false});
 b.notes='Current note';backup.artists[1].notes='Earlier note';
 backup.notice='Earlier announcement';backup.welcome=20;backup.artists.reverse();
 const before=structuredClone(current),plan=backupDraftPlan(current,backup,[],{artists:[{id:a.id,city:'Public city'}]});
 const row=plan.rows.find(r=>r.id===a.id);
 assert.deepEqual(row.changes.map(c=>c.key),['city','bio','notes']);
 assert.equal(row.changes[0].publicValue,'Public city');
 assert.throws(()=>plan.apply([]));
 const result=plan.apply([{id:a.id,key:'city'},{id:b.id,key:'notes'}]);
 assert.equal(result.fields,2);assert.equal(result.artists,2);assert.equal(result.profileApprovals,1);
 assert.deepEqual(result.draft.artists[0],{...a,city:'Earlier city',profileOK:false});
 assert.deepEqual(result.draft.artists[1],{...b,notes:'Earlier note'});
 assert.deepEqual(result.draft.artists.slice(2),current.artists.slice(2));
 assert.equal(result.draft.notice,current.notice);assert.equal(result.draft.welcome,current.welcome);
 assert.deepEqual(current,before);
 for(const choice of ['name','nameOK','photo','credit','photoOK','profileOK','owner','locked','round','start','end','notice','__proto__']){
  assert.throws(()=>plan.apply([{id:a.id,key:choice}]));
 }
 assert.throws(()=>plan.apply([{id:a.id,key:'city'},{id:a.id,key:'city'}]));
});

test('backup roster and completeness checks fail closed; selected clear and link swaps are atomic',()=>{
 const [current,backup]=setup(),[a,b]=current.artists;
 a.instagram='https://www.instagram.com/fixture_0/';
 b.instagram='https://www.instagram.com/fixture_1/';
 a.bio='Private draft';backup.artists[0].instagram=b.instagram;backup.artists[1].instagram=a.instagram;
 const before=structuredClone(current),plan=backupDraftPlan(current,backup,[],{artists:[]});
 assert.throws(()=>plan.apply([{id:a.id,key:'instagram'}]),/Duplicate artist link/);
 const next=plan.apply([{id:a.id,key:'instagram'},{id:b.id,key:'instagram'},{id:a.id,key:'bio'}]);
 assert.equal(next.cleared,1);assert.equal(next.draft.artists[0].bio,'');
 assert.equal(next.draft.artists[0].instagram,b.instagram);assert.equal(next.draft.artists[1].instagram,a.instagram);
 for(const corrupt of [
  p=>p.artists.pop(),p=>p.artists[0].id=p.artists[1].id,p=>p.artists[0].id='unknown',
  p=>p.artists[0].name='Renamed',p=>delete p.artists[0].bio,
  p=>p.artists[0].notes=null,p=>p.artists[0].website='http://example.invalid/'
 ]){
  const p=structuredClone(backup);corrupt(p);assert.throws(()=>backupDraftPlan(current,p,[],{artists:[]}));
 }
 assert.deepEqual(current,before);
});

test('backup recovery disables open reviews and private public-field sources, not unrelated notes',()=>{
 const [current,backup]=setup(),[a,b,c]=current.artists;
 backup.artists[0].city='Old city';backup.artists[1].notes='Earlier note';
 backup.artists[2].website='https://drive.google.com/file/d/synthetic';
 backup.artists[2].bio='Private contact: test@example.invalid';
 backup.artists[2].notes='[Profile files] https://drive.google.com/file/d/synthetic [/Profile files]';
 const plan=backupDraftPlan(current,backup,[{artist:a.id},{artist:b.id,suggestion:{city:'Reply'}}],{artists:[]});
 const [r0,r1,r2]=plan.rows;
 assert.equal(r0.changes[0].reason,'Artist review link open');
 assert.equal(r1.changes[0].reason,'Artist reply awaiting review');
 assert.ok(r2.changes.find(f=>f.key==='website').reason);
 assert.ok(r2.changes.find(f=>f.key==='bio').reason);
 for(const [id,key] of [[a.id,'city'],[b.id,'notes'],[c.id,'website'],[c.id,'bio']]){
  assert.throws(()=>plan.apply([{id:c.id,key:'notes'},{id,key}]),/eligible/);
 }
 const next=plan.apply([{id:c.id,key:'notes'}]);
 assert.equal(next.profileApprovals,0);assert.equal(next.draft.artists[2].profileOK,true);
 assert.equal(next.draft.artists[2].notes,backup.artists[2].notes);
});

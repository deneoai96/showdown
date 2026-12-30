import test from 'node:test';
import assert from 'node:assert/strict';
import {sanitise} from '../public/admin/model.js';
import {draftPlan} from '../public/admin/recovery.js';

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

import test from 'node:test';
import assert from 'node:assert/strict';
import {bulkPlan,bulkRowReview} from '../public/admin/bulk.js';
import {sanitise} from '../public/admin/model.js';

function fixture(){
 return sanitise({welcome:10,length:15,change:3,reset:10,awards:20,
  artists:Array.from({length:25},(_,i)=>({
   id:'artist-'+i,name:'DJ '+i,city:'Caf\u00e9',genres:'Test',
   nameOK:true,profileOK:true,photoOK:true,owner:i%2?'Joel':'Dene',notes:'Private '+i,
   instagram:'https://www.instagram.com/sample'+i+'/',bio:'Sample '+i
  }))});
}

test('equivalent spreadsheet rows retain approvals, IDs and timing without a draft',()=>{
 const d=fixture();
 Object.assign(d.artists[0],{round:1,start:0,end:15,locked:true});
 const original=structuredClone(d);
 const plan=bulkPlan(d,'\ufeff dJ   0\t Cafe\u0301 \tTest\t1\r\n\r\n\uff24J 1\t\t\t');
 assert.deepEqual(plan.errors,[]);
 assert.deepEqual(plan.unchanged.map(r=>r.line),[1,3]);
 assert.deepEqual(plan.changes,[]);
 assert.equal(plan.draft,null);
 assert.deepEqual(d,original);
});

test('a full reversed sheet preserves all private fields, order, links and unaffected approvals',()=>{
 const d=fixture();
 const expected=structuredClone(d);
 const rows=d.artists.map((a,i)=>a.name+'\t'+(i===6?'New city':'')+'\t'+(i===5?'Other':''));
 const plan=bulkPlan(d,rows.reverse().join('\n'));
 assert.deepEqual(d,expected);
 Object.assign(expected.artists[6],{city:'New city',profileOK:false});
 Object.assign(expected.artists[5],{genres:'Other',profileOK:false});
 assert.deepEqual(plan.draft,expected);
 assert.equal(plan.unchanged.length,23);
 assert.deepEqual(plan.changes.map(r=>[r.line,r.id,r.reset]),[[19,'artist-6',true],[20,'artist-5',true]]);
 assert.deepEqual(plan.changes[0].fields,[{key:'city',from:'Caf\u00e9',to:'New city'}]);
 plan.draft.artists[0].notes='';
 assert.equal(d.artists[0].notes,'Private 0');
});

test('report every invalid row in its original position with no partial changes',()=>{
 const d=fixture();
 Object.assign(d.artists[2],{round:1,locked:true,start:415,end:430});
 const original=structuredClone(d);
 const plan=bulkPlan(d,['DJ 0\tnew','','dj  0','unknown','DJ 1\t\t\t2.0','DJ 2\t\t\t2',
  'DJ 3\tcity\tgenre\t1\tmore','DJ 4\t'+'x'.repeat(81),'DJ 5\t\tbad\u202evalue'].join('\r\n'));
 assert.deepEqual(plan.errors.map(e=>e.line),[3,4,5,6,7,8,9]);
 assert.match(plan.errors[0].message,/row 1/);
 assert.match(plan.errors[3].message,/locked/);
 assert.equal(plan.draft,null);
 assert.deepEqual(plan.changes,[]);
 assert.deepEqual(d,original);
 assert.ok(bulkPlan(d,' \t\n').errors.length);
});

test('round changes validate final occupancy and flag only actual timing loss',()=>{
 const d=fixture();
 d.artists.forEach((a,i)=>a.round=Math.floor(i/5)+1);
 Object.assign(d.artists[0],{start:420,end:435});
 const invalid=bulkPlan(d,'DJ 0\t\t\t2');
 assert.equal(invalid.draft,null);
 assert.equal(invalid.errors[0].line,1);
 assert.match(invalid.errors[0].message,/Round 2/);
 const plan=bulkPlan(d,'DJ 0\t\t\t2\nDJ 5\t\t\t1');
 assert.deepEqual(plan.errors,[]);
 assert.deepEqual(plan.changes.map(r=>r.slot),[{start:420,end:435},null]);
 assert.ok(plan.changes.every(r=>!r.reset));
 assert.ok(plan.draft.artists.every(a=>a.profileOK));
 assert.equal(plan.draft.artists[0].round,2);
 assert.equal(plan.draft.artists[5].round,1);
 assert.ok(!('start' in plan.draft.artists[0])&&!('end' in plan.draft.artists[0]));
 assert.equal(d.artists[0].start,420);
});

test('profile edits on a locked act keep its slot and do not count a pending approval as cleared',()=>{
 const d=fixture();
 Object.assign(d.artists[3],{round:5,start:425,end:440,locked:true,profileOK:false});
 const plan=bulkPlan(d,'DJ 3\tUpdated\t\t5');
 assert.equal(plan.changes[0].reset,false);
 assert.equal(plan.changes[0].slot,null);
 assert.deepEqual(plan.draft.artists[3],{...d.artists[3],city:'Updated'});
});

test('select changed rows only and keep unselected identities, approvals, private fields and slots',()=>{
 const d=fixture();
 Object.assign(d.artists[0],{round:1,start:420,end:435});
 const before=structuredClone(d),plan=bulkPlan(d,'DJ 0\tNew city\t\t2\nDJ 1\tSecond city\nDJ 2\t\tNew genre');
 assert.equal(plan.changes.length,3);
 assert.throws(()=>plan.select(['unknown']),/eligible/);
 assert.throws(()=>plan.select(['artist-1','artist-1']),/eligible/);
 assert.equal(plan.select([]).draft,null);
 const expected=structuredClone(before);
 Object.assign(expected.artists[1],{city:'Second city',profileOK:false});
 Object.assign(expected.artists[2],{genres:'New genre',profileOK:false});
 const selected=plan.select(['artist-2','artist-1']);
 assert.deepEqual(selected.errors,[]);
 assert.deepEqual(selected.draft,expected);
 assert.deepEqual(selected.changes.map(r=>r.id),['artist-1','artist-2']);
 assert.deepEqual(d,before);
 // The exposed preview and any applied result must not change later selections.
 plan.draft.artists[1].city='Mutated preview';
 selected.draft.artists[0].notes='Mutated result';
 assert.deepEqual(plan.select(['artist-1','artist-2']).draft,expected);
});

test('selected full-round swaps remain atomic and never apply a partial overfilled round',()=>{
 const d=fixture();
 d.artists.forEach((a,i)=>a.round=Math.floor(i/5)+1);
 Object.assign(d.artists[0],{start:420,end:435});
 const before=structuredClone(d);
 const plan=bulkPlan(d,'DJ 0\t\t\t2\nDJ 5\t\t\t1\nDJ 10\tCorrected');
 for(const id of ['artist-0','artist-5']){
  const invalid=plan.select([id,'artist-10']);
  assert.equal(invalid.draft,null);
  assert.match(invalid.errors[0].message,/would have 6 artists/);
 }
 const swap=plan.select(['artist-0','artist-5']);
 assert.deepEqual(swap.errors,[]);
 assert.equal(swap.draft.artists[0].round,2);
 assert.equal(swap.draft.artists[5].round,1);
 assert.equal(swap.draft.artists[0].start,undefined);
 assert.deepEqual(swap.draft.artists[10],before.artists[10]);
 assert.deepEqual(d,before);
});

test('open artist reviews protect deliberate profile edits but never lock private round-only moves',()=>{
 const d=fixture(),plan=bulkPlan(d,'DJ 0\tUpdated\t\t2\nDJ 1\t\t\t3\nDJ 2\t\tCorrected');
 const invites=[{artist:'artist-0',expires:123},{artist:'artist-1',suggestion:{city:'New'}},{artist:'artist-2',suggestion:{genres:'Other'}}];
 const publicCards={artists:[{id:'artist-0',city:'Public city'},{id:'artist-2',genres:'Public genre'}]};
 const [a,b,c]=plan.changes.map(row=>bulkRowReview(row,invites,publicCards));
 assert.equal(a.blocked,true);
 assert.equal(b.blocked,false);
 assert.equal(c.blocked,true);
 assert.deepEqual(a.publicFields,[{key:'city',value:'Public city'}]);
 assert.deepEqual(b.publicFields,[]);
 assert.deepEqual(c.publicFields,[{key:'genres',value:'Public genre'}]);
 assert.equal(bulkRowReview(plan.changes[0],[],publicCards).blocked,false);
});

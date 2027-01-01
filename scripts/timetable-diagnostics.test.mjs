import test from 'node:test';
import assert from 'node:assert/strict';
import * as model from '../public/admin/model.js';
const {issues,release,sanitise}=model;

function fixture(){
 return sanitise({length:15,change:3,reset:5,welcome:8,awards:10,
  artists:Array.from({length:25},(_,i)=>({
   id:'fixture-'+i,name:'Synthetic '+String(i).padStart(2,'0'),nameOK:true,
   owner:i%2?'Joel':'Dene',notes:'Private fixture '+i,
   round:1+Math.floor(i/5),start:8+i*20,end:23+i*20
  }))});
}
const problems=d=>issues(d,'times');
const expectProblem=(errors,pattern)=>assert.ok(errors.some(e=>pattern.test(e)),errors.join('\n'));

test('a long set reports every overlapping pair, even with a short set in between',()=>{
 const d=fixture();
 d.artists[0].end=113;
 const before=structuredClone(d), errors=problems(d);
 expectProblem(errors,/Synthetic 00 → Synthetic 01 needs 3 minutes clear between sets/);
 for(const i of [2,3,4]){
  expectProblem(errors,new RegExp('Synthetic 00 → Synthetic 0'+i+' overlaps by 15 min'));
 }
 expectProblem(errors,/Synthetic 00 → Synthetic 05 overlaps by 5 min/);
 assert.equal(errors.length,5);
 assert.deepEqual(d,before);
 assert.throws(()=>release(d,'times',8),/Synthetic 00 → Synthetic 04/);
 assert.deepEqual(issues(d,'lineup'),[]);
 assert.deepEqual(issues(d,'rounds'),[]);
 // Distinct start times produce the same diagnostic order even if the
 // incoming roster is not chronological. Do not reorder that roster.
 const shuffled={...d,artists:d.artists.slice().reverse()};
 assert.deepEqual(problems(shuffled),errors);
});

test('partial or invalid ranges cannot hide welcome, order, overlap or closing checks',()=>{
 const d=fixture();
 delete d.artists[0].start;
 Object.assign(d.artists[1],{start:2,end:40});
 Object.assign(d.artists[2],{start:17,end:32});
 // Move a valid round-2 row ahead of valid round-1 rows without
 // changing the group membership counts.
 Object.assign(d.artists[5],{start:41,end:56});
 Object.assign(d.artists[23],{start:520,end:539});
 Object.assign(d.artists[24],{start:540,end:541});
 const errors=problems(d);
 expectProblem(errors,/Synthetic 00 needs a valid set inside venue hours/);
 expectProblem(errors,/Synthetic 24 needs a valid set inside venue hours/);
 expectProblem(errors,/Welcome overlaps Synthetic 01/);
 expectProblem(errors,/Synthetic 01 → Synthetic 02 needs 3 minutes clear between sets/);
 expectProblem(errors,/Round order changes at Synthetic 03/);
 expectProblem(errors,/Round order changes at Synthetic 04/);
 expectProblem(errors,/Final checks and awards run past 2 am/);
 assert.equal(errors.filter(e=>e.includes('Final checks and awards')).length,1);
 assert.throws(()=>release(d,'times',8),/Final checks and awards/);
});

test('latest valid end controls closing even when a later-starting row ends earlier',()=>{
 const d=fixture();
 Object.assign(d.artists[23],{start:490,end:539});
 Object.assign(d.artists[24],{start:510,end:520});
 const errors=problems(d);
 expectProblem(errors,/Synthetic 23 → Synthetic 24 needs 3 minutes clear between sets/);
 expectProblem(errors,/Final checks and awards run past 2 am/);
});

test('exact welcome, changeover, reset and closing boundaries remain legal',()=>{
 const d=fixture();
 assert.deepEqual(problems(d),[]);
 Object.assign(d.artists[23],{start:488,end:497});
 Object.assign(d.artists[24],{start:500,end:525});
 assert.deepEqual(problems(d),[]);
 const p=release(d,'times',8,0);
 assert.equal(p.artists.length,25);
 assert.equal(p.artists[24].end,'2027-01-23T14:45:00.000Z');
 d.artists[24].end++;
 expectProblem(problems(d),/Final checks and awards/);
 d.artists[24].end--;
 d.artists[24].start--;
 expectProblem(problems(d),/Synthetic 23 → Synthetic 24 needs 3 minutes clear between sets/);
 d.artists[24].start++;
 d.artists[5].start--;
 expectProblem(problems(d),/Synthetic 04 → Synthetic 05 needs 5 minutes clear between sets/);
});

test('missing, NaN, fractional, zero-length and out-of-hours rows are not numeric conflicts',()=>{
 for(const invalid of [{start:undefined,end:40},{start:NaN,end:40},{start:0.5,end:40},
  {start:20,end:20},{start:-1,end:30},{start:540,end:541},{start:15,end:0}]){
  const d=fixture();
  Object.assign(d.artists[0],invalid);
  Object.assign(d.artists[23],{start:520,end:539});
  Object.assign(d.artists[24],{start:540,end:541});
  const errors=problems(d);
  expectProblem(errors,/Synthetic 00 needs a valid set/);
  expectProblem(errors,/Final checks and awards/);
  assert.deepEqual(errors.filter(e=>e.includes('Synthetic 00')),['Synthetic 00 needs a valid set inside venue hours.']);
 }
});

test('zero-minute changeovers still forbid all actual overlap pairs, with bounded diagnostics',()=>{
 const d=fixture();
 d.change=0;d.reset=0;
 for(const a of d.artists)Object.assign(a,{start:420,end:435});
 const errors=problems(d);
 assert.equal(errors.length,25*24/2);
 assert.equal(new Set(errors).size,errors.length);
 assert.ok(errors.every(e=>e.includes('overlaps by 15 min')));
 expectProblem(errors,/Synthetic 00 → Synthetic 24 overlaps by 15 min/);
 assert.throws(()=>release(d,'times',8),/overlaps/);
});

test('structured diagnostics preserve release messages and identify precise controls by stable IDs',()=>{
 const d=fixture();
 Object.assign(d.artists[0],{name:'Synthetic renamed <literal>',start:2,end:100,nameOK:false});
 delete d.artists[3].end;
 Object.assign(d.artists[23],{start:520,end:539});
 Object.assign(d.artists[24],{start:540,end:541});
 const before=structuredClone(d), rows=model.issueDetails(d,'times');
 assert.deepEqual(rows.map(r=>r.message),issues(d,'times'));
 const find=(kind,id)=>rows.find(r=>r.kind===kind&&r.targets.some(t=>t.id===id));
 assert.deepEqual(find('overlap','fixture-1').targets,[{id:'fixture-0',field:'end'},{id:'fixture-1',field:'start'}]);
 assert.deepEqual(find('range','fixture-3').targets,[{id:'fixture-3',field:'end'}]);
 assert.deepEqual(find('name','fixture-0').targets,[{id:'fixture-0',field:'name'}]);
 assert.deepEqual(find('welcome','fixture-0').targets,[{id:'fixture-0',field:'start'},{field:'welcome'}]);
 assert.deepEqual(find('closing','fixture-23').targets,[{id:'fixture-23',field:'end'},{field:'reset'},{field:'awards'}]);
 assert.deepEqual(d,before);
 for(const [stage,groups] of [['lineup'],['rounds',[1]],['rounds',[]],['hidden'],['invalid'],['times',[1]]])
   assert.deepEqual(model.issueDetails(d,stage,groups).map(r=>r.message),issues(d,stage,groups));
});

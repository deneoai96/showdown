import test from 'node:test';
import assert from 'node:assert/strict';
import {arrange,issues,sanitise,stamp} from '../public/admin/model.js';
import {planRound,planFit} from '../public/admin/round-plan.js';

function fixture(){
 const draft=sanitise({welcome:10,length:15,change:3,reset:10,awards:20,
  artists:Array.from({length:25},(_,i)=>({
   id:'fixture-'+i,name:'Fixture '+i,round:1+Math.floor(i/5),owner:i%2?'Joel':'Dene',
   notes:'Private '+i,nameOK:true,profileOK:i%2===0,instagram:'https://www.instagram.com/test_'+i+'/'
  }))});
 draft.artists=arrange(draft).artists;
 assert.deepEqual(issues(draft,'times'),[]);
 return draft;
}

test('direct changes clear only the moving slot and preserve the original draft',()=>{
 const {artists}=fixture(),original=structuredClone(artists);
 const last=artists.at(-1);
 const plan=planRound(artists,{kind:'move',id:last.id,round:0});
 assert.ok(plan.review);
 assert.match(stamp(plan.changes[0].from.start),/Sun/);
 assert.deepEqual(plan.changes[0].to,{});
 assert.deepEqual(plan.artists.at(-1),Object.fromEntries(Object.entries(last)
  .filter(([key])=>!['round','start','end'].includes(key))));
 assert.deepEqual(plan.artists.slice(0,-1),artists.slice(0,-1));
 assert.deepEqual(artists,original);
 const reassigned=planRound(plan.artists,{kind:'move',id:last.id,round:5});
 assert.equal(reassigned.review,false);
 assert.equal(reassigned.artists.at(-1).round,5);
 assert.ok(!('start' in reassigned.artists.at(-1)));
});

test('zero and partial times require review, blank moves stay fast',()=>{
 for(const slot of [{start:0},{end:0},{start:415,end:430},{}]){
  const a={id:'one',name:'One',round:1,...slot},b={id:'two',name:'Two',round:1};
  const expected=Object.keys(slot).length>0;
  for(const command of [{kind:'move',id:a.id,round:2},{kind:'up',id:b.id},{kind:'swap',id:b.id,other:a.id}]){
   const plan=planRound([a,b],command);
   assert.equal(plan.review,expected);
   assert.deepEqual(plan.changes.find(c=>c.id===a.id).from,{round:1,...slot});
  }
 }
});

test('invalid targets and full groups are blocked, boundary and same-round actions do nothing',()=>{
 const {artists}=fixture();
 const id=artists[0].id;
 assert.equal(planRound(artists,{kind:'move',id,round:1}),null);
 assert.equal(planRound(artists,{kind:'up',id}),null);
 assert.equal(planRound(artists,{kind:'down',id:artists[4].id}),null);
 for(const round of [null,undefined,'',NaN,1.5,6,-1,'2',2]){
  assert.throws(()=>planRound(artists,{kind:'move',id,round}));
 }
 for(const other of [id,'','missing'])assert.throws(()=>planRound(artists,{kind:'swap',id,other}));
 assert.throws(()=>planRound(artists,{kind:'move',id:'missing',round:0}));
 assert.throws(()=>planRound(artists,{kind:'unknown',id}));
});

test('lock protection applies to both sides and cannot be skipped by reordering',()=>{
 const {artists}=fixture();
 const [a,b,c]=artists;
 b.locked=true;
 const original=structuredClone(artists);
 for(const action of [{kind:'down',id:a.id},{kind:'up',id:c.id},{kind:'move',id:b.id,round:0},
  {kind:'swap',id:a.id,other:b.id},{kind:'swap',id:b.id,other:c.id}]){
  assert.throws(()=>planRound(artists,action),/lock/);
 }
 assert.deepEqual(artists,original);
});

test('all 600 ordered swaps preserve timing, identities, approvals and private data and are reversible',()=>{
 const d=fixture(),original=structuredClone(d);
 for(const a of d.artists)for(const b of d.artists){
  if(a===b)continue;
  const command={kind:'swap',id:a.id,other:b.id};
  const change=planRound(d.artists,command);
  assert.ok(change.review);
  assert.deepEqual(change.changes[0].from,change.changes[1].to);
  assert.deepEqual(change.changes[1].from,change.changes[0].to);
  assert.deepEqual(change.artists[d.artists.indexOf(b)],{...a,round:b.round,start:b.start,end:b.end});
  assert.deepEqual(issues({...d,artists:change.artists},'times'),[]);
  assert.deepEqual(planRound(change.artists,command).artists,original.artists);
 }
 assert.deepEqual(d,original);
});

test('a confirmed arrow only exchanges adjacent positions within its round',()=>{
 const {artists}=fixture();
 const [a,b]=artists;
 const down=planRound(artists,{kind:'down',id:a.id});
 assert.deepEqual(down,planRound(artists,{kind:'swap',id:a.id,other:b.id}));
 assert.deepEqual(planRound(down.artists,{kind:'up',id:a.id}).artists,artists);
});

test('fit preserves interleaved artist order, partial times in review and unrelated unsaved fields',()=>{
 const d=fixture();
 d.artists=d.artists.slice(5).concat(d.artists.slice(0,5));
 const a=d.artists[16];
 delete a.end;
 a.notes='  Private work in progress  ';
 const before=structuredClone(d);
 const plan=planFit(d);
 assert.deepEqual(d,before);
 assert.deepEqual(plan.changes,[{name:a.name,from:{round:5,start:416},to:{round:5,start:416,end:431}}]);
 before.artists[16].end=431;
 assert.deepEqual(plan.artists,before.artists);
 assert.deepEqual(planFit(before).changes,[]);
 assert.deepEqual(issues(before,'times'),[]);
});

test('fit counts wait beyond the welcome, changeover or reset at every possible lock, including exact close',()=>{
 for(let i=0;i<25;i++){
  for(const delay of [0,1,25,26]){
   const d=fixture(),a=d.artists[i];
   a.locked=true;a.start+=delay;a.end+=delay;
   const before=structuredClone(d);
   if(delay===26)assert.throws(()=>planFit(d),/Recover 1 min/);
   else{
    const fit=planFit(d);
    assert.equal(fit.locks[0].wait,delay);
    assert.equal(fit.spare,25-delay);
    assert.deepEqual(fit.artists[i],a);
    assert.equal(fit.changes.length,delay?24-i:0);
    assert.deepEqual(issues({...d,artists:fit.artists},'times'),[]);
   }
   assert.deepEqual(d,before);
  }
 }
});

test('fit respects consecutive custom locks and rejects incomplete or impossible plans atomically',()=>{
 const d=fixture();
 const [a,b]=d.artists.slice(21);
 Object.assign(a,{locked:true,start:420,end:436});
 Object.assign(b,{locked:true,start:440,end:450});
 const plan=planFit(d);
 assert.deepEqual(plan.locks.map(x=>x.wait),[4,1]);
 assert.equal(plan.artists[23].start,453);
 assert.deepEqual(issues({...d,artists:plan.artists},'times'),[]);
 b.start=438;
 const before=structuredClone(d);
 assert.throws(()=>planFit(d),/12:18 am Sun.*Recover 1 min before/);
 assert.deepEqual(d,before);
 delete b.start;
 assert.throws(()=>planFit(d),/valid start and end/);
 delete d.artists[0].round;
 assert.throws(()=>planFit(d),/Assign five/);
});

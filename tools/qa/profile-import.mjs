// Offline, synthetic checks for selective artist profile import.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {profile,release,sanitise} from '../../public/admin/model.js';

const app=readFileSync(new URL('../../public/admin/app.js',import.meta.url),'utf8');
const section=(from,to)=>app.slice(app.indexOf(from),app.indexOf(to,app.indexOf(from)));
const {profilePlan,crewNotes,profileFiles,bulkCard}=runInNewContext(
 section('const esc=','const btn=')+section('const labels=','const options=')+
 section('const sourceBlock=','async function reviewProfiles')+section('function bulkCard(','function reviewProfileImport')+
 '\n;({profilePlan,crewNotes,profileFiles,bulkCard})',{profile,sanitise,structuredClone,URL,stamp:()=>''});
const batch=(...artists)=>({format:'showdown-profiles-v1',artists});
const row=(i,changes={})=>({id:'test-'+i,name:'Test '+i,...changes});
function setup(){
 const d=sanitise({welcome:0,length:10,change:2,reset:5,awards:10,
  artists:Array.from({length:25},(_,i)=>({
   id:'test-'+i,name:'Test '+i,nameOK:true,profileOK:true,photoOK:true,
   photo:'a'.repeat(64),credit:'Example',owner:i%2?'Dene':'Joel',notes:'Crew '+i,
   instagram:'https://www.instagram.com/fixture'+i+'/',city:'Original'
  }))});
 Object.assign(d.artists[0],{round:1,start:425,end:435,locked:true});
 return d;
}

test('all 25 match in reverse order, preserve locks, owners, artwork and links; apply selected rows only',()=>{
 const d=setup(),before=structuredClone(d);
 const data=batch(...before.artists.map((_,i)=>row(i,{
  city:'Conflict',bio:'Bio '+i,genres:'Test',website:'https://example.org/'+i,
  notes:'Press kit https://drive.google.com/example'+i
 })).reverse());
 const plan=profilePlan(d,data);
 assert.equal(plan.changes.length,25);
 assert.equal(plan.skipped.length,25);
 assert.deepEqual(d,before);
 for(const ids of [[],['missing'],['test-0','test-0'],null])assert.throws(()=>plan.apply(ids),/Select/);
 const selective=plan.apply(['test-0','test-24']).draft;
 assert.equal(selective.artists[0].bio,'Bio 0');
 assert.equal(selective.artists[24].bio,'Bio 24');
 assert.deepEqual(selective.artists.slice(1,24),before.artists.slice(1,24));
 const expected=structuredClone(before);
 expected.artists.forEach((a,i)=>Object.assign(a,{
  bio:'Bio '+i,genres:'Test',website:'https://example.org/'+i,profileOK:false,
  notes:a.notes+' [Profile files] Press kit https://drive.google.com/example'+i+' [/Profile files]'
 }));
 assert.deepEqual(plan.apply(before.artists.map(a=>a.id)).draft,expected);
 assert.deepEqual(d,before);
 assert.equal(profilePlan(expected,data).changes.length,0);
});

test('public fields and open reviews protected, even if draft blanks; other empty fields remain eligible',()=>{
 const d=setup(),before=structuredClone(d);
 const data=batch(row(0,{bio:'Do not restore',genres:'New genre'}),
  row(1,{bio:'Waiting',notes:'Ignored notes'}),row(2,{bio:'Pending',notes:'Ignored notes'}),
  row(3,{bio:'New'}));
 const plan=profilePlan(d,data,[{artist:'test-1'},{artist:'test-2',suggestion:{bio:'Pending'}}],
  {artists:[{id:'test-0',bio:'Published bio'}]});
 assert.equal(plan.changes.length,2);
 assert.equal(plan.skipped.length,3);
 assert.match(plan.skipped.join(' '),/already public/);
 assert.match(plan.skipped.join(' '),/open artist review or reply/);
 assert.throws(()=>plan.apply(['test-1']),/eligible/);
 const next=plan.apply(['test-0','test-3']).draft;
 assert.equal(next.artists[0].bio,'');
 assert.equal(next.artists[0].genres,'New genre');
 assert.deepEqual(next.artists.slice(1,3),before.artists.slice(1,3));
 assert.equal(next.artists[3].bio,'New');
 assert.deepEqual(d,before);
});

test('private sources stay out of crew print and public release and never alter profile approvals',()=>{
 const d=setup();
 const notes='Submitted image https://drive.google.com/sample | Press kit https://1drv.ms/test | https://bit.ly/sample';
 const next=profilePlan(d,batch(row(0,{notes}))).apply(['test-0']).draft;
 const artist=next.artists[0];
 assert.equal(artist.profileOK,true);
 assert.equal(crewNotes(artist.notes),'Crew 0');
 for(const bad of [artist.notes.replace('[Profile files]',''),artist.notes.replace('[/Profile files]',''),notes]){
  assert.doesNotMatch(crewNotes(bad),/drive\.google|1drv|bit\.ly/);
 }
 const html=profileFiles(artist.notes);
 assert.equal(html.match(/noopener noreferrer/g).length,3);
 assert.match(html,/Submitted image/);
 assert.equal(profileFiles('[Profile files] javascript:x https://drive.google.com.fake.test/x https://a@bit.ly/test [/Profile files]'),'');
 assert.doesNotMatch(JSON.stringify(release(next,'lineup',1)),/drive\.google|1drv|bit\.ly|Crew 0/);
});

test('invalid data rejects the whole batch including protected rows, unsafe links and forbidden fields',()=>{
 const d=setup(),before=structuredClone(d);
 for(const bad of [null,{},batch(),{...batch(row(0)),extra:1},batch(...Array(26).fill(row(0))),
   ...[null,row(0),row(1,{name:'test 1'}),row(1,{id:'unknown'}),row(1,{notes:'[Profile files]'}),
    row(1,{bio:1}),row(1,{genres:'a\nb'}),row(1,{bio:'a'.repeat(901)}),row(1,{notes:'a'.repeat(501)}),
    row(1,{website:'javascript:alert(1)'}),row(1,{website:'https://drive.google.com/fixture'}),
    row(1,{bio:'test@example.invalid'}),row(1,{owner:'Joel'}),row(1,{round:'1'}),row(1,{profileOK:true})]
    .map(item=>batch(row(0,{bio:'Valid'}),item))]){
  assert.throws(()=>profilePlan(d,bad,[{artist:'test-1'}]));
  assert.deepEqual(d,before);
 }
});

test('private note overflow and escaped selection preview never overwrite existing notes',()=>{
 const d=setup();d.artists[0].notes='x'.repeat(480);
 const plan=profilePlan(d,batch(row(0,{notes:'Item',bio:'<em>Text</em>'})));
 assert.match(plan.skipped.join(' '),/would exceed/);
 const html=bulkCard(plan.changes[0],true);
 assert.match(html,/&lt;em&gt;/);
 assert.doesNotMatch(html,/<em>/);
 assert.match(html,/type="checkbox" name="profileImportArtist" value="test-0"/);
 assert.doesNotMatch(html,/ checked/);
 assert.equal(plan.apply(['test-0']).draft.artists[0].notes.length,480);
});

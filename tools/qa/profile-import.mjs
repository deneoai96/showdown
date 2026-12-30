// Offline, synthetic checks for the Backstage file picker, preview and draft.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {profile,release,sanitise} from '../../public/admin/model.js';

const app=readFileSync(new URL('../../public/admin/app.js',import.meta.url),'utf8');
const section=(from,to)=>app.slice(app.indexOf(from),app.indexOf(to,app.indexOf(from)));
function setup(){
 const d=sanitise({welcome:0,length:10,change:2,reset:5,awards:10,
  artists:Array.from({length:25},(_,i)=>({
   id:'test-'+i,name:'Test '+i,nameOK:true,profileOK:true,photoOK:true,
   photo:'a'.repeat(64),credit:'Example',owner:i%2?'Dene':'Joel',notes:'Crew '+i,
   instagram:'https://www.instagram.com/fixture'+i+'/',city:'Original'
  }))});
 Object.assign(d.artists[0],{round:1,start:425,end:435,locked:true});
 const input={files:[],isConnected:true},pop={open:true,close(){this.open=false}};
 const ui={d,state:{draft:structuredClone(d)},dirty:false,pop,profile,sanitise,structuredClone,URL,
  $:id=>id==='#profiles'?input:id==='#confirmClears'?null:{value:'',focus(){}},
  modal(title,html){ui.dialog=title+' '+html},render(){},notice(){}};
 // Execute the actual handlers without starting the browser, a network or a database.
 const api=runInNewContext(
  section('const esc=','const check=')+section('const labels=','const options=')+
  section('const sourceBlock=','let recovery=null;')+
  '\n;({reviewProfiles,applyBulk,crewNotes,profileFiles})',ui);
 const load=async data=>{
  input.files=[new File([typeof data==='string'?data:JSON.stringify(data)],'profiles.json')];
  await api.reviewProfiles();return ui.dialog;
 };
 return {ui,input,load,...api};
}
const batch=(...artists)=>({format:'showdown-profiles-v1',artists});
const row=(i,changes={})=>({id:'test-'+i,name:'Test '+i,...changes});

test('all 25 match in reverse order, preserve locks, owners, artwork and links, and require explicit review',async()=>{
 const {load,applyBulk,ui}=setup(),before=structuredClone(ui.d);
 const data=batch(...before.artists.map((_,i)=>row(i,{
  city:'Conflict',bio:'Bio '+i,genres:'Test',website:'https://example.org/'+i,
  notes:'Press kit https://drive.google.com/example'+i
 })).reverse());
 const html=await load(data);
 assert.match(html,/Review bulk update/);
 assert.match(html,/Skipped fields/);
 assert.match(html,/Reapprove/);
 assert.match(html,/applyBulk/);
 assert.deepEqual(ui.d,before);
 assert.equal(ui.dirty,false);
 applyBulk();
 assert.equal(ui.dirty,true);
 assert.deepEqual(ui.state.draft,before);
 const expected=structuredClone(before);
 expected.artists.forEach((a,i)=>Object.assign(a,{
  bio:'Bio '+i,genres:'Test',website:'https://example.org/'+i,profileOK:false,
  notes:a.notes+' [Profile files] Press kit https://drive.google.com/example'+i+' [/Profile files]'
 }));
 assert.deepEqual(ui.d,expected);
 ui.pop.open=true;
 assert.doesNotMatch(await load(data),/applyBulk/);
 assert.throws(applyBulk,/Preview/);
 assert.deepEqual(ui.d,expected);
});

test('private sources stay out of crew print and public release and never alter profile approvals',async()=>{
 const {load,applyBulk,ui,crewNotes,profileFiles}=setup();
 const notes='Submitted image https://drive.google.com/sample | Press kit https://1drv.ms/test | https://bit.ly/sample';
 await load(batch(row(0,{notes})));
 applyBulk();
 const artist=ui.d.artists[0];
 assert.equal(artist.profileOK,true);
 assert.equal(crewNotes(artist.notes),'Crew 0');
 for(const bad of [artist.notes.replace('[Profile files]',''),artist.notes.replace('[/Profile files]',''),notes]){
  assert.doesNotMatch(crewNotes(bad),/drive\.google|1drv|bit\.ly/);
 }
 const html=profileFiles(artist.notes);
 assert.equal(html.match(/noopener noreferrer/g).length,3);
 assert.match(html,/Submitted image/);
 assert.equal(profileFiles('[Profile files] javascript:x https://drive.google.com.fake.test/x https://a@bit.ly/test [/Profile files]'),'');
 assert.doesNotMatch(JSON.stringify(release(ui.d,'lineup',1)),/drive\.google|1drv|bit\.ly|Crew 0/);
});

test('invalid data rejects the whole batch, including unsafe links and forbidden fields',async()=>{
 const {load,ui,applyBulk}=setup();
 const before=structuredClone(ui.d);
 for(const bad of ['{','null',{},batch(),{...batch(row(0)),extra:1},batch(...Array(26).fill(row(0))),
   ...[null,row(0),row(1,{name:'test 1'}),row(1,{id:'unknown'}),row(1,{notes:'[Profile files]'}),
    row(1,{bio:1}),row(1,{genres:'a\nb'}),row(1,{bio:'a'.repeat(901)}),row(1,{notes:'a'.repeat(501)}),
    row(1,{website:'javascript:alert(1)'}),row(1,{website:'https://drive.google.com/fixture'}),
    row(1,{bio:'test@example.invalid'}),row(1,{owner:'Joel'}),row(1,{round:'1'}),row(1,{profileOK:true})]
    .map(item=>batch(row(0,{bio:'Valid'}),item))]){
  await assert.rejects(load(bad));
  assert.throws(applyBulk,/Preview/);
  assert.deepEqual(ui.d,before);
 }
});

test('private note overflow, escaped preview and discarded or stale review never erase existing edits',async()=>{
 const {load,ui,applyBulk,input,reviewProfiles}=setup();
 ui.d.artists[0].notes='x'.repeat(480);
 const html=await load(batch(row(0,{notes:'Item',bio:'<em>Text</em>'})));
 assert.match(html,/would exceed/);
 assert.match(html,/&lt;em&gt;/);
 assert.doesNotMatch(html,/<em>/);
 ui.d=structuredClone(ui.d);
 assert.throws(applyBulk,/Preview/);
 assert.equal(ui.d.artists[0].notes.length,480);
 input.files=[{size:256*1024+1}];
 await assert.rejects(reviewProfiles(),/256 KB/);
 ui.dialog=null;
 const pending=load(batch(row(0,{genres:'Fixture'})));
 ui.pop.open=false;
 await pending;
 assert.equal(ui.dialog,null);
});

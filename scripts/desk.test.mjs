import test from 'node:test';
import assert from 'node:assert/strict';
import {seed,ids} from '../backstage/seed.js';
import {sanitise,release,arrange,clock,issues,media,profileContent} from '../public/admin/model.js';
const stage=(d,k)=>release(d,k,1);
test('profile completeness distinguishes public content, approvals, removed draft content and withdrawal',()=>{
 const a={id:'synthetic',name:'Fixture',nameOK:true,profileOK:true,photoOK:true,bio:'Draft bio',photo:'a'.repeat(64)};
 const live={stage:'lineup',artists:[{id:a.id,bio:a.bio,photo:media(a.photo)}]};
 const before=JSON.stringify([a,live]);
 assert.equal(profileContent(a,live).bio.label,'Public');
 assert.equal(profileContent(a,live).photo.label,'Public');
 const hidden=profileContent(a,{...live,stage:'hidden'});
 assert.equal(hidden.photo.published,false);
 assert.equal(hidden.bio.matches,false);
 assert.equal(hidden.photo.label,'Draft approved; not public');
 const changed=profileContent({...a,bio:'Replacement',photo:'b'.repeat(64),photoOK:false},live);
 assert.equal(changed.bio.label,'Draft approved; not public; public version retained');
 assert.equal(changed.photo.label,'Draft needs approval; public version retained');
 const removed=profileContent({...a,bio:' ',photo:''},live);
 assert.equal(removed.bio.label,'Empty draft; public version retained');
 assert.equal(removed.photo.label,'Empty draft; public version retained');
 assert.equal(profileContent({...a,profileOK:false},live).photo.label,'Public; approval needed');
 assert.equal(profileContent({...a,bio:'',photo:''},{stage:'hidden',artists:[]}).bio.label,'Missing in draft');
 assert.equal(profileContent(a,{stage:'lineup',artists:[{id:'else',photo:media(a.photo)}]}).photo.published,false);
 assert.equal(JSON.stringify([a,live]),before);
});
test('25 confirmed, distinct acts and no inferred groups or times',()=>{
 const d=sanitise(seed()); assert.equal(d.artists.length,25);
 assert.deepEqual(d.artists.slice(15,17).map(a=>a.name),['MOSHLA BOYS','NUKED']);
 assert.equal(d.artists[23].name,'WHICH HAZEL?');
 assert.throws(()=>stage(d,'rounds'));assert.throws(()=>stage(d,'times'));
 assert.ok(!JSON.stringify(stage(d,'lineup')).includes('round"'));
});
test('privacy, visibility, validation and overnight budgeting',()=>{
 let d=seed(); d.artists.forEach((a,i)=>{a.round=Math.floor(i/5)+1;a.notes='private';a.bio='unreviewed';a.profileOK=false});
 d=sanitise(d);assert.ok(!/private|unreviewed/.test(JSON.stringify(stage(d,'rounds'))));
 const plan=arrange(d);assert.equal(plan.spare,25);assert.equal(clock(plan.artists[21].start),'11:56 pm');assert.equal(clock(plan.artists[21].end),'12:11 am');
 d.artists=plan.artists;assert.equal(stage(d,'times').artists[21].end,'2027-01-23T13:11:00.000Z');
 assert.ok(!JSON.stringify(stage(d,'rounds')).includes('2027-01-23T'));
 assert.equal(arrange({...d,length:20}).spare,-100);
 d.artists[1].start=d.artists[0].start;assert.throws(()=>stage(d,'times'));
 d.artists[0].nameOK=false;assert.ok(issues(d,'lineup').length);assert.deepEqual(stage(d,'hidden').artists,[]);
});
test('rejects unsafe input and repeated stable identities',()=>{
 for(const patch of [{instagram:'https://www.instagram.com.evil.test/a'},{website:'javascript:alert(1)'},{name:'BASSKAT'},{id:ids[1]},{round:6},{name:' '},{start:-1},{photo:'javascript:alert(1)'}]){
 const d=seed();Object.assign(d.artists[0],patch);assert.throws(()=>sanitise(d))}
});

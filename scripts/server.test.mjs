import test from 'node:test';
import assert from 'node:assert/strict';
import {handle} from '../backstage/server.js';
import {database} from '../tools/local-db.mjs';
import {arrange} from '../public/admin/model.js';
import {ids,initialRevision} from '../backstage/seed.js';
import original from '../data/melbourne-2027.json' with {type:'json'};
import {owners} from '../backstage/owners.js';
import {createHash} from 'node:crypto';
const site='https://showdownaus.com';
function env(){
 const db=database();let sent=[],visible=true;
 const ctx={send:async(email,code)=>sent.push({email,code}),listed:async()=>visible};
 const get=async(path='/api/lineup')=>handle(new Request(site+path),db,ctx);
 async function post(action,fields={},cookie='',origin=site){
  const res=await handle(new Request(site+'/api/backstage',{method:'POST',headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({...fields,action})}),db,ctx);
  const data=await res.json();
  return {status:res.status,data,cookie:res.headers.get('set-cookie')?.split(';')[0]||''};
 }
 async function login(actor='Dene'){
  const email=actor+'@example.invalid';
  owners.set(createHash('sha256').update(email.toLowerCase()).digest('hex'),actor);
  const request=await post('login',{email});
  assert.deepEqual(request.data,{ok:true});
  const challenge=request.cookie,code=sent.at(-1).code;
  const verified=await post('verify',{code},challenge);
  assert.equal(verified.status,200);assert.deepEqual(verified.data,{ok:true,actor});const session=verified.cookie;
  return {session,challenge,code,call:(action,data)=>post(action,data,session)};
 }
 return {db,post,get,sent,login,withdraw(){visible=false}};
}
test('artist receipt remains read-only after acceptance, revocation and expiry',async()=>{
 const e=env(),owner=await e.login();
 const before=await (await e.get()).json();
 const snapshot=(await owner.call('load')).data;
 const invite=(await owner.call('invite',{artist:ids[0],version:snapshot.version})).data;
 const token=invite.secret,other='f'.repeat(64);
 const receipt=async(token,expected)=>assert.deepEqual(await e.post('artistReceipt',{token}),{status:200,data:{received:expected},cookie:''});
 await receipt(token,false);await receipt(other,false);
 assert.equal((await e.post('artistReceipt',{token:'invalid'})).status,403);
 assert.equal((await e.post('artistReceipt',{token},'','https://example.invalid')).status,403);
 const {profile}= (await e.post('artistRead',{token})).data;
 const payload={token,approve:true,profile:{...profile,bio:'Synthetic receipt fixture'}};
 assert.equal((await e.post('artistSubmit',payload)).status,200);
 await receipt(token,true);await receipt(other,false);
 assert.equal((await e.post('artistSubmit',payload)).status,403);
 assert.equal((await e.post('artistRead',{token})).status,403);
 const pending=(await owner.call('load')).data;
 assert.equal(pending.version,invite.version+1);
 const accepted=(await owner.call('accept',{artist:ids[0],version:pending.version})).data;
 assert.equal(accepted.invites.length,0);
 await receipt(token,true);
 const replacement=(await owner.call('invite',{artist:ids[0],version:accepted.version})).data;
 await receipt(replacement.secret,false);
 const revoked=(await owner.call('revoke',{artist:ids[0],version:replacement.version})).data;
 await receipt(replacement.secret,false);await receipt(token,true);
 assert.equal((await owner.call('load')).data.version,revoked.version);
 e.db.sqlite.prepare('UPDATE receipts SET expires=?').run(Date.now()-1);
 await receipt(token,false);
 assert.deepEqual(await (await e.get()).json(),before);
});
test('unknown login, browser binding, single use, origin, logout and lockout',async()=>{
 const e=env();assert.equal((await e.post('load')).status,401);
 assert.deepEqual((await e.post('login',{email:'fiction@example.invalid'})).data,{ok:true});assert.equal(e.sent.length,0);
 const a=await e.login();const replay=await e.post('verify',{code:a.code},a.challenge);
 assert.equal(replay.status,401);assert.equal(replay.data.actor,undefined);assert.equal(replay.cookie,'');
 assert.equal((await e.post('load',{},a.session,'https://example.invalid')).status,403);
 assert.equal((await a.call('load')).data.actor,'Dene');
 const b=await e.post('login',{email:'dene@example.invalid'});
 const code=e.sent.at(-1).code;assert.equal((await e.post('verify',{code},a.challenge)).status,401);
 for(let i=0;i<5;i++)assert.equal((await e.post('verify',{code:'00000000'},b.cookie)).status,401);
 assert.equal((await e.post('verify',{code},b.cookie)).status,401);
 await a.call('logout');assert.equal((await a.call('load')).status,401);
});
test('session status is an authenticated identity-only read without draft or public changes',async()=>{
 const e=env(),dene=await e.login(),joel=await e.login('Joel');
 const before=(await dene.call('load')).data,feed=await (await e.get()).json();
 assert.deepEqual(await dene.call('sessionStatus'),{status:200,data:{actor:'Dene'},cookie:''});
 assert.deepEqual(await joel.call('sessionStatus'),{status:200,data:{actor:'Joel'},cookie:''});
 assert.deepEqual((await e.post('sessionStatus')).data,{error:'Sign in to open Backstage.'});
 assert.equal((await e.post('sessionStatus')).status,401);
 assert.equal((await e.post('sessionStatus',{},dene.session,'https://example.invalid')).status,403);
 assert.equal((await joel.call('sessionStatus',{expectedOwner:'Dene'})).data.code,'OWNER_CHANGED');
 assert.deepEqual((await dene.call('load')).data,before);
 assert.deepEqual(await (await e.get()).json(),feed);
 assert.equal(e.sent.length,2);
 await dene.call('logout');assert.equal((await dene.call('sessionStatus')).status,401);
});
test('an owner-bound stale tab cannot read, save, upload or publish under a different owner',async()=>{
 const e=env(),dene=await e.login(),joel=await e.login('Joel');
 const base=(await dene.call('load',{expectedOwner:'Dene'})).data;
 const original=await (await e.get()).json();
 const draft=structuredClone(base.draft);draft.artists[0].notes='Synthetic unsaved draft';
 const params={expectedOwner:'Dene',version:base.version,artist:ids[0],draft,stage:'lineup',jpeg:'/9j/2Q==',revision:initialRevision};
 for(const action of ['load','save','upload','photo','past','publish','publishProfiles','invite','accept','revoke','logout']){
  const result=await joel.call(action,params);
  assert.equal(result.status,409,action);
  assert.equal(result.data.code,'OWNER_CHANGED',action);
 }
 // Authentication remains authoritative; the hint is only a stale-tab guard.
 assert.equal((await e.post('load',params)).status,401);
 assert.equal((await joel.call('load')).data.actor,'Joel');
 assert.equal((await joel.call('load')).data.version,base.version);
 assert.deepEqual((await joel.call('load')).data.draft,base.draft);
 assert.deepEqual(await (await e.get()).json(),original);
 const saved=await dene.call('save',{...params,draft});
 assert.equal(saved.status,200);
 assert.equal(saved.data.history[0].actor,'Dene');
 assert.equal(saved.data.draft.artists[0].notes,'Synthetic unsaved draft');
});
test('selected approved profile release preserves the public schedule, other artists and all private drafts',async()=>{
 const e=env(),dene=await e.login(),joel=await e.login('Joel');
 const initial=(await dene.call('load')).data;
 const before=await (await e.get()).json(),poster=await (await e.get('/lineup.json')).json();
 const draft=initial.draft;
 const [a,b,c,d]=draft.artists;
 const publicCard=before.artists.find(x=>x.id===a.id);
 const photo=(await dene.call('upload',{jpeg:Buffer.from([255,216,255,1,255,217]).toString('base64')})).data.id;
 Object.assign(a,{bio:'Approved synthetic bio',photo,credit:'Synthetic credit',photoOK:true,profileOK:true,notes:'PRIVATE',owner:'Joel',round:3,start:430,end:445,locked:true});
 Object.assign(b,{bio:'Private newer bio',profileOK:false,round:4,instagram:'https://www.instagram.com/private_new/'});
 Object.assign(c,{bio:'Approved but unselected',profileOK:true});
 Object.assign(d,{name:'Private rename',nameOK:false});
 draft.notice='PRIVATE NOTICE';
 const saved=await joel.call('save',{version:initial.version,draft});
 assert.equal(saved.status,200);
 const version=saved.data.version;
 for(const artists of [[],[b.id],[d.id],[a.id,a.id],['unknown'],a.id,[a.id,b.id]]){
  const result=await dene.call('publishProfiles',{version,artists});
  assert.equal(result.status,422,JSON.stringify(artists));
 }
 assert.equal((await dene.call('publishProfiles',{version:version-1,artists:[a.id]})).status,409);
 assert.equal((await dene.call('publishProfiles',{version,artists:[a.id],stage:'times'})).status,422);
 assert.deepEqual(await (await e.get()).json(),before);
 const accepted=await dene.call('publishProfiles',{version,artists:[a.id]});
 assert.equal(accepted.status,200);
 const pub=await (await e.get()).json();
 assert.equal(pub.revision,before.revision+1);
 assert.equal(pub.stage,before.stage);assert.equal(pub.notice,before.notice);
 assert.deepEqual(pub.artists.find(x=>x.id===a.id),{...publicCard,bio:a.bio,photo:site+'/api/portrait?id='+photo,credit:a.credit});
 assert.deepEqual(pub.artists.filter(x=>x.id!==a.id),before.artists.filter(x=>x.id!==a.id));
 assert.deepEqual(accepted.data.draft,saved.data.draft);
 assert.deepEqual((await (await e.get('/lineup.json')).json()).artists,poster.artists);
 assert.equal((await e.get('/api/portrait?id='+photo)).status,200);
 assert.equal(accepted.data.history[0].released,1);
 assert.match(accepted.data.history[0].action,/Published profiles/);
 assert.equal((await dene.call('publishProfiles',{version:accepted.data.version,artists:[a.id]})).status,422);
 assert.equal((await dene.call('publish',{version:accepted.data.version,stage:'hidden'})).status,200);
 assert.equal((await dene.call('publishProfiles',{version:accepted.data.version+1,artists:[c.id]})).status,422);
 assert.equal((await (await e.get()).json()).stage,'hidden');
});
test('selected profile release can never copy private round or time changes into a timed public revision',async()=>{
 const e=env(),dene=await e.login();
 const initial=(await dene.call('load')).data,d=initial.draft;
 d.artists.forEach((a,i)=>a.round=Math.floor(i/5)+1);
 d.artists=arrange(d).artists;
 assert.equal((await dene.call('save',{version:initial.version,draft:d})).status,200);
 const timed=await dene.call('publish',{version:initial.version+1,stage:'times'});
 assert.equal(timed.status,200);
 const past=timed.data.published;
 const a=d.artists[0];a.city='Synthetic city';a.round=5;a.start=525;a.end=539;d.artists.reverse();d.notice='Private announcement';
 const saved=await dene.call('save',{version:timed.data.version,draft:d});
 assert.equal(saved.status,200);
 const applied=await dene.call('publishProfiles',{version:saved.data.version,artists:[a.id]});
 assert.equal(applied.status,200);
 const updated=applied.data.published;
 assert.deepEqual({...updated,revision:past.revision,publishedAt:past.publishedAt}, {...past,artists:past.artists.map(x=>x.id===a.id?{...x,city:a.city}:x)});
 assert.deepEqual(applied.data.draft,saved.data.draft);
});
test('selected profile release refuses a partial link transfer, unapproved portrait or name change; preserves announced groups',async()=>{
 const e=env(),dene=await e.login();
 const initial=(await dene.call('load')).data,d=initial.draft;
 d.artists.forEach((a,i)=>a.round=Math.floor(i/5)+1);
 const grouped=await dene.call('save',{version:initial.version,draft:d});
 const announced=await dene.call('publish',{version:grouped.data.version,stage:'rounds',releasedRounds:[2,4]});
 assert.equal(announced.status,200);
 const past=announced.data.published;
 const [a,b,c,f]=d.artists;
 const oldA=a.instagram,oldB=b.instagram;
 a.instagram=oldB;b.instagram=oldA;
 c.name='Synthetic corrected name';c.nameOK=true;
 f.photo=(await dene.call('upload',{jpeg:Buffer.from([255,216,255,7,255,217]).toString('base64')})).data.id;
 f.photoOK=false;f.bio='Private image review';
 a.round=5;b.round=4;
 const saved=await dene.call('save',{version:announced.data.version,draft:d});
 assert.equal(saved.status,200);
 for(const artists of [[a.id],[b.id],[c.id],[f.id]]){
  assert.equal((await dene.call('publishProfiles',{version:saved.data.version,artists})).status,422,JSON.stringify(artists));
 }
 assert.deepEqual(await (await e.get()).json(),past);
 const accepted=await dene.call('publishProfiles',{version:saved.data.version,artists:[a.id,b.id]});
 assert.equal(accepted.status,200);
 assert.deepEqual(accepted.data.published,{...past,revision:past.revision+1,publishedAt:accepted.data.published.publishedAt,
  artists:past.artists.map(x=>x.id===a.id?{...x,instagram:oldB}:x.id===b.id?{...x,instagram:oldA}:x)});
 assert.deepEqual(accepted.data.draft,saved.data.draft);
});
test('save, optimistic conflict, public releases, withdrawal, history, venue date rollover',async()=>{
 const e=env(),a=await e.login(),b=await e.login('Joel');
 assert.equal((await (await e.get()).json()).stage,'lineup');
 const d=(await a.call('load')).data.draft;d.artists.forEach((x,i)=>{x.round=Math.floor(i/5)+1;x.notes='SECRET';x.city='private';x.profileOK=false});
 d.artists=arrange(d).artists;
 const save=await a.call('save',{draft:d,version:0});assert.equal(save.status,200);
 assert.equal((await b.call('save',{draft:d,version:0})).status,409);
 for(const [i,stage] of ['lineup','rounds','times','hidden'].entries()){
  const p=await b.call('publish',{stage,version:i+1});assert.equal(p.status,200);
  const feed=await (await e.get()).json();assert.equal(feed.stage,stage);assert.equal(feed.revision,i+1+initialRevision);
  assert.doesNotMatch(JSON.stringify(feed),/SECRET|private|Joel|Dene/);
  if(stage==='times')assert.equal(feed.artists[21].end,'2027-01-23T13:11:00.000Z');
  if(stage==='lineup')assert.ok(!Object.hasOwn(feed.artists[0],'round'));
  if(stage!=='times')assert.ok(!JSON.stringify(feed).includes('"start"'));
 }
 assert.equal((await a.call('past',{revision:initialRevision+3})).data.stage,'times');
 assert.equal((await a.call('load')).data.history.length,5);
 await b.call('publish',{version:5,stage:'lineup'});e.withdraw();
 assert.equal((await (await e.get()).json()).stage,'hidden');
});
test('artist invitation is scoped, single-use, no notes or auto-publication',async()=>{
 const e=env(),a=await e.login();const artist=ids[0];
 const created=await a.call('invite',{artist,version:0});const token=created.data.secret;
 assert.equal(token.length,64);
 const r=await e.post('artistRead',{token});assert.equal(r.data.profile.name,'BASSBREWER');assert.equal(r.data.profile.notes,undefined);
 const fields={token,profile:{name:'Updated',notes:'leak',profileOK:true,round:4},approve:true};
 assert.equal((await e.post('artistSubmit',fields)).status,200);
 assert.equal((await e.post('artistSubmit',fields)).status,403);
 const change=await a.call('accept',{artist,version:2});
 const dj=change.data.draft.artists[0];assert.equal(dj.name,'Updated');assert.equal(dj.profileOK,false);assert.equal(dj.round,undefined);
 assert.equal(change.data.published.artists[0].name,'BASSBREWER');
});
for(const action of ['invite','revoke'])test('artist reply committed after '+action+' preflight cannot be discarded by the stale owner transaction',async()=>{
 const e=env(),dene=await e.login(),joel=await e.login('Joel'),artist=ids[0];
 const created=await dene.call('invite',{artist,version:0}),token=created.data.secret;
 const original=(await e.post('artistRead',{token})).data.profile;
 const before=await (await e.get()).json();
 // Pause the owner precisely after all reads, including the pending/reply
 // preflight, but before the atomic version-checked mutation.
 const batch=e.db.batch.bind(e.db);
 e.db.batch=async items=>{
  e.db.batch=batch;
  const reply=await e.post('artistSubmit',{token,profile:{...original,bio:'Synthetic concurrent reply'},approve:true});
  assert.equal(reply.status,200);
  return batch(items);
 };
 const stale=await dene.call(action,{artist,version:created.data.version});
 assert.equal(stale.status,409);
 assert.equal(stale.data.secret,undefined);
 const saved=(await joel.call('load')).data;
 assert.equal(saved.version,created.data.version+1);
 assert.deepEqual(saved.draft,created.data.draft);
 assert.deepEqual(saved.published,before);
 assert.equal(saved.invites.length,1);
 assert.equal(saved.invites[0].suggestion.bio,'Synthetic concurrent reply');
 assert.equal(saved.history[0].actor,'Artist');
 assert.equal((await e.post('artistRead',{token})).status,403);
 const applied=await joel.call('accept',{artist,version:saved.version,replyChoices:{bio:'artist'}});
 assert.equal(applied.status,200);
 assert.equal(applied.data.draft.artists[0].bio,'Synthetic concurrent reply');
 assert.deepEqual(await (await e.get()).json(),before);
});
test('photos cannot be read until separately released and disappear on withdrawal',async()=>{
 const e=env(),a=await e.login(),d=(await a.call('load')).data.draft;
 const pic=await a.call('upload',{jpeg:'/9j/2Q=='});assert.equal(pic.status,200);
 const id=pic.data.id,path='/api/portrait?id='+id;
 Object.assign(d.artists[0],{photo:id,photoOK:true,profileOK:true});
 await a.call('save',{draft:d,version:0});assert.equal((await e.get(path)).status,404);
 await a.call('publish',{stage:'lineup',version:1});assert.equal((await e.get(path)).status,200);
 await a.call('publish',{stage:'hidden',version:2});assert.equal((await e.get(path)).status,404);
});
test('unread reply survives link expiry and cannot silently replace an edit', async()=>{
 const e=env(),admin=await e.login(),artist=ids[0];
 const response=await admin.call('invite',{artist,version:0}),token=response.data.secret;
 const draft=response.data.draft;draft.artists[0].city='Brisbane';
 await admin.call('save',{draft,version:1});
 const artistForm=await e.post('artistRead',{token});assert.equal(artistForm.data.profile.city,'');
 await e.post('artistSubmit',{token,profile:{name:'Different alias',city:'Melbourne'},approve:true});
 e.db.sqlite.exec('UPDATE invites SET expires=0');
 const after=(await admin.call('load')).data;
 assert.equal(after.invites[0].changed,true);assert.equal(after.version,3);
 assert.equal((await admin.call('invite',{artist,version:after.version})).status,409);
 assert.equal((await admin.call('accept',{artist,version:after.version})).status,422);
 assert.equal((await admin.call('accept',{artist,version:after.version,acceptChanged:true})).status,422);
 const accepted=await admin.call('accept',{artist,version:after.version,replyChoices:{city:'artist'}});
 assert.equal(accepted.data.draft.artists[0].nameOK,false);assert.equal(accepted.data.invites.length,0);
});
test('artist reply preserves independent organiser edits, resolves conflicts atomically and leaves public data alone',async()=>{
 const e=env(),dene=await e.login(),joel=await e.login('Joel'),artist=ids[0];
 const old=await (await e.get()).json();
 const start=(await dene.call('load')).data;
 const pic=async suffix=>(await dene.call('upload',{jpeg:Buffer.from([255,216,255,suffix,255,217]).toString('base64')})).data.id;
 const oldPhoto=await pic(1),newPhoto=await pic(2);
 const draft=start.draft;
 Object.assign(draft.artists[0],{city:'Original city',bio:'Original bio',photo:oldPhoto,credit:'Original credit',nameOK:true,profileOK:true,photoOK:true,notes:'Private notes',owner:'Joel',round:2,start:425,end:440,locked:true});
 const seeded=await dene.call('save',{draft,version:start.version});
 const invited=await dene.call('invite',{artist,version:seeded.data.version});
 const original=(await e.post('artistRead',{token:invited.data.secret})).data.profile;
 assert.equal(original.photo,oldPhoto);
 Object.assign(invited.data.draft.artists[0],{city:'Saved city',bio:'Saved bio',photo:newPhoto,credit:'New image credit'});
 const revised=await joel.call('save',{draft:invited.data.draft,version:invited.data.version});
 assert.equal(revised.status,200);
 const reply={...original,city:'Artist city',listen:'Artist listening note',website:'https://example.invalid/',credit:'Credit for old photo'};
 assert.equal((await e.post('artistSubmit',{token:invited.data.secret,profile:reply,approve:true})).status,200);
 const pending=(await dene.call('load')).data;
 assert.equal(pending.invites[0].baseline.photo,oldPhoto);
 assert.equal(pending.invites[0].baseline.notes,undefined);
 const before=structuredClone(pending.draft);
 for(const choices of [undefined,{}, {city:'saved'}, {city:'saved',portrait:'saved',name:'artist'}, {city:'saved',portrait:'invented'}]){
  const bad=await dene.call('accept',{artist,version:pending.version,acceptChanged:true,...(choices===undefined?{}:{replyChoices:choices})});
  assert.equal(bad.status,422,JSON.stringify(choices));
 }
 assert.deepEqual((await dene.call('load')).data.draft,before);
 assert.equal((await dene.call('load')).data.invites.length,1);
 const choice={city:'saved',portrait:'saved',website:'saved',listen:'artist'};
 // Revision check still guards against another owner saving after the review.
 assert.equal((await dene.call('accept',{artist,version:pending.version-1,replyChoices:choice})).status,409);
 const accepted=await dene.call('accept',{artist,version:pending.version,replyChoices:choice});
 assert.equal(accepted.status,200);
 const a=accepted.data.draft.artists[0];
 assert.equal(a.city,'Saved city');assert.equal(a.bio,'Saved bio');
 assert.equal(a.photo,newPhoto);assert.equal(a.credit,'New image credit');
 assert.equal(a.listen,'Artist listening note');assert.equal(a.website,original.website);
 assert.equal(a.notes,'Private notes');assert.equal(a.owner,'Joel');
 assert.equal(a.round,2);assert.equal(a.start,425);assert.equal(a.end,440);assert.equal(a.locked,true);
 assert.equal(a.nameOK,true);assert.equal(a.photoOK,true);assert.equal(a.profileOK,false);
 assert.deepEqual(accepted.data.draft.artists.slice(1),before.artists.slice(1));
 assert.equal(accepted.data.invites.length,0);
 assert.deepEqual(await (await e.get()).json(),old);
});
test('an unchanged artist confirmation keeps exact existing approvals and does not publish',async()=>{
 const e=env(),a=await e.login(),artist=ids[0],old=await (await e.get()).json();
 const initial=(await a.call('load')).data;
 const invited=await a.call('invite',{artist,version:initial.version});
 const baseline=(await e.post('artistRead',{token:invited.data.secret})).data.profile;
 assert.equal((await e.post('artistSubmit',{token:invited.data.secret,profile:baseline,approve:true})).status,200);
 const current=(await a.call('load')).data;
 const accepted=await a.call('accept',{artist,version:current.version,replyChoices:{}});
 assert.equal(accepted.status,200);assert.deepEqual(accepted.data.draft,initial.draft);
 assert.equal(accepted.data.invites.length,0);assert.deepEqual(await (await e.get()).json(),old);
});
test('unpublished event removes the guide while network errors are separate and recoverable',async()=>{
 const e=env(),a=await e.login();await a.call('publish',{stage:'lineup',version:0});
 const req=()=>new Request(site+'/api/lineup');
 const failed=await handle(req(),e.db,{listed:async()=>{throw Error('offline')}});assert.equal(failed.status,503);
 const hidden=await (await handle(req(),e.db,{listed:async()=>false})).json();
 assert.equal(hidden.eventWithdrawn,true);assert.equal(hidden.notice,'');assert.deepEqual(hidden.artists,[]);
 assert.equal((await (await e.get()).json()).artists.length,25);
});
test('existing poster order, stable public IDs and privacy continue through a withdrawal',async()=>{
 const e=env(),a=await e.login();
 const current=await (await e.get('/lineup.json')).json();assert.deepEqual(current.artists.map(a=>a.id),ids);
 assert.deepEqual(current,original);
 await a.call('publish',{stage:'hidden',version:0});
 const hidden=await (await e.get('/lineup.json')).json();
 assert.equal(hidden.published,false);assert.equal(hidden.artists.length,0);
});
test('owners can reveal one or several complete groups without publishing other assignments',async()=>{
 const e=env(),admin=await e.login(),d=(await admin.call('load')).data.draft;
 d.artists.forEach((a,i)=>{if(i<17)a.round=Math.floor(i/5)+1; a.notes='PRIVATE ASSIGNMENT'});
 await admin.call('save',{draft:d,version:0});
 for(const releasedRounds of [[],[2,2],[1,2,3,4,5,6],['2'],[4],[5],true,null,{}]){
  const r=await admin.call('publish',{stage:'rounds',version:1,releasedRounds});
  assert.equal(r.status,422);
 }
 for(const stage of ['times','lineup','hidden'])assert.equal((await admin.call('publish',{stage,version:1,releasedRounds:[1]})).status,422);
 for(const [i,groups] of [[0,[3]],[1,[3,1]],[2,[1]]]){
  const x=await admin.call('publish',{stage:'rounds',version:1+i,releasedRounds:groups});
  assert.equal(x.status,200);
  const feed=await (await e.get()).json();
  assert.deepEqual(feed.releasedRounds,[...groups].sort());
  assert.equal(feed.artists.length,25);
  assert.equal(feed.artists.filter(a=>a.round).length,5*groups.length);
  for(const dj of feed.artists){
   const round=d.artists.find(a=>a.id===dj.id).round;
   assert.deepEqual(Object.keys(dj).filter(k=>!['instagram','soundcloud'].includes(k)).sort(),groups.includes(round)?['id','name','round']:['id','name']);
   if(groups.includes(round))assert.equal(dj.round,round);
  }
  assert.doesNotMatch(JSON.stringify(feed),/PRIVATE ASSIGNMENT/);
  assert.deepEqual((await (await e.get('/lineup.json')).json()).artists.map(a=>a.id),ids);
 }
});
test('a two slot correction affects exactly two public artists and keeps their identities intact',async()=>{
 const e=env(),admin=await e.login(),d=(await admin.call('load')).data.draft;
 d.artists.forEach((a,i)=>{a.round=Math.floor(i/5)+1});
 d.artists=arrange(d).artists;
 await admin.call('save',{draft:d,version:0});
 await admin.call('publish',{stage:'times',version:1});
 const old=await (await e.get()).json();
 const [a,b]=[d.artists[0],d.artists[21]];
 for(const field of ['start','end','round'])[a[field],b[field]]=[b[field],a[field]];
 await admin.call('save',{draft:d,version:2});
 assert.deepEqual(await (await e.get()).json(),old);
 await admin.call('publish',{stage:'times',version:3});
 const next=await (await e.get()).json();
 const before=new Map(old.artists.map(row=>[row.id,row]));
 const changed=next.artists.filter(dj=>JSON.stringify(dj)!==JSON.stringify(before.get(dj.id)));
 assert.equal(changed.length,2);assert.deepEqual(changed.map(a=>a.id),[b.id,a.id]);
 assert.equal(changed[1].end,'2027-01-23T13:11:00.000Z');
 for(const dj of changed)assert.equal(before.get(dj.id).name,dj.name);
});
test('the current approved profile release matches both guest feeds and honours withdrawal of links', async()=>{
 const e=env(),a=await e.login(),state=(await a.call('load')).data;
 const feed=await (await e.get()).json();
 assert.deepEqual((await (await e.get('/lineup.json')).json()),original);
 assert.deepEqual((await a.call('past',{revision:original.revision})).data,feed);
 assert.equal(feed.artists.filter(dj=>dj.instagram).length,25);
 assert.equal(feed.artists.filter(dj=>dj.soundcloud).length,16);
 for(const row of original.artists){
  const dj=feed.artists.find(x=>x.id===row.id);
  assert.equal(dj.instagram,row.instagram_url);assert.equal(dj.soundcloud,row.soundcloud_url);
  assert.equal(dj.round,undefined);assert.equal(dj.start,undefined);
 }
 const draft=state.draft;
 const dj=draft.artists.find(x=>x.instagram&&x.soundcloud);dj.profileOK=false;
 await a.call('save',{draft,version:0});
 assert.deepEqual(await (await e.get('/lineup.json')).json(),original);
 await a.call('publish',{stage:'lineup',version:1});
 const next=await (await e.get('/lineup.json')).json();
 assert.deepEqual(next.artists.find(x=>x.id===dj.id),{id:dj.id,display_name:dj.name});
 assert.equal((await (await e.get()).json()).artists.find(x=>x.id===dj.id).instagram,undefined);
});

test('the compatibility poster signals event withdrawal even with the lineup already hidden',async()=>{
 const e=env(),admin=await e.login();
 const header='x-showdown-event-withdrawn';
 const poster=()=>e.get('/lineup.json');
 const initial=await poster();
 assert.equal(initial.headers.get(header),null);
 assert.deepEqual(await initial.json(),original);
 await admin.call('publish',{stage:'hidden',version:0});
 const hidden=await poster();
 assert.equal(hidden.headers.get(header),null);
 const body=await hidden.json();
 assert.equal(body.published,false);
 assert.deepEqual(body.artists,[]);
 e.withdraw();
 const retired=await poster();
 assert.equal(retired.headers.get(header),'true');
 assert.match(retired.headers.get('cache-control'),/no-store/);
 assert.deepEqual(await retired.json(),body);
 assert.equal((await (await e.get()).json()).eventWithdrawn,true);
});

// A replacement is content-addressed. A storage row existing under its ID
// does not establish that the returned bytes are the artist's photograph.
for(const keep of [false,true])test('artist reply rejects mismatched stored replacement; '+(keep?'keep saved':'retry exact bytes'),async()=>{
 const e=env(),owner=await e.login(),artist=ids[0],old=await (await e.get()).json();
 const make=n=>Buffer.from([255,216,255,n,255,217]).toString('base64');
 const initial=(await owner.call('load')).data;
 const existing=(await owner.call('upload',{jpeg:make(1)})).data.id;
 Object.assign(initial.draft.artists[0],{photo:existing,credit:'Original fixture credit',photoOK:true,profileOK:true});
 const saved=(await owner.call('save',{draft:initial.draft,version:initial.version})).data;
 const invited=(await owner.call('invite',{artist,version:saved.version})).data;
 const token=invited.secret,baseline=(await e.post('artistRead',{token})).data.profile;
 const proposed=make(2),id=createHash('sha256').update(proposed).digest('hex');
 assert.equal((await e.post('artistSubmit',{token,profile:{...baseline,bio:'Synthetic reply',credit:'Replacement fixture credit'},jpeg:proposed,approve:true})).status,200);
 const pending=(await owner.call('load')).data;
 e.db.sqlite.prepare('UPDATE media SET jpeg=? WHERE id=?').run(make(1),id);
 const attempt=await owner.call('accept',{artist,version:pending.version,replyChoices:{portrait:'artist',bio:'artist'}});
 assert.equal(attempt.status,422);
 assert.deepEqual((await owner.call('load')).data,pending);
 assert.deepEqual(await (await e.get()).json(),old);
 if(!keep)e.db.sqlite.prepare('UPDATE media SET jpeg=? WHERE id=?').run(proposed,id);
 const accepted=await owner.call('accept',{artist,version:pending.version,replyChoices:{portrait:keep?'saved':'artist',bio:'artist'}});
 assert.equal(accepted.status,200);
 const a=accepted.data.draft.artists[0];
 assert.equal(a.photo,keep?existing:id);assert.equal(a.credit,keep?'Original fixture credit':'Replacement fixture credit');
 assert.equal(a.bio,'Synthetic reply');assert.equal(a.photoOK,keep);assert.equal(a.profileOK,false);
 assert.equal(accepted.data.invites.length,0);assert.equal(accepted.data.version,pending.version+1);
 assert.deepEqual(await (await e.get()).json(),old);
});

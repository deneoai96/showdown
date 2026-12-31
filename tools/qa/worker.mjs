// Always use local workerd and intercept all outbound requests. Never dispatch real email.
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {resolve,join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {melbourne,calendar} from '../../scripts/event.mjs';
import {initialRevision} from '../../backstage/seed.js';
import {owners} from '../../backstage/owners.js';
const dir=resolve(process.env.QA_TOOLS || '.wrangler/qa');
const local=createRequire(join(dir,'package.json'));
const {Miniflare,convertV4MiniflareOptions}=local('miniflare');
await mkdir('.wrangler',{recursive:true});
const worker=resolve('.wrangler/worker.js');
const compiled={};
async function posterResponse(name) {
 const r=await sim.dispatchFetch(origin+'/lineup.json');
 const headers={};
 for(const key of ['content-type','cache-control','x-showdown-event-withdrawn']){
  if(r.headers.has(key))headers[key]=r.headers.get(key);
 }
 assert.match(headers['cache-control'],/no-store/);
 const body=await r.json();
 compiled[name]={status:r.status,headers,body};
 return body;
}
const cmd=spawnSync(process.execPath,[join(dir,'node_modules/wrangler/bin/wrangler.js'),'pages','functions','build','functions','--outfile',worker],{
 stdio:'inherit',env:{...process.env,WRANGLER_SEND_METRICS:'false',WRANGLER_HIDE_BANNER:'true'}
});
if(cmd.status!==0)throw Error('Compile failed. Install the optional worker test tools as described in docs/melbourne.md.');

import {readFile,mkdir} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {arrange} from '../../public/admin/model.js';
const data=await readFile(worker,'utf8');
const res=await new Response(data,{headers:{'Content-Type':'multipart/form-data; boundary='+data.split('\r')[0].slice(2)}}).formData();
let script=await res.get(JSON.parse(res.get('metadata')).main_module).text();
const aliasesByOwner=process.env.TEST_ALIASES?JSON.parse(process.env.TEST_ALIASES):{Joel:[],Dene:[]};
if(!process.env.TEST_ALIASES){
 // Change only the local compiled string in memory. Never write test identities into the deployment.
 for(const [digest,owner] of owners){
  const dest=aliasesByOwner[owner],email=owner.toLowerCase()+dest.length+'@example.invalid';
  dest.push(email);assert.ok(script.includes(digest));
  script=script.replace(digest,createHash('sha256').update(email).digest('hex'));
 }
}
assert.equal(aliasesByOwner.Joel.length,3);
assert.equal(aliasesByOwner.Dene.length,2);
const postgres=process.env.QA_POSTGRES?await (await import('./worker-postgres.mjs')).makeBackend(process.env.QA_POSTGRES):null;
let sent,listed=true, fault, currentEvent=melbourne;
const ticketResponses={};
async function checkTicketRoute(failed){
 const status=failed?503:listed?302:404;
 for(const method of ['GET','HEAD']){
  const r=await sim.dispatchFetch(origin+'/tickets?ref=discard',{method,redirect:'manual'});
  assert.equal(r.status,status,method+' /tickets '+fault);
  assert.equal(r.headers.get('cache-control'),'no-store');
  assert.equal(r.headers.get('location'),status===302?melbourne.ticket_url:null);
  assert.equal(r.headers.get('referrer-policy'),'no-referrer');
  const body=await r.text();
  if(method==='HEAD'||status===302)assert.equal(body,'');
  else assert.match(body,status===404?/Listing unavailable/:/Try again/);
  if(method==='GET')ticketResponses[status]={status,body,headers:Object.fromEntries(
   ['location','content-type','content-security-policy','cache-control','referrer-policy'].filter(k=>r.headers.has(k)).map(k=>[k,r.headers.get(k)])
  )};
 }
}
const directionResponses={};
async function checkDirections(failed){
 const status=failed?503:listed?200:404;
 for(const method of ['GET','HEAD']){
  const r=await sim.dispatchFetch(origin+'/directions?ref=discard',{method,redirect:'manual'});
  assert.equal(r.status,status,method+' /directions '+fault);
  assert.equal(r.headers.get('cache-control'),'no-store');
  assert.equal(r.headers.get('location'),null);
  assert.equal(r.headers.get('referrer-policy'),'no-referrer');
  const body=await r.text();
  assert.doesNotMatch(body,/discard|<script|PRIVATE/);
  if(method==='HEAD'){assert.equal(body,'');continue}
  if(status===200){
   assert.ok(body.includes(currentEvent.venue));
   assert.equal(body.includes('destination_place_id'),currentEvent===melbourne);
  }else{
   assert.match(body,status===404?/Listing unavailable/:/Try again/);
   assert.doesNotMatch(body,/href="https:|Peel St/);
  }
  directionResponses[status]={status,body,headers:Object.fromEntries(
   ['content-type','content-security-policy','cache-control','referrer-policy'].map(k=>[k,r.headers.get(k)])
  )};
 }
}
async function checkEventRoutes(failed=false){
 await checkDirections(failed);
 await checkTicketRoute(failed);
 const expected=listed?currentEvent:{slug:melbourne.slug,published:false};
 for(const path of ['/event.json','/showdown.ics']){
  const file=path==='/showdown.ics';
  const status=failed?503:file&&!listed?404:200;
  for(const method of ['GET','HEAD']){
   const r=await sim.dispatchFetch(origin+path,{method});
   assert.equal(r.status,status,method+' '+path+' '+fault);
   assert.equal(r.headers.get('cache-control'),'no-store');
   assert.equal(r.headers.get('x-content-type-options'),'nosniff');
   const body=await r.text();
   if(status!==200){
    assert.equal(body,'');
    assert.equal(r.headers.has('content-disposition'),false);
    continue;
   }
   assert.equal(r.headers.get('content-type'),(file?'text/calendar':'application/json')+'; charset=utf-8');
   if(file)assert.equal(Number(r.headers.get('content-length')),Buffer.byteLength(calendar(expected)));
   if(file)assert.equal(r.headers.get('content-disposition'),'attachment; filename="SHOWDOWN-Melbourne.ics"');
   if(method==='HEAD')assert.equal(body,'');
   else if(file){
    const stable=s=>s.replace(/^DTSTAMP:\d{8}T\d{6}Z/m,'DTSTAMP');
    assert.equal(stable(body),stable(calendar(expected)));
   }else assert.deepEqual(JSON.parse(body),expected);
  }
 }
}
const origin='https://showdownaus.com';
const sim=new Miniflare(convertV4MiniflareOptions({workers:[{name:"showdown",modules:true, script,compatibilityDate:'2026-01-01',d1Databases:postgres?[]:['BACKSTAGE'],
 bindings:{...(postgres?{SHOWDOWN_BACKSTAGE_KEY:postgres.key}:{}),RESEND_API_KEY:'re_offline',SUPABASE_URL:'https://tnagrhznsoieoqozeycw.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_dummy'},
 outboundService:async req=>{
  const u=new URL(req.url);
  if(postgres&&u.host==='tnagrhznsoieoqozeycw.supabase.co'&&['/rest/v1/rpc/showdown_backstage_v1','/rest/v1/rpc/showdown_backstage_receipt_v1'].includes(u.pathname)){
   if(fault==='invalid-publication')return Response.json([{results:[null]}]);
   return postgres.process(req);
  }
  if(u.host==='tnagrhznsoieoqozeycw.supabase.co'&&u.pathname==='/rest/v1/showdown_events'){
   if(fault==='event-duplicate')return Response.json(Array(2).fill({slug:'melbourne-2027'}));
   if(fault==='event-partial')return Response.json([],{status:206});
   if(fault==='event-outage')return Response.json({},{status:503});
   if(fault==='event-html')return new Response('[]',{headers:{'content-type':'text/html'}});
   if(u.searchParams.get('select')==='slug')return Response.json(listed?[{slug:melbourne.slug}]:[]);
   assert.equal(u.searchParams.get('select'),Object.keys(melbourne).join(','));
   return Response.json(listed?[{...currentEvent,private_note:'fixture only'}]:[]);
  }
  if(u.host==='api.resend.com'&&u.pathname==='/emails'){
   const body=await req.json();sent={to:body.to[0],code:body.text.match(/\b\d{8}\b/)[0]};return Response.json({id:'mock'});
  }
  throw Error('unknown endpoint');
 }}]}));
try {
 if(!postgres){
 const db=await sim.getD1Database('BACKSTAGE');
 const sql=await readFile('backstage/schema.sql','utf8');
 const statements=sql.replace(/^--.*$/gm,'').trim().split(/;\s*(?=CREATE)/);
 for(const stmt of statements)await db.prepare(stmt).run();
 console.log('Local D1 schema OK',statements.length);
 }
 async function get(path='/api/lineup'){const r=await sim.dispatchFetch(origin+path);assert.equal(r.status,200);return await r.json()}
 async function post(action,b={},cookie='',status=200){
  const r=await sim.dispatchFetch(origin+'/api/backstage',{method:'POST',headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({...b,action})});
  const body=await r.json();assert.equal(r.status,status,action+' '+r.status+' '+(body.error||''));
  return {...body,cookie:r.headers.get('set-cookie')?.split(';')[0]};
 }
 await checkEventRoutes();
 currentEvent={...melbourne,venue:'Fixture Hall',starts_at:'2027-01-23T07:00:00Z',ends_at:'2027-01-23T16:30:00Z'};
 await checkEventRoutes();
 currentEvent=melbourne;
 assert.equal((await get()).artists.length,25);
 assert.equal((await posterResponse('initial')).artists.length,25);
 await post('load',{},'',401);
 const accounts={};
 for(const [owner,aliases] of Object.entries(aliasesByOwner)){
  for(const email of aliases){
   sent=null;
   const token=await post('login',{email});
   assert.ok(sent?.to===email.toLowerCase());
   const session=await post('verify',{code:sent.code},token.cookie);
   assert.equal(session.actor,owner);assert.equal(session.ok,true);
   accounts[owner]=session.cookie;
   await post('verify',{code:sent.code},token.cookie,401);
   const s=await post('load',{},session.cookie);
   assert.equal(s.actor,owner);assert.equal(s.draft.artists.length,25);
  }
  console.log('Worker auth',owner,aliases.length,'aliases OK');
 }
 const {Dene,Joel}=accounts;
 await post('sessionStatus',{},'',401);
 for(const [actor,cookie] of Object.entries(accounts)){
  const status=await post('sessionStatus',{},cookie);
  assert.deepEqual(status,{actor,cookie:undefined});
 }
 assert.equal((await post('sessionStatus',{expectedOwner:'Dene'},Joel,409)).code,'OWNER_CHANGED');
 const initial=await post('load',{},Dene);
 const artist=initial.draft.artists[0].id;
 const invite=await post('invite',{artist,version:0},Dene);
 const token=invite.secret;
 assert.equal((await post('artistReceipt',{token})).received,false);
 const reply=await post('artistRead',{token});
 await post('artistSubmit',{token,profile:{...reply.profile,city:'Melbourne'},approve:true});
 assert.equal((await post('artistReceipt',{token})).received,true);
 await post('artistRead',{token},'',403);
 const approved=await post('accept',{artist,version:2},Joel);
 assert.equal((await post('artistReceipt',{token})).received,true);
 const draft=approved.draft;
 draft.artists.forEach((a,i)=>{a.round=1+Math.floor(i/5);a.notes='PRIVATE';});
 draft.artists=arrange(draft).artists;
 await post('save',{draft,version:3},Dene);await post('save',{draft,version:3},Joel,409);
 for(const [i,stage] of ['lineup','rounds','times','hidden'].entries()){
  await post('publish',{stage,version:4+i},Joel);
  const view=await get();assert.equal(view.stage,stage);assert.doesNotMatch(JSON.stringify(view),/PRIVATE|Melbourne/);
 }
 assert.equal((await posterResponse('hidden')).published,false);
 await checkEventRoutes();
 listed=false;
 await posterResponse('bothHidden');
 await checkEventRoutes();
 listed=true;
 const snap=await post('load',{},Joel);
 assert.equal(snap.history.length,8);
 assert.equal((await post('past',{revision:initialRevision+3},Dene)).stage,'times');
 assert.equal((await post('past',{revision:initialRevision},Joel)).artists.length,25);
 await post('publish',{stage:'rounds',releasedRounds:[1,3],version:8},Dene);
 const partial=await get();
 assert.deepEqual(partial.releasedRounds,[1,3]);
 assert.equal(partial.artists.filter(dj=>dj.round).length,10);
 assert.ok(partial.artists.every(dj=>!('start' in dj)));
 await post('publish',{stage:'lineup',version:9},Dene);
 const before=await get(), poster=await posterResponse('republished');
 assert.equal(before.revision,poster.revision);
 for(fault of ['event-duplicate','event-partial','event-outage','event-html',...(postgres?['invalid-publication']:[])]){
  await checkEventRoutes(fault!=='invalid-publication');
  if(fault==='event-outage')await posterResponse('failed');
  for(const path of ['/api/lineup','/lineup.json','/api/portrait']){
   const r=await sim.dispatchFetch(origin+path);
   assert.equal(r.status,503,fault+' '+path);
   assert.match(r.headers.get('cache-control'),/no-store/);
   assert.deepEqual(await r.json(),{error:'Service unavailable. Refresh to check before trying again.'});
  }
 }
 fault=undefined;
 listed=false;
 await checkEventRoutes();
 const hidden=await get(), empty=await posterResponse('withdrawn');
 assert.equal(hidden.eventWithdrawn,true);
 assert.equal(hidden.revision,before.revision);
 assert.deepEqual(hidden.artists,[]);
 assert.equal(empty.published,false);
 assert.equal(empty.revision,hidden.revision);
 assert.deepEqual(empty.artists,[]);
 listed=true;
 assert.deepEqual(await get(),before);
 assert.deepEqual(await posterResponse('restored'),poster);
 await checkEventRoutes();
 console.log('PASS directions, ticket, event and calendar GET/HEAD, correction, hidden roster, outage, withdrawal and recovery');
 if(process.argv.includes('--homepage')){
  // Replay only intercepted public HTTP snapshots, never admin responses or cookies.
  compiled.tickets=ticketResponses;
  compiled.directions=directionResponses;
  const run=spawnSync(process.env.PYTHON || 'python',['-u','scripts/listing-browser.py','--compiled'],{
   input:JSON.stringify(compiled),stdio:['pipe','inherit','inherit'],timeout:240000
  });
  if(run.error)throw run.error;
  assert.equal(run.status,0,'Homepage rehearsal failed');
 }
 for(const [name,snapshot] of Object.entries(compiled)){
   if(name==='tickets'||name==='directions')continue;
  const withdrawn=['withdrawn','bothHidden'].includes(name);
  assert.equal(snapshot.headers['x-showdown-event-withdrawn'],withdrawn?'true':undefined,name);
 }
 console.log('PASS invalid upstream responses, withdrawal and same-revision restoration on compiled Pages');
 const desk=await post('load',{},Joel),working=desk.draft,selected=working.artists[0];
 const upload=await post('upload',{jpeg:Buffer.from([255,216,255,9,255,217]).toString('base64')},Joel);
 Object.assign(selected,{bio:'Synthetic selected card',photo:upload.id,credit:'Synthetic credit',photoOK:true,profileOK:true});
 working.artists[1].bio='PRIVATE unselected';working.notice='PRIVATE announcement';
 const saved=await post('save',{version:desk.version,draft:working},Joel);
 await post('publishProfiles',{version:desk.version,artists:[selected.id]},Dene,409);
 const updated=await post('publishProfiles',{version:saved.version,artists:[selected.id]},Dene);
 assert.deepEqual(updated.draft,saved.draft);
 const selectedLive=await get();
 assert.equal(selectedLive.revision,before.revision+1);
 assert.equal(selectedLive.stage,before.stage);assert.equal(selectedLive.notice,before.notice);
 assert.deepEqual(selectedLive.artists.filter(x=>x.id!==selected.id),before.artists.filter(x=>x.id!==selected.id));
 const card=selectedLive.artists.find(x=>x.id===selected.id);
 assert.equal(card.bio,selected.bio);assert.ok(!Object.hasOwn(card,'round')&&!Object.hasOwn(card,'start'));
 const image=await sim.dispatchFetch(origin+'/api/portrait?id='+upload.id);
 assert.equal(image.status,200);assert.deepEqual(Buffer.from(await image.arrayBuffer()),Buffer.from([255,216,255,9,255,217]));
 console.log('PASS selected profile-only release, unchanged other cards/draft, stale version and portrait through compiled Pages');
 await post('logout',{},Dene);await post('load',{},Dene,401);
 console.log('Local Pages and '+(postgres?'PostgreSQL':'D1')+' passed. Mail and event lookup mocked.');
}finally{await sim.dispose();await postgres?.close()}

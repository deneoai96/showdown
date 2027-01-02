import {generateRegistrationOptions,generateAuthenticationOptions,verifyRegistrationResponse,verifyAuthenticationResponse} from '@simplewebauthn/server';
import {statement as ps,storageFor} from './storage.js';
import {parsePublication} from './publication.js';
import {owners} from './owners.js';
import {signInEmail} from './sign-in-email.js';
import {seed,ids,initialTime,initialRevision} from './seed.js';
import {profile,sanitise,release,Invalid,media,artistReplyPlan,profileReleasePlan} from '../public/admin/model.js';
const site='https://showdownaus.com',project='https://tnagrhznsoieoqozeycw.supabase.co';
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'};
const hex=arr=>Array.from(arr,n=>n.toString(16).padStart(2,'0')).join('');
const nonce=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
const sha=async text=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))));
const ok=(body,status=200,extra={})=>Response.json(body,{status,headers:{...headers,...extra}});
function abort(status,msg,code){throw ok({error:msg,...(code?{code}:{})},status)}
const cookie=(key,v,age)=>'__Host-sd-'+key+'='+v+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age='+age;
const cookieValue=(r,key)=>(r.headers.get('Cookie')||'').split(/; */).find(x=>x.startsWith('__Host-sd-'+key+'='))?.split('=')[1]||'';
const hashOk=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
async function read(r){
 if(r.headers.get('content-type')?.split(';')[0]!=='application/json'||!r.body)abort(415,'JSON required.');
 const reader=r.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let size=0,str='';
 try{
  while(true){
   const {value,done}=await reader.read();if(done)break;
   size+=value.length;if(size>340000){await reader.cancel();abort(413,'File too large.')}
   str+=decoder.decode(value,{stream:true});
  }
  const value=JSON.parse(str+decoder.decode());
  if(!value||typeof value.action!=='string')abort(400,'Invalid action.');return value;
 }catch(e){if(e instanceof Response)throw e;abort(400,'Check request.')}
}
export async function initialise(db){
 const d=sanitise(seed());
 await ps(db,'initialise',JSON.stringify(d),initialRevision,JSON.stringify(release(d,'lineup',initialRevision,initialTime)),'System',Date.now(),'Initial roster',nonce()).run();
}
async function limit(db,key,max,seconds){
 const now=Date.now(),period=seconds*1000;
 const row=await ps(db,'limit',key+'/'+Math.floor(now/period),now+period).first();
 if(row.count>max)abort(429,'Too many attempts. Please wait and retry.');
}
async function start(db,r,b,send){
 const email=String(b.email||'').trim().toLowerCase(),owner=owners.get(await sha(email));
 const now=Date.now(),token=nonce(),id=await sha(token);
 await limit(db,'request/'+await sha(r.headers.get('CF-Connecting-IP')||'local'),15,900);
 const response=()=>ok({ok:true},200,{'Set-Cookie':cookie('challenge',token,600)});
 if(!owner)return response();
 await limit(db,'owner/'+owner,5,900);
 const code=String(10000000+Math.floor(crypto.getRandomValues(new Uint32Array(1))[0]*90000000/4294967296));
 await db.batch([
  ps(db,'cleanupCodes',now-600000),
  ps(db,'cleanupSessions',now),
  ps(db,'cleanupLimits',now),
  ps(db,'cleanupInvites',now),
  ps(db,'issue',id,owner,await sha(token+'/'+code),now)
 ]);
 await send(email,code,id);return response();
}

const rp='showdownaus.com';
const bytes64=bytes=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const from64=s=>Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
const duration=b=>b.trust===true?2592000:28800;
function device(r){
 const ua=r.headers.get('user-agent')||'';
 const os=['iPhone','iPad','Android','Windows','Macintosh','Linux'].find(v=>ua.includes(v))||'Device';
 const browser=/Edg/.test(ua)?'Edge':/Chrome|CriOS/.test(ua)?'Chrome':/Firefox|FxiOS/.test(ua)?'Firefox':/Safari/.test(ua)?'Safari':'Browser';
 return browser+' · '+os;
}
async function access(env,p){
 if(!env?.SHOWDOWN_BACKSTAGE_KEY||env.SUPABASE_URL?.replace(/\/$/,'')!==project)abort(503,'Use an email code to sign in here.');
 const res=await fetch(project+'/rest/v1/rpc/showdown_access_v1',{
  method:'POST',redirect:'manual',signal:AbortSignal.timeout(7500),
  headers:{'Content-Type':'application/json',apikey:env.SUPABASE_PUBLISHABLE_KEY,'x-showdown-backstage':env.SHOWDOWN_BACKSTAGE_KEY},
  body:JSON.stringify({p})
 });
 if(res.status!==200)abort(503,'Account security is unavailable. Try an email code.');
 const data=await res.json();
 if(!data||typeof data!=='object')throw Error();
 if(data.error){
  const errors={fresh:'Sign in with an email code again to change credentials.',duplicate:'That passkey is already registered.',full:'Remove an old passkey first.',challenge:'The passkey request expired. Start again.',session:'Sign in again.'};
  abort(401,errors[data.error]||'Sign-in failed. Check your details or use an email code.');
 }
 return data;
}
async function passwordProof(env,password){
 if(typeof password!=='string'||!password||password.length>256)abort(422,'Enter your password.');
 const enc=new TextEncoder();
 const key=await crypto.subtle.importKey('raw',enc.encode(env.SHOWDOWN_BACKSTAGE_KEY),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return hex(new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode('showdown-password-v1\0'+password.normalize('NFC')))));
}
async function credentials(db,r,b,env,actor,sid){
 const op=b.action,label=device(r),ctx={actor,sid,label};
 if(!actor){
  await limit(db,'access/'+await sha(r.headers.get('CF-Connecting-IP')||'local'),30,900);
 }
 async function signIn(params){
  const token=nonce();
  const result=await access(env,{...params,label,newSid:await sha(token),trust:b.trust===true});
  if(!['Dene','Joel'].includes(result.actor))throw Error();
  return ok({ok:true,actor:result.actor},200,{'Set-Cookie':cookie('session',token,duration(b))});
 }
 if(op==='password'){
  const email=String(b.email||'').trim().toLowerCase();
  const owner=owners.get(await sha(email))||'Unknown';
  await limit(db,'password/'+owner,10,900);
  return signIn({op,actor:owner,proof:await passwordProof(env,b.password)});
 }
 if(op==='setPassword'){
  const candidate=typeof b.password==='string'?b.password.normalize('NFC'):'';
  if([...candidate].length<10||!/[\p{P}\p{S}]/u.test(candidate))abort(422,'Use at least 10 characters including a special character such as !, @ or #.');
  return ok(await access(env,{...ctx,op,proof:await passwordProof(env,b.password)}));
 }
 if(op==='account'||op==='removeKey'||op==='revokeDevice'){
  return ok(await access(env,{...ctx,op,ref:String(b.ref||''),id:String(b.id||'')}));
 }
 const enrolling=op.startsWith('enrol');
 const cookieName=enrolling?'enrol':'assert';
 if(op.endsWith('Begin')){
  const token=nonce();
  let options;
  if(enrolling){
   const info=await access(env,{...ctx,op:'account'});
   if(!info.fresh)abort(403,'Sign in with an email code to add a passkey.');
   options=await generateRegistrationOptions({rpName:'SHOWDOWN Backstage',rpID:rp,userName:actor,
    userID:new TextEncoder().encode('showdown-'+actor),attestationType:'none',timeout:90000,
    authenticatorSelection:{residentKey:'required',userVerification:'required'},
    excludeCredentials:info.keys.map(k=>({id:k.id}))});
  }else options=await generateAuthenticationOptions({rpID:rp,timeout:90000,userVerification:'required'});
  await access(env,{op,...ctx,challenge:options.challenge,ticket:await sha(token)});
  return ok({options},200,{'Set-Cookie':cookie(cookieName,token,180)});
 }
 const token=cookieValue(r,cookieName),response=b.credential;
 if(!hashOk(token)||typeof response?.id!=='string'||!/^[a-zA-Z0-9_-]{1,2048}$/.test(response.id))abort(400,'Restart passkey sign-in.');
 const id=response.id;
 const info=await access(env,{...ctx,op:enrolling?'enrolRead':'assertRead',id,ticket:await sha(token)});
 const expected={response,expectedChallenge:info.challenge,expectedOrigin:site,expectedRPID:rp,requireUserVerification:true};
 try{
  if(enrolling){
   const result=await verifyRegistrationResponse(expected);
   if(!result.verified)throw Error();
   const key=result.registrationInfo.credential;
   if(key.id!==id)throw Error();
   return ok(await access(env,{...ctx,op:'enrolFinish',id,pub:bytes64(key.publicKey),counter:key.counter}));
  }
  const result=await verifyAuthenticationResponse({...expected,credential:{id,publicKey:from64(info.pub),counter:info.counter}});
  if(!result.verified)throw Error();
  return await signIn({op:'assertFinish',id,pub:info.pub,previous:info.counter,counter:result.authenticationInfo.newCounter});
 }catch(e){if(e instanceof Response)throw e;abort(401,'Could not verify the passkey. Try again or use an email code.')}
}

async function verify(db,r,b,env){
 const token=cookieValue(r,'challenge'),code=String(b.code);
 if(!hashOk(token)||!/^\d{8}$/.test(code))abort(401,'Check the code and request a new one if needed.');
 const id=await sha(token),proof=await sha(token+'/'+code),session=nonce(),now=Date.now();
 const result=await db.batch([
  ps(db,'attempt',id),
  ps(db,'redeem',await sha(session),now+duration(b)*1000,id,proof,now-600000),
  ps(db,'clearCode',id,proof)
 ]);
 if(!result[1].results.length)abort(401,'This code is incorrect, expired or already used.');
 // Bind the acknowledgement to the owner that redeemed this challenge,
 // not to whatever session cookie a different browser tab may install later.
 const actor=result[1].results[0].actor;
 if(!['Dene','Joel'].includes(actor))abort(503,'Could not confirm sign-in. Check the connection.');
 if(env?.SHOWDOWN_BACKSTAGE_KEY){
  // Email access must remain available during an account-service outage.
  try{await access(env,{op:'email',sid:await sha(session),actor,label:device(r)})}catch{}
 }
 return ok({ok:true,actor},200,{'Set-Cookie':cookie('session',session,duration(b))});
}
async function snapshot(db,actor){
 const [s,h,i]=await db.batch([ps(db,'desk'),
  ps(db,'history'),
  ps(db,'invites',Date.now())]);
 const row=s.results[0];
 return {actor,initialRevision,version:row.version,draft:JSON.parse(row.draft),published:JSON.parse(row.published),history:h.results,
  invites:i.results.map(x=>({artist:x.artist,expires:x.expires,changed:JSON.stringify(profile(JSON.parse(row.draft).artists.find(a=>a.id===x.artist)))!==x.baseline,suggestion:x.suggestion?JSON.parse(x.suggestion):null,
   ...(x.suggestion?{baseline:profile(JSON.parse(x.baseline))}:{})}))};
}
async function picture(db,b,owner){
 if(typeof b.jpeg!=='string'||b.jpeg.length>300400||!/^\/9j\/[a-zA-Z0-9+/]+=*$/.test(b.jpeg))abort(400,'Choose a JPEG portrait.');
 let binary;try{binary=atob(b.jpeg)}catch{abort(400,'Invalid JPEG.')}
 if(binary.length>220000||!binary.endsWith('\xff\xd9'))abort(400,'Choose a smaller JPEG.');
 const id=await sha(b.jpeg);
 await ps(db,'savePhoto',id,b.jpeg,Date.now(),owner).run();
 return ok({id});
}
async function readPhoto(db,id){
 const row=await ps(db,'photo',id).first();
 if(!row)abort(404,'Portrait unavailable.');
 return row.jpeg;
}
async function publicResponse(db,url,listed){
 const row=await ps(db,'publication').first();
 const pub=row?parsePublication(row.published):release(seed(),'lineup',initialRevision,initialTime);
 if(url.pathname==='/lineup.json'){
  // Keep the original poster JSON stable. A published event with a hidden
  // lineup must keep its tickets, unlike withdrawal of the whole listing.
  const eventVisible=await listed();
  const visible=eventVisible&&pub.stage!=='hidden';
  const artists=visible?ids.map(id=>{
   const a=pub.artists.find(dj=>dj.id===id);
   return {id,display_name:a.name,...(a.instagram?{instagram_url:a.instagram}:{}),...(a.soundcloud?{soundcloud_url:a.soundcloud}:{})};
  }):[];
  return ok({schema_version:1,slug:pub.event,revision:pub.revision,published:visible,artists},200,
   eventVisible?{}:{'X-Showdown-Event-Withdrawn':'true'});
 }
 if(!await listed())return url.pathname==='/api/lineup'?ok({...release(seed(),'hidden',pub.revision,Date.parse(pub.publishedAt)),eventWithdrawn:true}):ok({},404);
 if(url.pathname==='/api/lineup')return ok(pub);
 const id=url.searchParams.get('id');
 if(!hashOk(id)||!pub.artists.some(a=>a.photo===media(id)))abort(404,'Portrait unavailable.');
 const bytes=Uint8Array.from(atob(await readPhoto(db,id)),ch=>ch.charCodeAt(0));
 return new Response(bytes,{headers:{...headers,'Content-Type':'image/jpeg','Content-Security-Policy':"default-src 'none'"}})
}
async function artistAction(db,b,r){
 await limit(db,'artist/'+await sha(r.headers.get('CF-Connecting-IP')||'local'),40,900);
 if(!hashOk(b.token))abort(403,'Link invalid.');
 const hash=await sha(b.token),now=Date.now();
 if(b.action==='artistReceipt'){
  const receipt=await ps(db,'receipt',hash,now).first();
  return ok({received:receipt?.received===true||receipt?.received===1});
 }
 const inv=await ps(db,'review',hash,now).first();
 if(!inv)abort(403,'This private link has expired, was replaced or has already been used.');
 const a=JSON.parse(inv.baseline);
 if(b.action==='artistRead')return ok({profile:profile(a),jpeg:a.photo?await readPhoto(db,a.photo):''});
 if(b.action==='artistSubmit'){
  if(!b.profile||b.approve!==true)abort(400,'Confirm the preview first.');
  const p=profile(b.profile);
  if(p.photo&&p.photo!==a.photo)abort(400,'Unrecognised image.');
  if(b.jpeg){
   const saved=await (await picture(db,b,inv.artist)).json();p.photo=saved.id;
  }
  const result=await ps(db,'submit',JSON.stringify(p),hash,Date.now()).first();
  if(!result)abort(409,'That request has already closed.');return ok({ok:true});
 }
 abort(400,'Unknown action.');
}

function checkedPlans(items){
 const limits={rounds:20,size:50,minutes:180,gap:60,window:1440};
 const keys=['region','city','venue','date','start','notes','done',...Object.keys(limits)];
 if(!Array.isArray(items)||items.length>50)abort(422,'Use up to 50 event plans.');
 for(const p of items){
  if(!p||typeof p!=='object'||Object.keys(p).some(k=>!keys.includes(k))||
   !['ACT','NSW','NT','QLD','SA','TAS','VIC','WA'].includes(p.region)||
   !['city','venue','notes','date','start'].every(k=>typeof p[k]==='string'&&p[k].length<=500)||!p.city.trim()||
   !/^\d{4}-\d\d-\d\d$/.test(p.date)||!Number.isFinite(Date.parse(p.date))||new Date(p.date).toISOString().slice(0,10)!==p.date||
   !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(p.start)||
   !Object.entries(limits).every(([k,max])=>Number.isInteger(p[k])&&p[k]>=(k==='gap'?0:1)&&p[k]<=max)||
   !Array.isArray(p.done)||p.done.length!==6||p.done.some(x=>typeof x!=='boolean'))abort(422,'Check the event details and competition format.');
 }
 return items;
}
async function sharedPlans(env,hash,actor,b){
 const save=b.action==='savePlans';
 if(!env?.SHOWDOWN_BACKSTAGE_KEY||env.SUPABASE_URL?.replace(/\/$/,'')!==project)abort(503,'Shared plans are unavailable here.');
 if(b.expectedOwner!==actor)abort(409,'Reopen the planner after signing in.');
 if(save&&(!Number.isSafeInteger(b.version)||b.version<0))abort(422,'Reload plans before saving.');
 const payload=save?checkedPlans(b.items):null;
 const res=await fetch(project+'/rest/v1/rpc/showdown_planner_v1',{
  method:'POST',redirect:'manual',signal:AbortSignal.timeout(7500),
  headers:{'Content-Type':'application/json',apikey:env.SUPABASE_PUBLISHABLE_KEY,'x-showdown-backstage':env.SHOWDOWN_BACKSTAGE_KEY},
  body:JSON.stringify({sid:hash,owner_name:actor,expected:save?b.version:null,payload})
 });
 if(res.status!==200)abort(503,'Could not confirm shared plans. Refresh before retrying.');
 const data=await res.json();
 if(data?.conflict===true)abort(409,'Someone saved a newer version. Export your edits, then reload the shared plans.');
 if(!Number.isSafeInteger(data?.version)||data.version<0||(save&&data.version!==b.version+1))throw Error();
 return ok({version:data.version,items:checkedPlans(data.items),actor:data.actor,changed:data.changed});
}

async function admin(db,r,b,send,env){
 if(b.action==='login')return start(db,r,b,send);
 if(b.action==='verify')return verify(db,r,b,env);
 if(['password','assertBegin','assertFinish'].includes(b.action))return credentials(db,r,b,env);
 if(b.action==='artistRead'||b.action==='artistSubmit'||b.action==='artistReceipt')return artistAction(db,b,r);
 const sess=cookieValue(r,'session'),hash=await sha(sess);
 const actor=hashOk(sess)&&(await ps(db,'session',hash,Date.now()).first())?.actor;
 if(!actor)abort(401,'Sign in to open Backstage.');
 // This is a stale-tab guard, not authentication: only the session determines
 // the actor. Keep older clients compatible when they do not send the hint.
 if(Object.hasOwn(b,'expectedOwner')&&b.expectedOwner!==actor)
  abort(409,'This tab belongs to a different owner. Sign in as the original owner or explicitly reload the saved draft.','OWNER_CHANGED');
 if(['account','setPassword','revokeDevice','removeKey','enrolBegin','enrolFinish'].includes(b.action)){
  if(b.expectedOwner!==actor)abort(409,'Refresh Backstage to confirm the current account.');
  return credentials(db,r,b,env,actor,hash);
 }
 if(b.action==='loadPlans'||b.action==='savePlans')return sharedPlans(env,hash,actor,b);
 if(b.action==='sessionStatus')return ok({actor});
 if(b.action==='logout'){await ps(db,'logout',hash).run();return ok({ok:true},200,{'Set-Cookie':cookie('session','',0)})}
 await initialise(db);
 if(b.action==='load')return ok(await snapshot(db,actor));
 if(b.action==='upload')return picture(db,b,actor);
 if(b.action==='photo')return ok({jpeg:await readPhoto(db,String(b.id))});
 if(b.action==='past'){
  if(b.revision===initialRevision)return ok(release(seed(),'lineup',initialRevision,initialTime));
  const past=await ps(db,'past',Number(b.revision)||0).first();
  if(!past)abort(404,'No such release.');return ok(JSON.parse(past.snapshot));
 }
 const row=await ps(db,'desk').first();
 const stale=()=>abort(409,'Someone else made a change. Keep a copy of your edits, then reload the current version.');
 if(row.version!==b.version)stale();
 let d=JSON.parse(row.draft),pub=JSON.parse(row.published),action='',extra=[],secret;
 const mutation=nonce(),a=d.artists.find(a=>a.id===b.artist);
 if(b.action==='save'){
  const next=sanitise(b.draft);
  if(!next.artists.every(x=>d.artists.some(y=>y.id===x.id)))abort(400,'Roster identity changed.');
  for(const x of next.artists)if(x.photo&&x.photo!==d.artists.find(y=>x.id===y.id).photo)await readPhoto(db,x.photo);
  const updated=next.artists.filter(x=>JSON.stringify(x)!==JSON.stringify(d.artists.find(y=>y.id===x.id)));
  action='Saved draft'+(updated.length===1?' · '+updated[0].name:updated.length?' · '+updated.length+' artist changes':'');
  d=next;
 }else if(b.action==='publish'){
  if(!['hidden','lineup','rounds','times'].includes(b.stage))abort(400,'Select a release type.');
  pub=release(d,b.stage,row.revision+1,Date.now(),b.releasedRounds);
  action=b.stage==='hidden'?'Withdrew lineup':'Published '+b.stage+(pub.releasedRounds?' · '+pub.releasedRounds.join(', '):'');
 }else if(b.action==='publishProfiles'){
  if(Object.hasOwn(b,'stage')||Object.hasOwn(b,'releasedRounds'))abort(422,'Profile-only updates do not change public visibility or schedule.');
  const plan=profileReleasePlan(d,parsePublication(row.published));
  pub=plan.apply(b.artists,row.revision+1);
  // Verify the complete projection and newly selected portrait references,
  // before the version-checked write. No media or draft mutations occur.
  parsePublication(JSON.stringify(pub));
  const photos=[...new Set(pub.artists.filter(x=>b.artists.includes(x.id)&&x.photo).map(x=>x.photo.split('=')[1]))];
  for(let i=0;i<photos.length;i+=4)await Promise.all(photos.slice(i,i+4).map(id=>readPhoto(db,id)));
  action='Published profiles · '+(b.artists.length===1?pub.artists.find(x=>x.id===b.artists[0]).name:b.artists.length+' artists');
 }else if(a&&b.action==='invite'){
  if(await ps(db,'pending',a.id).first())abort(409,'Review the pending artist reply first.');
  secret=nonce();action='Created review link · '+a.name;
  extra.push(ps(db,'invite',await sha(secret),a.id,Date.now()+604800000,Date.now(),JSON.stringify(profile(a)),mutation));
 }else if(a&&['accept','revoke'].includes(b.action)){
  const inv=await ps(db,'suggestion',a.id,Date.now()).first();
  if(!inv)abort(409,'This link has already closed.');
  if(b.action==='accept'){
   if(!inv.suggestion)abort(400,'No details received.');
   // An older client may still send acceptChanged. Never treat that blanket
   // acknowledgement as choices for conflicting fields.
   if(inv.baseline!==JSON.stringify(profile(a))&&!Object.hasOwn(b,'replyChoices'))
    abort(422,'The artist replied to an older profile. Reload Backstage and review the field-by-field comparison.');
   const merged=artistReplyPlan(JSON.parse(inv.baseline),a,JSON.parse(inv.suggestion)).apply(b.replyChoices);
   if(merged.photo&&merged.photo!==a.photo){
    const jpeg=await readPhoto(db,merged.photo);
    if(typeof jpeg!=='string'||await sha(jpeg)!==merged.photo)
     abort(422,'The replacement portrait could not be verified. Keep the saved portrait or retry after checking the image.');
   }
   Object.assign(a,merged);
   d=sanitise(d);
  }
  action=(b.action==='accept'?'Applied suggestion':'Closed review link')+' · '+a.name;
  extra.push(ps(db,'close',a.id,mutation));
 }else abort(400,'Unknown action.');
 const writes=await db.batch([ps(db,'change',
  JSON.stringify(d),pub.revision,JSON.stringify(pub),actor,Date.now(),action,mutation,b.version),...extra]);
 if(!writes[0].results.length)stale();
 return ok({...await snapshot(db,actor),...(secret?{secret}:{})});
}
export async function handle(request,db,{send,listed,origin=site,env}){
 try{
  const u=new URL(request.url),path=u.pathname;
  if(!db)abort(503,'Backstage storage has not been connected.');
  if(path==='/api/lineup'||path==='/api/portrait'||path==='/lineup.json'){
   if(request.method!=='GET')abort(405,'Read only.');
   return await publicResponse(db,u,listed);
  }
  if(path!=='/api/backstage'||u.origin!==origin||request.headers.get('Origin')!==origin)abort(403,'Use the official SHOWDOWN website.');
  if(request.method!=='POST')abort(405,'POST required.');
  return await admin(db,request,await read(request),send,env);
 }catch(e){
  if(e instanceof Response)return e;
  if(e instanceof Invalid)return ok({error:e.message},422);
  return ok({error:'Service unavailable. Refresh to check before trying again.'},503);
 }
}
export function pages({request,env}){
 return handle(request,storageFor(env),{env,
  async listed(){
   if(env.SUPABASE_URL?.replace(/\/$/,'')!==project||!env.SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_'))throw Error();
   const res=await fetch(project+'/rest/v1/showdown_events?select=slug&slug=eq.melbourne-2027&published=eq.true',
    {headers:{apikey:env.SUPABASE_PUBLISHABLE_KEY},redirect:'manual',signal:AbortSignal.timeout(6000)});
   // An empty successful query is the only confirmation of an unpublished listing.
   // Never turn partial or malformed upstream data into a withdrawal.
   if(res.status!==200||res.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')throw Error();
   const rows=await res.json();
   if(!Array.isArray(rows)||rows.length>1)throw Error();
   if(rows.length===0)return false;
   if(rows[0]?.slug!=='melbourne-2027')throw Error();
   return true;
  },
  async send(email,code,id){
   if(!env.RESEND_API_KEY?.startsWith('re_'))throw Error();
   const response=await fetch('https://api.resend.com/emails',{method:'POST',signal:AbortSignal.timeout(8000),redirect:'manual',
    headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'backstage/'+id},
    body:JSON.stringify({from:'SHOWDOWN <admin@showdownaus.com>',to:[email],...signInEmail(code)})});
   if(!response.ok||!(await response.json())?.id)throw Error();
  }
 });
}

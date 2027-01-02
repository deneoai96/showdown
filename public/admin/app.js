import {planRestore,planProfileRestore,restoreReviewBlocks} from './restore.js';
import {planRound,planFit} from './round-plan.js';
import {linkReview,profileReview,withheldProfiles,verifyPublicFeeds,verifyPublicGuide,verifyPublicPortraits,readPublicationReceipt,beginPublicationReceipt,clearPublicationReceipt,probePublicationStorage} from './release-review.js';
import {trackPermissions} from './permissions.js';
import {bulkPlan,bulkRowReview} from './bulk.js';
import {draftPlan,backupDraftPlan} from './recovery.js';
import {sanitise,profile,fields,knobs,clock,stamp,issues,issueDetails,arrange,release,allGroups,artistReplyPlan,profileReleasePlan,profileContent,media} from './model.js';
import {studio} from './studio.js';
const $=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)],root=$('#app'),pop=$('#pop');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const btn=(action,label,cls='',val='',attr='')=>'<button type="button" class="'+cls+'" data-act="'+action+'" data-val="'+esc(val)+'" '+attr+'>'+label+'</button>';
const check=(label,key,on)=>'<label class="check"><input type="checkbox" name="'+key+'" '+(on?'checked':'')+'>'+esc(label)+'</label>';
const input=(label,key,v='',attr='')=>'<label>'+esc(label)+'<input name="'+key+'" value="'+esc(v)+'" '+attr+'></label>';
const select=(key,choices,v,attr='')=>'<select name="'+key+'" '+attr+'>'+Object.entries(choices).map(([k,label])=>'<option value="'+esc(k)+'" '+(String(v)===k?'selected':'')+'>'+esc(label)+'</option>').join('')+'</select>';
const crest='<span class="crest"><img src="/assets/championship.png" alt="SHOWDOWN Championship" width="960" height="960"></span>';
const artwork={};
const labels={name:'Artist name',city:'Home city',genres:'Sounds like',listen:'What to listen for',bio:'Artist bio',instagram:'Instagram profile',soundcloud:'SoundCloud profile',website:'Official website',spotify:'Spotify',credit:'Image credit'};
const options={lineup:'Lineup',rounds:'Rounds',times:'Set times',hidden:'Withdraw'};
const pages={home:'Overview',artists:'Artists',rounds:'Rounds',times:'Set times',publish:'Publish',studio:'Creative studio',history:'Activity'};
const icons=['M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z','M5 21v-3a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v3M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0','M3 3h6v6H3zM3 15h6v6H3zM9 6h4v12H9M13 12h8','M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 6v6l4 2','M12 16V3M6 9l6-6 6 6M4 14v7h16v-7','M3 4h18v16H3zM3 17l6-6 5 5 3-3 4 4M16 8h1','M3 12h4l3-8 4 16 3-8h4'];
const rehearsal=location.hostname==='127.0.0.1';
const review=new URLSearchParams(location.hash.slice(1)).get('review');
if(review)history.replaceState(null,'',location.pathname);
let state,d,page='home',dirty=false,stage='lineup',current='',picture='',timer,editing=false,filter='',ownerQueue='',search='',activitySearch='',activityKind='',busy=false,restoreTarget=null,linkValue='';
let groups=[...allGroups];
let releaseApproval=null,replyReview=null,profileSelection=null;
let replyChecking=false,replyApplying=false,pendingReply=null;
let pendingPublication=null,publicationSending=false,publicationStorageBlocked=false;
const selection=()=>stage==='rounds'?groups:undefined;
const stageTitle=p=>p.releasedRounds?'Rounds '+p.releasedRounds.join(', '):p.stage==='hidden'?'Hidden':options[p.stage];
// Portraits are private owner reads. Bound their concurrency and share an
// in-flight request across consumers of the same ID in this owner session.
const cache=new Map();
let portraitJobs=new Map(),portraitRunning=0;
const portraitLimit=4,portraitCacheLimit=64;
function rememberPortrait(id,jpeg){
 cache.delete(id);cache.set(id,jpeg);
 while(cache.size>portraitCacheLimit)cache.delete(cache.keys().next().value);
}
function resetPortraitReads(){
 const previous=portraitJobs;portraitJobs=new Map();cache.clear();
 for(const job of previous.values()){
  if(job.controller)job.controller.abort();
  else job.reject(Error('Portrait read cancelled.'));
 }
}
function portraitWanted(job){
 return job.scope===portraitJobs&&state?.actor===job.actor&&[...job.wanted].some(active=>active());
}
function drainPortraitReads(){
 for(const job of portraitJobs.values()){
  if(job.controller)continue;
  if(!portraitWanted(job)){
   portraitJobs.delete(job.id);job.reject(Error('Portrait read cancelled.'));continue;
  }
  if(portraitRunning>=portraitLimit)continue;
  job.controller=new AbortController();portraitRunning++;
  void runPortraitRead(job);
 }
}
const jpegHash=async jpeg=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(jpeg))),v=>v.toString(16).padStart(2,'0')).join('');
// IDs name the exact base64 JPEG stored by Backstage, not merely a
// decodable image. Verify before showing, caching or restoring any read.
async function verifyPortrait(id,jpeg){
 if(typeof jpeg!=='string'||jpeg.length>300400||!/^\/9j\/[a-zA-Z0-9+/]+=*$/.test(jpeg))throw Error('Invalid portrait preview.');
 if(await jpegHash(jpeg)!==id)throw Error('Portrait preview could not be verified.');
 const image=new Image();image.src='data:image/jpeg;base64,'+jpeg;await image.decode();
}
async function runPortraitRead(job){
 const timeout=setTimeout(()=>job.controller.abort(),18000);
 try{
  const jpeg=(await api('photo',{id:job.id},false,job.controller.signal))?.jpeg;
  if(!portraitWanted(job))throw Error('Portrait read cancelled.');
  await verifyPortrait(job.id,jpeg);
  if(!portraitWanted(job))throw Error('Portrait read cancelled.');
  rememberPortrait(job.id,jpeg);job.resolve(jpeg);
 }catch(ex){
  if(job.scope===portraitJobs&&(ex.status===401||ex.code==='OWNER_CHANGED'))resetPortraitReads();
  job.reject(ex);
 }finally{
  clearTimeout(timeout);
  if(job.scope.get(job.id)===job)job.scope.delete(job.id);
  portraitRunning--;drainPortraitReads();
 }
}
function readPortrait(id,active){
 if(!state||!active())return Promise.reject(Error('Portrait read cancelled.'));
 const saved=cache.get(id);
 if(saved){rememberPortrait(id,saved);return Promise.resolve(saved)}
 const existing=portraitJobs.get(id);
 if(existing){existing.wanted.add(active);return existing.promise}
 const job={id,actor:state.actor,scope:portraitJobs,wanted:new Set([active]),controller:null};
 job.promise=new Promise((resolve,reject)=>{job.resolve=resolve;job.reject=reject});
 portraitJobs.set(id,job);drainPortraitReads();return job.promise;
}
const when=t=>new Date(t).toLocaleString('en-AU',{timeZone:'Australia/Melbourne',day:'numeric',month:'short',hour:'numeric',minute:'2-digit'});
const notice=(s,error=false)=>{
 clearTimeout(timer);const n=pop.open?$('#modalmsg'):$('#alert');if(!n)return;
 n.textContent=s;n.className=error?'error warn':'';timer=setTimeout(()=>{n.textContent=''},error?10500:4300);
};
const err=e=>notice(e.message||'Please try again.',true);
async function api(action,fields={},allowOwnerChange=false,signal=AbortSignal.timeout(18000)){
 const response=await fetch('/api/backstage',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...fields,...(state&&!allowOwnerChange?{expectedOwner:state.actor}:{})}),cache:'no-store',signal});
 const parsed=await response.json().catch(()=>null);
 const data=parsed&&typeof parsed==='object'&&!Array.isArray(parsed)?parsed:null;
 if(!response.ok||!data||data.error){
  const reported=typeof data?.error==='string'&&!!data.error;
  const e=new Error(reported?data.error:'Backstage is unavailable. Check the connection.');
  e.status=response.status;e.code=data?.code;e.structured=reported;throw e;
 }
 if(rehearsal&&response.headers.has('X-Rehearsal-Code'))data.localCode=response.headers.get('X-Rehearsal-Code');
 return data;
}
function gate(second=false,code='',mode='email',trust=false){
 const password=mode==='password',recover=mode==='recover';
 artwork.subject='';artwork.height=1920;
 state=null;d=null;pendingPublication=null;pendingReply=null;publicationStorageBlocked=false;resetPortraitReads();dirty=false;editing=false;picture='';photoId='';restoreTarget=null;linkValue='';current='';filter='';ownerQueue='';search='';
 root.innerHTML='<div class="gate"><a href="/" class="masthead" aria-label="SHOWDOWN home">'+crest+'</a><form id="access"><div class="access-step"><span>Organiser access</span><span>'+(second?'Verify':password?'Password':'Email')+'</span></div><h1>Backstage</h1><p class="muted">'+(second?'Enter the eight-digit code in the same browser. It expires in ten minutes.':recover?'Verify your email to set or reset your password and manage passkeys.':password?'Use your organiser email and password.':'Use your approved email to receive a sign-in code.')+'</p>'+
 (rehearsal?'<p class="accent">Local rehearsal · no real email or publishing</p>':'')+
 (!second&&!rehearsal?'<div class="buttons"><button type="button" id="emailMode" aria-pressed="'+(!password)+'">Email code</button><button type="button" id="passwordMode" aria-pressed="'+password+'">Password</button></div>':'')+
 (second?input('One-time code','code',code,'inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{8}" maxlength="8" required'):input('Organiser email','email',rehearsal?'dene@example.invalid':'','type="email" autocomplete="username" required'))+
 (password&&!second?input('Password','password','','type="password" autocomplete="current-password" maxlength="256" required'):'')+
 (!rehearsal?'<label class="check"><input type="checkbox" id="trustedDevice" '+(trust?'checked':'')+'>Stay signed in for 30 days on this device</label>':'')+
 '<button class="main full" type="submit">'+(second?'Open Backstage':password?'Sign in':'Send sign-in code')+'</button>'+
 (!second&&!rehearsal?'<button type="button" class="full" id="keyLogin">Sign in with a passkey</button><button type="button" id="recoverAccount" class="full">Set up or reset password</button>':'')+
 (second?btn('gate','Use another address','full'):'<p class="muted">Use an approved inbox. Keep your sign-in code private.</p>')+
 '<div id="signerror" class="warn" role="alert"></div></form></div>';
 if(!second&&!rehearsal){
  const switchTo=m=>{
   const value=$('[name=email]').value,keep=$('#trustedDevice').checked;
   gate(false,'',m,keep);$('[name=email]').value=value;
   $(value&&m==='password'?'[name=password]':'[name=email]').focus();
  };
  $('#passwordMode').onclick=()=>switchTo('password');
  $('#emailMode').onclick=()=>switchTo('email');
  $('#recoverAccount').onclick=()=>switchTo('recover');
  $('#keyLogin').onclick=async()=>{
   const form=$('#access');
   if(form.dataset.pending)return;
   form.dataset.pending='yes';for(const control of form.elements)control.disabled=true;
   try{
    const result=await useKey(false,$('#trustedDevice').checked);
    if(result.ok!==true||!['Dene','Joel'].includes(result.actor))throw Error('Sign in again.');
    await openOwnerWorkspace(false,result.actor);
   }catch(e){if(form.isConnected)$('#signerror').textContent=e.message}
   finally{delete form.dataset.pending;for(const control of form.elements)control.disabled=false}
  };
 }
 $('#access').onsubmit=async e=>{
  e.preventDefault();const form=e.target;
  if(form.dataset.pending)return;
  const fields=Object.fromEntries(new FormData(form));
  form.dataset.pending='yes';for(const control of form.elements)control.disabled=true;
  try{
   const keep=!!$('#trustedDevice')?.checked;
   if(keep&&(second||password))fields.trust=true;
   const r=await api(second?'verify':password?'password':'login',fields);
   if(!second&&!password){
    if(r.ok!==true)requestRecovery();
    else {gate(true,r.localCode||'',mode,keep);$('[name=code]').focus({preventScroll:true})}
   }else {
    if(r.ok!==true||!['Dene','Joel'].includes(r.actor))throw Error('Could not confirm sign-in. Check the connection.');
    // The code is already redeemed. Never leave a consumed code on screen
    // when the subsequent workspace read fails.
    await openOwnerWorkspace(false,r.actor);
    if(recover&&state?.actor===r.actor)await accountPanel();
   }
  }catch(e){
   if(!form.isConnected)return;
   if(password&&!second){$('#signerror').textContent=e.message;return}
   const rejected=e.status===401&&e.structured&&['Check the code and request a new one if needed.','This code is incorrect, expired or already used.'].includes(e.message);
   if(!second){
    if(e.status===429)$('#signerror').textContent='Too many attempts. Please wait and retry.';
    else requestRecovery();
   }else if(!rejected)verifyRecovery('The sign-in response was interrupted. Your code may already have been used.');
   else $('#signerror').textContent=e.message;
  }finally{if(form.isConnected){delete form.dataset.pending;for(const control of form.elements)control.disabled=false}}
 };
}
// A challenge cookie may arrive even if the acknowledgement is interrupted.
// Never retry a mail request or infer an inbox's eligibility from the response.
function requestRecovery(){
 root.innerHTML='<div class="gate"><div id="requestRecovery">'+crest+
  '<h1 id="requestTitle" tabindex="-1">Check your inbox</h1>'+
  '<p role="status">We couldn’t confirm your request. If a new code arrives, enter it in this browser.</p>'+
  '<p class="muted">If the code doesn’t work or no email arrives, wait a moment and start again. Requesting a new code can replace the previous one.</p>'+
  btn('useReceivedCode','Enter received code','main full')+
  btn('restartRequest','Back to sign-in','full')+'</div></div>';
 $('#requestTitle').focus({preventScroll:true});
}
// A consumed OTP is not safe to replay. Check only the browser's current
// session, then let the owner explicitly confirm its identity before loading.
function verifyRecovery(message,actor='',unsigned=false){
 root.innerHTML='<div class="gate"><div id="verifyRecovery" data-actor="'+esc(actor)+'" data-unsigned="'+(unsigned?'yes':'no')+'">'+crest+
  '<h1 id="verifyRecoveryTitle" tabindex="-1">Backstage</h1><p id="verifyRecoveryStatus" role="status">'+esc(message)+'</p>'+
  '<p class="muted">No new sign-in code has been sent.</p>'+
  (actor?btn('continueVerifiedSession','Continue as '+esc(actor),'main full',actor):btn('checkVerifySession','Check current sign-in','main full'))+
  (unsigned?btn('retryExistingCode','Enter code again','full'):'')+
  btn('restartVerify','Start again','full')+'</div></div>';
 $('#verifyRecoveryTitle').focus({preventScroll:true});
}
async function checkVerifySession(){
 const recovery=$('#verifyRecovery');if(!recovery||state||review)return;
 for(const b of recovery.querySelectorAll('button'))b.disabled=true;
 $('#verifyRecoveryStatus').textContent='Checking this browser session without requesting a code.';
 try{
  const next=await api('sessionStatus');
  if(!['Dene','Joel'].includes(next.actor))throw Error('Unrecognised session');
  verifyRecovery('This browser is currently signed in as '+next.actor+'. This does not prove the interrupted verification succeeded. Continue only if this is your account.',next.actor);
 }catch(e){
  if(e.status===401&&e.structured&&e.message==='Sign in to open Backstage.')
   verifyRecovery('No active session was found. If you still have the code, it may be unused. If it has already been used or expired, start again.', '',true);
  else verifyRecovery('Could not check the current sign-in. Wait a little and check again, or start over.');
 }
}
async function continueVerifiedSession(actor){
 const recovery=$('#verifyRecovery');
 if(!recovery||state||review||recovery.dataset.actor!==actor||!['Dene','Joel'].includes(actor))return;
 for(const b of recovery.querySelectorAll('button'))b.disabled=true;
 $('#verifyRecoveryStatus').textContent='Opening the confirmed owner workspace.';
 try{
  // Use the same owner-bound entry path as ordinary sign-in and refresh.
  // An interrupted OTP acknowledgement can follow a reload with a pending
  // publication receipt; restore it before exposing any review controls.
  page='home';await load(false,actor);
  const title=$('#view h1');if(title){title.tabIndex=-1;title.focus({preventScroll:true})}
 }catch(e){
  state=null;d=null;resetPortraitReads();
  verifyRecovery('Could not open the confirmed owner workspace. Check the current sign-in again before continuing.');
 }
}
// Native dialog focus restoration loses the opener when an action temporarily
// disables it. Keep the original control through successive review steps.
let actionTrigger=null,dialogReturn=null;
const dialogHeaderSize=new ResizeObserver(()=>{
 const head=$('#pop .dialog-head');
 if(head)pop.style.setProperty('--dialog-head-height',head.offsetHeight+'px');
});
function modal(title,body){
 if(!pop.open)dialogReturn=actionTrigger?.isConnected&&!pop.contains(actionTrigger)?actionTrigger:document.activeElement;
 dialogHeaderSize.disconnect();
 pop.innerHTML='<div class="dialog-head row mb"><h2 id="dlgtitle" tabindex="-1">'+esc(title)+'</h2>'+btn('close','Close')+'</div><div class="stack tight">'+body+'<p id="modalmsg" role="alert"></p></div>';
 if(!pop.open)pop.showModal();
 const head=$('#pop .dialog-head');
 pop.style.setProperty('--dialog-head-height',head.offsetHeight+'px');
 dialogHeaderSize.observe(head);
 pop.scrollTop=0;$('#dlgtitle').focus({preventScroll:true});
}
// Chromium may consider a checkbox visible underneath sticky chrome on
// short displays. After native focus scrolling, expose its full focus ring.
pop.addEventListener('focusin',e=>{
 const target=e.target;
 requestAnimationFrame(()=>{
  const head=$('#pop .dialog-head');
  if(!pop.open||document.activeElement!==target||!head||head.contains(target))return;
  const top=head.getBoundingClientRect().bottom+8;
  const rect=target.getBoundingClientRect();
  if(rect.top<top)pop.scrollTop+=rect.top-top;
 });
});
function focusWorkspace(){
 const title=$('#view h1')||$('#view h2');
 if(title){title.tabIndex=-1;title.focus({preventScroll:true})}
 else $('nav button.selected')?.focus({preventScroll:true});
}
function heading(title,lead,side=''){
 return '<div class="row"><div><h1>'+esc(title)+'</h1><p class="lead">'+esc(lead)+'</p></div>'+side+'</div>';
}
function saveControls(){
 const live=state.published;
 return (dirty?btn('save','Save draft','main')+btn('discard','Discard'):'<span class="pill">'+(live.stage==='hidden'?'Lineup private':stageTitle(live)+' · v'+live.revision)+'</span>'+btn('refresh','Refresh'));
}
function mark(){
 dirty=true;const el=$('#savebar');if(el)el.innerHTML=saveControls();
}
function update(x){
 // Never replace the working state until a complete snapshot and clone exist.
 checkOwnerSnapshot(x);
 const nextDraft=structuredClone(x.draft);
 if(state&&state.actor!==x.actor)resetPortraitReads();
 if(pendingPublication&&pendingPublication.actor!==x.actor)pendingPublication=null;
 state=x;d=nextDraft;pendingReply=null;dirty=false;editing=false;picture='';delete state.secret;
}
async function load(allowOwnerChange=false,expectedActor=''){
 const next=await api('load',expectedActor?{expectedOwner:expectedActor}:{},allowOwnerChange);
 checkWorkspaceRead(next,allowOwnerChange&&state?.actor!==next.actor?null:state,expectedActor);
 update(next);
 // Only inspect the confirmed owner's marker after the saved workspace loads.
 // Gate/sign-out deliberately do not delete another unresolved receipt.
 if(!pendingPublication)try{pendingPublication=readPublicationReceipt(window.sessionStorage,state.actor)}catch{}
 stage=state.published.stage==='hidden'?'lineup':state.published.stage;groups=[...(state.published.releasedRounds||allGroups)];render();
}
// A partial response is not an empty workspace or an invitation to sign in.
// Validate without normalising or changing the actual returned saved draft.
function checkOwnerSnapshot(x){
 const invalid=()=>{throw Error('Incomplete Backstage workspace.')};
 if(!x||!['Dene','Joel'].includes(x.actor)||!Number.isSafeInteger(x.version)||x.version<0||
    !Number.isSafeInteger(x.initialRevision)||x.initialRevision<0||
    !Array.isArray(x.history)||!x.history.every(h=>h&&typeof h==='object')||
    !Array.isArray(x.invites)||!x.invites.every(i=>i&&typeof i==='object'))invalid();
 const draft=sanitise(x.draft),live=x.published,ids=new Set(draft.artists.map(a=>a.id));
 if(!live||live.schema!==1||live.event!=='melbourne-2027'||!Object.hasOwn(options,live.stage)||
    !Number.isSafeInteger(live.revision)||live.revision<x.initialRevision||
    typeof live.notice!=='string'||typeof live.publishedAt!=='string'||!Number.isFinite(Date.parse(live.publishedAt))||
    !Array.isArray(live.artists)||live.artists.length!==(live.stage==='hidden'?0:ids.size)||
    new Set(live.artists.map(a=>a?.id)).size!==live.artists.length||
    !live.artists.every(a=>a&&ids.has(a.id)&&typeof a.name==='string')||
    !x.invites.every(i=>ids.has(i.artist)))invalid();
 if(live.releasedRounds!==undefined&&(!Array.isArray(live.releasedRounds)||
    live.stage!=='rounds'||!live.releasedRounds.length||
    new Set(live.releasedRounds).size!==live.releasedRounds.length||
    !live.releasedRounds.every(n=>allGroups.includes(n))))invalid();
}
// A normal read must retain the same owner and cannot roll a known saved
// revision backwards or silently alter content under an unchanged version.
// Invites can expire independently of the draft version, so compare only
// the saved draft and publication, not the transient review queue.
function checkWorkspaceRead(next,base,expectedActor=''){
 const invalid=()=>{throw Error('Could not check the saved workspace. Your current view and edits are unchanged. Try again.')};
 if(next&&['Dene','Joel'].includes(next.actor)&&(expectedActor||base?.actor)&&next.actor!==(expectedActor||base.actor))
  throw Object.assign(Error('This tab belongs to a different owner. Sign in as the original owner to resume.'),{code:'OWNER_CHANGED'});
 try{checkOwnerSnapshot(next)}catch{invalid()}
 if(base){
  if(next.initialRevision!==base.initialRevision||next.version<base.version||
     next.published.revision<base.published.revision||
     (next.version===base.version&&(next.published.revision!==base.published.revision||
       !sameDraftValue(next.draft,base.draft)))||
     (next.published.revision===base.published.revision&&!sameDraftValue(next.published,base.published)))invalid();
  // Persisted draft fields may legitimately be cleared to an empty string
  // or false, but should not disappear. Round/time fields alone are optional.
  // Keep compatibility with sparse older snapshots rather than filling them
  // in locally, since that could turn missing data into unintended edits.
  const before=new Map(base.draft.artists.map(a=>[a.id,a]));
  if(!Object.keys(base.draft).every(k=>Object.hasOwn(next.draft,k))||
     !next.draft.artists.every(a=>{
      const old=before.get(a.id);
      return old&&Object.keys(old).every(k=>['round','start','end'].includes(k)||
       (Object.hasOwn(a,k)&&typeof a[k]===typeof old[k]));
     }))invalid();
 }
}
// A reviewed local operation needs the exact saved base it was previewed
// against. Transient invite changes are allowed only through each operation's
// existing eligibility checks; an incomplete or contradictory read is not a
// confirmation, even if the response claims the same version.
function checkReviewWorkspace(next,base,conflict){
 try{checkWorkspaceRead(next,base)}catch(ex){
  if(ex.code==='OWNER_CHANGED')throw ex;
  conflict(true);
 }
 if(next.version!==base.version)conflict();
}
let ownerLoading=false;
function ownerLoadScreen(expectedActor){
 root.innerHTML='<div class="gate"><div id="ownerLoad" data-actor="'+esc(expectedActor)+'">'+crest+
  '<h1 id="ownerLoadTitle" tabindex="-1">Backstage</h1><p id="ownerLoadStatus" role="status" aria-live="polite"></p>'+
  btn('retryOwnerLoad','Retry connection','main full','','id="ownerLoadRetry" hidden aria-describedby="ownerLoadStatus"')+
  (expectedActor?btn('restartOwnerLoad','Start again','full','','id="ownerLoadRestart" hidden'):'')+'</div></div>';
}
async function openOwnerWorkspace(retrying=false,expectedActor=''){
 if(ownerLoading||state||review)return;
 ownerLoading=true;
 if(!$('#ownerLoad'))ownerLoadScreen(expectedActor);
 expectedActor=$('#ownerLoad').dataset.actor;
 const verified=!!expectedActor;
 const status=$('#ownerLoadStatus'),button=$('#ownerLoadRetry'),restart=$('#ownerLoadRestart');
 button.disabled=true;if(restart)restart.disabled=true;
 status.textContent='Checking your current sign-in and saved workspace. No new sign-in code is being sent.';
 try{
  page='home';await load(false,expectedActor);
  if(retrying||verified){const title=$('#view h1');if(title){title.tabIndex=-1;title.focus({preventScroll:true})}}
 }catch(e){
  // Only an explicit application authentication failure opens the OTP gate.
  // Transient errors, a proxy HTML 401, and incomplete reads stay recoverable.
  state=null;d=null;resetPortraitReads();
  if(e.status===401&&e.structured){
   gate();
   if(verified)$('#signerror').textContent='This browser could not open the verified session. Sign in again if needed.';
   if(retrying||verified)$('[name=email]')?.focus({preventScroll:true});
   return;
  }
  if(!status.isConnected)ownerLoadScreen(expectedActor);
  $('#ownerLoadStatus').textContent=(verified&&e.code==='OWNER_CHANGED'?'The current sign-in or workspace response belongs to a different owner than the verified code. Retry after restoring your original sign-in, or start again.':e.status===429?'Too many checks. Wait a little before retrying.':'Could not open your workspace. Your sign-in may still be valid.')+
   ' No new sign-in code has been sent.';
  const retry=$('#ownerLoadRetry');retry.hidden=false;retry.disabled=false;
  const startAgain=$('#ownerLoadRestart');if(startAgain){startAgain.hidden=false;startAgain.disabled=false}
  if(retrying)retry.focus({preventScroll:true});else $('#ownerLoadTitle').focus({preventScroll:true});
 }finally{ownerLoading=false;if(button.isConnected)button.disabled=false;if(restart?.isConnected)restart.disabled=false}
}
async function write(action,data={},expectedDraft=state.draft){
 const base=state;
 const result=await api(action,{version:base.version,...data});
 // A 200 response can still be incomplete after a committed mutation.
 // Do not expose a fabricated link, clear a reply review or adopt a
 // partial workspace. Refresh saved state before making another choice.
 try{
  checkWorkspaceRead(result,base);
  if(result.version!==base.version+1||!sameDraftValue(result.draft,expectedDraft)||!sameDraftValue(result.published,base.published)||
     (action==='invite'&&(typeof result.secret!=='string'||!/^[a-f0-9]{64}$/.test(result.secret)||!result.invites.some(i=>i.artist===data.artist)))||
     (action!=='invite'&&result.invites.some(i=>i.artist===data.artist)))throw Error();
 }catch(ex){
  // A contradictory owner in a successful accept response is not proof
  // that the request was rejected. Confirm it using an owner-bound read.
  if(ex.code==='OWNER_CHANGED'&&action!=='accept')throw ex;
  throw Error('Could not confirm the change. Your current view is unchanged. Refresh the saved workspace before trying again.');
 }
 const secret=result.secret;update(result);return secret;
}
// A write may have committed even when the browser lost its response.
// Keep the original version and all local fields until a complete, same-owner
// snapshot is confirmed. Comparing the whole draft includes private notes.
function sameDraftValue(a,b){
 if(a===b)return true;
 if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
 const keys=Object.keys(a);
 return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&sameDraftValue(a[k],b[k]));
}
// The successful transport response to a write is only a candidate receipt.
// A contradictory actor in a 200 is not proof that the server rejected the
// operation; keep the receipt unresolved. A read instead uses the normal
// owner-change recovery and complete saved-workspace validation directly.
function checkMutationSnapshot(next,base){
 try{checkWorkspaceRead(next,base)}catch{throw Error('Unexpected Backstage receipt.')}
}
function uncertainSave(){
 modal('Check draft save',
  '<p id="saveCheckStatus" role="status">The save could not be confirmed. Your edits are still in this tab. Check the saved draft before trying again.</p>'+
  btn('checkSave','Check saved draft','main')+
  '<p class="muted">Checking only reads the saved draft. A downloaded copy may contain private notes. Keep it secure.</p>'+
  '<div class="buttons">'+btn('backup','Download my draft')+btn('close','Keep editing')+'</div>');
 pop.scrollTop=0;$('#dlgtitle').tabIndex=-1;$('#dlgtitle').focus();
}
async function checkDraftSave(){
 const status=$('#saveCheckStatus'),base=state;
 if(!status||!pop.open||!dirty||editing)return;
 const active=()=>pop.open&&status.isConnected&&state===base;
 status.textContent='Checking the saved draft…';
 $('#modalmsg').textContent='';
 let next;
 try{
  next=await api('load');
  if(!active())return;
  checkWorkspaceRead(next,base);
 }catch(ex){
  if(!active())return;
  if(ex.status===401||ex.code==='OWNER_CHANGED')throw ex;
  status.textContent='Your edits are still in this tab.';
  throw Error('Could not check the saved draft. Check your connection and try again.');
 }
 if(next.version===base.version){
  status.textContent='The saved version has not advanced. Keep editing and choose Save draft when ready.';
  return;
 }
 if(!sameDraftValue(next.draft,sanitise(d)))return compareDraft(next);
 const id=page==='artists'&&$('#profile')?current:null;
 const changed=next.published.revision!==base.published.revision;
 update(next);
 stage=state.published.stage==='hidden'?'lineup':state.published.stage;
 groups=[...(state.published.releasedRounds||allGroups)];
 pop.close();
 if(id)returnToRoster(id);else {render();$('#savebar button')?.focus({preventScroll:true})}
 notice('Your draft matches the saved version.'+(changed?' The public release also changed. Review the new preview.':' No second save was sent.'));
}
async function save(){
 const id=page==='artists'&&$('#profile')?current:null;
 const finish=()=>id?returnToRoster(id):render();
 if(editing)applyEditor();
 if(!dirty){finish();notice('No changes to save.');return}
 const clean=sanitise(d);
 let next;
 try{
  next=await api('save',{version:state.version,draft:clean});
  checkMutationSnapshot(next,state);
  if(next.version!==state.version+1||!sameDraftValue(next.draft,clean)||
     !sameDraftValue(next.published,state.published))return uncertainSave();
 }catch(ex){
  // Only a definite client/application rejection is safe to report as a
  // failed save. A structured 5xx may be returned after the write committed.
  if((ex.structured&&ex.status>=400&&ex.status<500)||ex.status===401||ex.code==='OWNER_CHANGED')throw ex;
  return uncertainSave();
 }
 update(next);finish();notice('Draft saved. Public release unchanged.');
}
const navShort={home:'Home',artists:'Artists',rounds:'Rounds',times:'Times',publish:'Publish',studio:'Studio',history:'Activity'};
function nav(){
 return Object.entries(pages).map(([key,name],i)=>btn('go','<svg viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.7" fill="none" aria-hidden="true"><path d="'+icons[i]+'"/></svg><span class="wideLabel">'+name+'</span><span class="shortLabel">'+navShort[key]+'</span>',page===key?'selected':'',key,'aria-label="'+name+'"'+(page===key?' aria-current="page"':''))).join('');
}
function render(){
 const live=state.published;
 root.innerHTML='<div class="frame"><aside><div class="row"><div class="brand">'+crest+'<span>Backstage</span></div><div class="mobile">'+btn('logout',esc(state.actor)+' · Sign out')+'</div></div><nav aria-label="Workspace">'+nav()+'</nav><div class="end"><div class="flex mb"><b class="av">'+state.actor[0]+'</b><div><b>'+esc(state.actor)+'</b><small style="display:block">Owner</small></div></div>'+btn('logout','Sign out','full')+'</div></aside>'+
 '<main'+(page==='home'?' class="home-main"':'')+'><header><div><b>Melbourne &nbsp; / &nbsp; 23 Jan 2027</b><div class="muted">'+(rehearsal?'Local rehearsal · no real sends':'Venue time · Melbourne')+'</div></div>'+(rehearsal?'':'<a class="btn" href="/vote/?manage" target="_blank" rel="noopener">Live voting ↗</a><button id="openAccount" type="button">Account &amp; Security</button>')+'<button id="seasonOpen"  type="button">Event planner ＋</button><div class="flex" id="savebar">'+saveControls()+'</div></header><div id="view" class="stack"></div></main></div>';
 const f={home,artists,rounds,times,publish,history:activity,studio:()=>studio($('#view'),live,{artwork,openPhoto,photoStatus})};
 f[page]();
 $('#seasonOpen').onclick=openSeason;
 if($('#openAccount'))$('#openAccount').onclick=accountPanel;
 if(page==='home'&&pendingPublication)$('.hero')?.insertAdjacentHTML('afterend',
  '<section id="publicationRecoveryHome" class="card stack tight" aria-label="Publication needs checking"><p class="warn" role="status">'+esc(publicationPendingMessage())+'</p>'+btn('go','Open publisher to check','main','publish')+'</section>');
 if(matchMedia('(max-width:840px)').matches){const nav=$('nav'),b=$('nav button.selected');nav.scrollLeft=Math.max(0,b.offsetLeft-60)}
}
const inviteFor=a=>state.invites.find(x=>x.artist===a.id);
const signalled=a=>!!inviteFor(a)?.suggestion;
const reviewQueues={'':'All statuses',attention:'Needs attention',check:'Needs approval',name:'Name needs approval',profile:'Profile needs approval',reply:'Artist replied',waiting:'Waiting for artist',approved:'Profile approved',portrait:'Portrait approved',photo:'Missing or unapproved photo',pendingPhoto:'Photo needs approval',missingPhoto:'Missing photo',missingBio:'Missing bio',missingInstagram:'Missing Instagram',noLivePhoto:'No public photo',noLiveBio:'No public bio',noLiveInstagram:'No public Instagram',noLiveSoundCloud:'No public SoundCloud',publicOnlyPhoto:'Public photo missing from draft',publicOnlyBio:'Public bio missing from draft',publicOnlyInstagram:'Public Instagram missing from draft',publicOnlySoundCloud:'Public SoundCloud missing from draft'};
const ownerQueues={'':'All owners',Dene:'Dene queue',Joel:'Joel queue',unassigned:'Unassigned',mine:'Assigned to me'};
const publicArtist=a=>state.published.stage==='hidden'?null:state.published.artists.find(p=>p.id===a.id);
const queueMatches=(a,status)=>({
 '':true,attention:signalled(a)||!a.nameOK||!a.profileOK,check:!a.nameOK||!a.profileOK,
 name:!a.nameOK,profile:!a.profileOK,reply:signalled(a),waiting:!!inviteFor(a)&&!signalled(a),
 approved:a.profileOK,portrait:!!a.photo&&a.photoOK,photo:!a.photo||!a.photoOK,
 pendingPhoto:!!a.photo&&!a.photoOK,missingPhoto:!a.photo,missingBio:!a.bio?.trim(),missingInstagram:!a.instagram?.trim(),
 noLivePhoto:!profileContent(a,state.published).photo.published,noLiveBio:!profileContent(a,state.published).bio.published,
 noLiveInstagram:!publicArtist(a)?.instagram,noLiveSoundCloud:!publicArtist(a)?.soundcloud,
 publicOnlyPhoto:!!publicArtist(a)?.photo&&!a.photo,publicOnlyBio:!!publicArtist(a)?.bio&&!a.bio?.trim(),
 publicOnlyInstagram:!!publicArtist(a)?.instagram&&!a.instagram?.trim(),publicOnlySoundCloud:!!publicArtist(a)?.soundcloud&&!a.soundcloud?.trim()
})[status]===true;
const ownerMatches=(a,owner)=>!owner||(owner==='unassigned'?!a.owner:a.owner===(owner==='mine'?state.actor:owner));
const queueTarget=(status='',owner='')=>'artists:'+status+':'+owner;
const jump=(key,text)=>btn('go',text,'',key);
function home(){
 const total=d.artists.length,live=state.published,hidden=live.stage==='hidden';
 const count=condition=>d.artists.filter(condition).length;
 const queue=status=>d.artists.filter(a=>queueMatches(a,status));
 const names=list=>list.slice(0,3).map(a=>a.name).join(', ')+(list.length>3?' +'+(list.length-3)+' more':'');
 const action=(label,detail,target,value,cls='')=>btn('go','<span><b>'+esc(label)+'</b><small>'+esc(detail)+'</small></span><span class="dash-end">'+(value==null?'':'<strong>'+esc(value)+'</strong>')+'<span aria-hidden="true">&rsaquo;</span></span>','dash-action '+cls,target);
 const task=(label,status)=>{
  const list=queue(status);
  return list.length?action(label,names(list),queueTarget(status),list.length):'';
 };
 const reviews=queue('attention').length;
 const assigned=count(a=>allGroups.includes(a.round));
 const completeRounds=allGroups.filter(g=>count(a=>a.round===g)===5).length;
 const validTime=a=>Number.isInteger(a.start)&&Number.isInteger(a.end)&&a.start>=0&&a.end<=540&&a.end>a.start;
 const timed=count(validTime);
 const timingIssues=issueDetails(d,'times').filter(x=>!['name','range'].includes(x.kind)&&!x.kind.startsWith('round-'));
 const publicCount=field=>hidden?0:count(a=>!!publicArtist(a)?.[field]);
 const coverage=(label,field,status,retainedStatus)=>{
  const published=publicCount(field),working=count(a=>!!a[field]?.trim());
  const retained=hidden?0:count(a=>!!publicArtist(a)?.[field]&&!a[field]?.trim());
  const detail=(hidden?'Lineup hidden':published+' of '+total+' public')+' / '+working+' '+(dirty?'in editor':'saved');
  return '<div class="coverage-group">'+action(label,detail,hidden?queueTarget():queueTarget(published<total?status:''),null,'coverage-row')+
   (retained?btn('go',retained+' public but missing from '+(dirty?'editor':'draft')+' &rsaquo;','coverage-warning',queueTarget(retainedStatus)):'')+'</div>';
 };
 const stageLabel=hidden?'Lineup hidden':live.stage==='lineup'?'Lineup live':live.stage==='times'?'Set times live':live.releasedRounds?'Rounds '+live.releasedRounds.join(', ')+' live':'Rounds live';
 const artistTasks=[
  task('Review artist replies','reply'),
  task('Confirm display names','name'),
  task('Approve profiles','profile'),
  task('Approve uploaded photos','pendingPhoto'),
  task('Add missing photos','missingPhoto'),
  task('Add missing bios','missingBio'),
  task('Add missing Instagram links','missingInstagram')
 ].join('');
 const ownerCount=owner=>count(a=>ownerMatches(a,owner));
 const ownerRow=(owner,label)=>btn('go','<span>'+esc(label)+'</span><strong>'+ownerCount(owner)+'</strong><span aria-hidden="true">&rsaquo;</span>','owner-card',queueTarget('',owner),'aria-label="Open '+esc(owner)+' artists"');
 const activityRows=(state.history||[]).slice(0,3).map(historyRow).join('');
 $('#view').innerHTML=
  '<section class="hero dashboard-hero"><div><h1>Melbourne 2027</h1><p>Sat 23 Jan &middot; QQQ ST. Park<br>5 pm &ndash; 2 am AEDT</p>'+(rehearsal?'<p class="muted">Local rehearsal: no real sends or publishing</p>':'')+'</div><div class="dashboard-state"><b>'+esc(stageLabel)+'</b><small>'+(hidden?'Not visible to visitors':'Published '+esc(when(live.publishedAt))+' &middot; v'+esc(live.revision))+'</small><div class="buttons">'+btn('go','Review changes','main','publish')+'<a class="btn" href="/lineup/" target="_blank" rel="noopener">View public page</a></div></div></section>'+
  '<section class="command-grid" aria-label="Roster overview">'+
  btn('go','<span>Confirmed artists</span><strong>'+total+'</strong><small>View roster &rsaquo;</small>','dash-metric',queueTarget())+
  btn('go','<span>Profile reviews</span><strong>'+reviews+'</strong><small>'+ (reviews?'View pending reviews &rsaquo;':'No replies or profile approvals pending')+'</small>','dash-metric',queueTarget('attention'))+'</section>'+
  '<div class="dashboard-columns"><section class="card dashboard-panel" aria-label="Artist tasks"><h2>To do</h2>'+
  (artistTasks||'<p class="muted">No artist profile tasks pending.</p>')+'</section>'+
  '<div class="dashboard-side"><section class="card dashboard-panel" aria-label="Artist profile content"><h2>Artist profiles</h2>'+
  coverage('Instagram links','instagram','noLiveInstagram','publicOnlyInstagram')+
  coverage('SoundCloud links','soundcloud','noLiveSoundCloud','publicOnlySoundCloud')+
  coverage('Photos','photo','noLivePhoto','publicOnlyPhoto')+
  coverage('Bios','bio','noLiveBio','publicOnlyBio')+
  '</section>'+
  '<section class="card dashboard-panel" aria-label="Competition schedule"><h2>Competition schedule</h2>'+
  action('Rounds',assigned+' of '+total+' DJs assigned / '+completeRounds+' of 5 rounds full','rounds',null)+
  action('Set times',timed+' of '+total+' DJs timed'+(timingIssues.length?' / '+timingIssues.length+' timing '+(timingIssues.length===1?'issue':'issues'):''),'times',null)+
  '</section></div></div>'+
  '<section class="card dashboard-panel dashboard-foot"><div class="row"><h2>Recent activity</h2>'+btn('go','View all','', 'history')+'</div>'+
  (activityRows||'<p class="muted">No recorded changes yet.</p>')+'</section>'+
  '<details class="card owner-handoff"><summary><b>Artist assignments</b> <small>'+ (total-ownerCount('unassigned'))+' assigned / optional</small></summary><div class="owner-grid">'+
  ownerRow('Dene','Dene')+ownerRow('Joel','Joel')+ownerRow('unassigned','Unassigned')+'</div></details>';
}
function historyRow(h){
 return h?'<div class="line"><div><b>'+esc(h.action)+'</b><small>'+esc(h.actor)+' · '+when(h.changed)+'</small></div>'+(h.released?btn('past','v'+h.revision,'',h.revision):'')+'</div>':'<p class="muted">Melbourne roster and public artist links imported.</p>';
}
function activity(){
 let person='',period='';
 const redraw=()=>{
  const query=activitySearch.trim().toLowerCase();
  const allRows=state.history||[];
  const rows=allRows.filter(h=>{
   if(person&&h.actor!==person)return false;
   if(period&&!(Date.parse(h.changed)>=Date.now()-Number(period)*86400000))return false;
   const haystack=JSON.stringify(h).toLowerCase();
   if(query&&!haystack.includes(query))return false;
   if(activityKind==='releases'&&!h.released)return false;
   if(activityKind==='access'&&!/sign|login|logout|session|code/i.test(h.action||''))return false;
   if(activityKind==='draft'&&(h.released||/sign|login|logout|session|code/i.test(h.action||'')))return false;
   return true;
  });
  $('#activityCount').textContent=rows.length+' of '+allRows.length+' changes';
  $('#activityRows').innerHTML=rows.length?rows.map(historyRow).join(''):'<p class="muted">No activity matches this filter.</p>';
 };
 $('#view').innerHTML=heading('Activity','Find an edit or compare a previous release with the draft.')+
 '<section class="card stack tight"><h2>Private draft recovery</h2><p>Download a backup or compare a saved file before restoring it.</p>'+
 '<div class="buttons">'+btn('backup','Download my draft')+btn('recoverBackup','Recover from draft file','main')+'</div></section>'+
 '<div class="card stack tight"><div class="flex"><label class="grow">Search activity<input id="activitySearch" type="search" value="'+esc(activitySearch)+'" aria-label="Search activity" placeholder="Owner, artist or action"></label>'+
 '<label>Show<select id="activityKind" aria-label="Filter activity type"><option value="">All changes</option><option value="releases">Public releases</option><option value="draft">Draft changes</option><option value="access">Access events</option></select></label></div>'+
 '<div class="row"><span id="activityCount" class="eyebrow"></span><button type="button" data-act="clearActivity" class="mini">Clear filters</button></div>'+
 '<div id="activityRows"></div><div class="line"><b>Original Melbourne lineup</b>'+btn('past','v'+state.initialRevision,'',state.initialRevision)+'</div></div>';
 $('#activityKind').value=activityKind;
 const log=$('#activityRows').parentElement;
 log.after($('#view section.card'));
 log.querySelector('.flex').insertAdjacentHTML('beforeend','<label>Edited by'+select('person',Object.fromEntries([['','Everyone'],...[...new Set(state.history.map(h=>h.actor).filter(Boolean))].map(n=>[n,n])]),'')+'</label><label>Period'+select('period',{'':'All recent activity',day:'Last 24 hours',week:'Last week'},'')+'</label>');
 $('[name=person]').onchange=e=>{person=e.target.value;redraw()};
 $('[name=period]').onchange=e=>{period=({day:1,week:7})[e.target.value]||'';redraw()};
 $('#activitySearch').oninput=e=>{activitySearch=e.target.value;redraw()};
 $('#activityKind').onchange=e=>{activityKind=e.target.value;redraw()};
 redraw();
 return;
 $('#view').innerHTML=heading('Activity','The latest 80 changes. Open an earlier release to compare it with today’s draft.')+'<div class="card">'+state.history.map(historyRow).join('')+'<div class="line"><b>Original Melbourne lineup</b>'+btn('past','v'+state.initialRevision,'',state.initialRevision)+'</div></div>';
}
const byId=id=>d.artists.find(a=>a.id===id);
function artists(){
 $('#view').innerHTML=heading('Artists','Open a profile to edit it, check a reply or send a review link.','<div class="buttons">'+btn('portraitBatch','Import portraits')+btn('paste','Bulk update')+'</div>')+
 '<div class="card stack tight"><label>Find an artist<input id="find" type="search" value="'+esc(search)+'" placeholder="Name, city, sound or profile" aria-controls="roster"></label>'+
 '<div class="buttons"><label class="grow">Owner'+select('ownerQueue',ownerQueues,ownerQueue,'aria-controls="roster"')+'</label><label class="grow">Status'+select('filter',reviewQueues,filter,'aria-controls="roster"')+'</label></div>'+
 '<div class="row"><span id="rosterCount" class="eyebrow" role="status"></span>'+btn('clearArtists','Clear filters','mini')+'</div><div id="roster"></div></div>';
 $('#find').oninput=e=>{search=e.target.value;roster()};
 $('#find').parentElement.insertAdjacentHTML('beforebegin','<div class="quick">'+Object.entries({reply:'Replies',missingPhoto:'No photo',pendingPhoto:'Check photo',missingBio:'No bio',missingInstagram:'No Instagram',publicOnlyInstagram:'Live IG only'}).map(([k,l])=>'<button data-queue="'+k+'"><b>'+d.artists.filter(a=>queueMatches(a,k)).length+'</b>'+l+'</button>').join('')+'</div>');
 all('.quick button').forEach(b=>b.onclick=()=>{filter=filter===b.dataset.queue?'':b.dataset.queue;search=ownerQueue='';artists();$('.quick [data-queue="'+b.dataset.queue+'"]').focus()});
 $('[name=ownerQueue]').onchange=e=>{ownerQueue=e.target.value;roster()};
 $('[name=filter]').onchange=e=>{filter=e.target.value;roster()};roster();
}
function queuedArtists(){
 const query=search.trim().toLowerCase().replace(/^@/,'');
 return d.artists.filter(a=>ownerMatches(a,ownerQueue)&&queueMatches(a,filter)&&[a.name,a.genres,a.city,a.instagram,a.soundcloud,a.spotify,a.website].join(' ').toLowerCase().includes(query));
}
function roster(){
 const list=queuedArtists();
 all('.quick button').forEach(b=>b.setAttribute('aria-pressed',String(filter===b.dataset.queue)));
 $('#rosterCount').textContent=list.length+' of '+d.artists.length+' artists';
 $('#roster').innerHTML=list.length?list.map(a=>{
  const content=profileContent(a,state.published);
  return '<button class="item" data-act="edit" data-val="'+a.id+'"><span class="avatar" aria-hidden="true">'+esc(a.name.slice(0,2).toUpperCase())+'</span><div class="who"><b>'+esc(a.name)+'</b><small>'+esc([a.city,a.genres,a.owner||'Unassigned'].filter(Boolean).join(' · '))+'</small><small class="social">'+esc([a.instagram?'@'+a.instagram.replace(/^.*instagram[.]com[/]/i,'').split(/[/?#]/)[0]:'No Instagram',a.round?'Round '+a.round:''].filter(Boolean).join(' · '))+'</small><small>Portrait: '+esc(content.photo.label)+'</small><small>Bio: '+esc(content.bio.label)+'</small></div><span class="pill '+(signalled(a)||!a.nameOK?'warn':a.profileOK?'accent':'')+'">'+(signalled(a)?'New reply':!a.nameOK?'Check name':inviteFor(a)?'Link open':a.profileOK?'Profile approved':'Needs profile review')+'</span><span><svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 14 14 2M3 2h11v11"/></svg></span></button>';
 }).join(''):'<p class="muted">No artists match this queue. Change or clear the filters.</p>';
}
// Use roster order even when approving the current card removes it from the filter.
function adjacentArtist(id,step){
 const index=d.artists.findIndex(a=>a.id===id);
 const matches=new Set(queuedArtists().map(a=>a.id));
 if(index===-1)return null;
 for(let i=index+step;i>=0&&i<d.artists.length;i+=step)
  if(matches.has(d.artists[i].id))return d.artists[i];
 return null;
}
function reviewPosition(id){
 const list=queuedArtists(),index=list.findIndex(a=>a.id===id);
 return index===-1?'Outside current queue':(index+1)+' of '+list.length+' in queue';
}
function returnToRoster(id){
 render();
 const candidates=[id,adjacentArtist(id,1)?.id,adjacentArtist(id,-1)?.id];
 const rows=all('#roster [data-act=edit]');
 const target=candidates.map(key=>rows.find(b=>b.dataset.val===key)).find(Boolean)||$('#find');
 if(root.inert)requestAnimationFrame(()=>{if(target?.isConnected)target.focus()});
 else target?.focus();
}
const profileInputs=a=>Object.entries(fields).filter(([k])=>k!=='credit').map(([k,max])=>['bio','listen'].includes(k)?'<label>'+esc(labels[k])+'<textarea rows="'+(k==='bio'?5:3)+'" name="'+k+'" maxlength="'+max+'">'+esc(a[k])+'</textarea></label>':input(labels[k],k,a[k],'maxlength="'+max+'" '+(k==='name'?'required':'')+(max===400?' type="url" placeholder="https://"':''))).join('');
function profileForm(a,artist=false){
 return '<p id="editorOperation" role="status" aria-live="polite" hidden></p><div class="editor"><form class="card stack tight" id="profile"><h3>Artist details</h3>'+profileInputs(a)+
 '<section id="portrait" class="stack tight" aria-labelledby="portraitTitle"><h3 id="portraitTitle">Artist spotlight photo</h3>'+
 '<p class="muted">'+(artist?'Upload a photo for your profile and SHOWDOWN spotlight. The organisers review it before publication.':'Allow profile and image use below, then save the draft and review it in Publish. Only a published portrait can appear in spotlight exports.')+'</p>'+
 '<label>Choose a portrait<input type="file" id="file" accept="image/jpeg,image/png,image/webp" aria-describedby="fileHint"></label>'+
 '<small id="fileHint">JPEG, PNG or WebP up to 12 MB. Preview the square crop and adjust framing for a non-square photo before saving.</small>'+
 '<div class="portrait-sample"><img id="portraitSample" alt="Square portrait preview" hidden><span id="portraitNote" role="status" tabindex="-1"></span></div>'+
 '<button type="button" id="portraitRetry" hidden aria-describedby="portraitNote">Retry portrait</button>'+
 '<button type="button" id="adjustPortrait" hidden>Adjust framing</button>'+
 input(labels.credit,'credit',a.credit,'maxlength="'+fields.credit+'" autocomplete="off"')+btn('clearPhoto','Remove portrait')+'</section>'+
 '<div id="permissionStatus" class="warn" role="status" aria-live="polite"></div>'+
 (artist?check('I approve these details and have permission for SHOWDOWN to use the photo on my profile and in spotlight artwork.','approve',false)+'<p id="artistDraftStatus" class="muted" role="status">Review this card and send it when ready.</p><p id="artistReceiptStatus" role="status" hidden></p><div id="artistReceiptControls" hidden>'+btn('checkArtistReceipt','Check receipt','','','aria-describedby="artistReceiptStatus"')+'</div>'+btn('submitArtist','Send for organiser review','main'):
 '<h3 class="mt">Release permissions</h3>'+check('Cleared to announce this name','nameOK',a.nameOK)+check('Publish the profile fields and links','profileOK',a.profileOK)+check('Image and credit cleared for profile and spotlight use','photoOK',a.photoOK)+
 '<h3 class="mt">Organiser only</h3><label>Follow-up owner'+select('owner',{'':'Unassigned',Dene:'Dene',Joel:'Joel'},a.owner)+'</label>'+input('Internal notes','notes',a.notes,'maxlength="500"')+profileFiles(a.notes)+
 '<div class="buttons">'+btn('apply','Apply to draft','main')+
 (adjacentArtist(a.id,1)?btn('applyNext','Apply &amp; next','','','aria-label="Apply to draft and review next artist"'):'')+'</div>'+
 '<small>Applies to this tab. Save draft to keep the changes for both owners.</small>')+
 '</form><div class="stack"><div class="preview" id="artistPreview"></div><div id="follow"></div></div></div>';
}
function drawPreview(){
 const f=$('#profile'),p=Object.fromEntries(new FormData(f));
 const sample=$('#portraitSample');
 sample.hidden=!picture;
 if(picture)sample.src='data:image/jpeg;base64,'+picture;
 else sample.removeAttribute('src');
 const failed=f.dataset.portraitRead==='failed',loading=f.dataset.portraitRead==='loading';
 const note=$('#portraitNote'),message=picture?(changedImage?'New photo · check the crop and credit.':'Current portrait'):(photoId?(failed?'Could not load the preview. The existing portrait is still attached. Retry to view it, or replace or remove it.':'Loading portrait…'):'No portrait selected. The crowd photo is the default.');
 if(note.textContent!==message)note.textContent=message;
 const retry=$('#portraitRetry');
 retry.hidden=!photoId||!!picture||(!failed&&!(loading&&!retry.hidden));
 retry.disabled=loading;
 $('#artistPreview').innerHTML='<div class="row mb">'+crest+'<span class="tag">Card preview</span></div><div class="sleeve">'+(picture?'<img src="data:image/jpeg;base64,'+picture+'" alt="">':'')+'<h2>'+esc(p.name||'Artist')+'</h2></div>'+
 (picture?'<small>'+esc(p.credit)+'</small>':'')+'<p class="tag">'+esc([p.city,p.genres].filter(Boolean).join(' / '))+'</p><p>'+esc(p.bio)+'</p>'+
 (p.listen?'<p class="eyebrow">What to listen for</p><p>'+esc(p.listen)+'</p>':'')+'<div class="buttons mt">'+['instagram','soundcloud','spotify','website'].filter(k=>p[k]).map(k=>'<span class="pill">'+labels[k]+' <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 14 14 2M3 2h11v11"/></svg></span>').join('')+'</div>';
}
async function decodeUploadPortrait(file){
 if(!file||!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>12000000)throw Error('Use a JPEG, PNG or WebP under 12 MB.');
 return createImageBitmap(file);
}
function paintSquare(canvas,bmp,focus,limit=900){
 const sz=Math.min(bmp.width,bmp.height);
 if(!sz)throw Error('This image has no usable dimensions.');
 const size=Math.min(limit,sz);
 if(canvas.width!==size||canvas.height!==size)canvas.width=canvas.height=size;
 const ctx=canvas.getContext('2d');
 // Clear transparent sources before each paint, so old framing never shows through.
 ctx.clearRect(0,0,size,size);
 ctx.drawImage(bmp,(bmp.width-sz)*focus,(bmp.height-sz)*focus,sz,sz,0,0,size,size);
}
function encodePortrait(canvas){
 for(const q of [.89,.78,.66,.52,.38]){
  const jpeg=canvas.toDataURL('image/jpeg',q).split(',')[1];
  if(jpeg&&jpeg.length<292000)return jpeg;
 }
 throw Error('Choose a less detailed image.');
}
async function convert(file,inspect){
 const bmp=await decodeUploadPortrait(file);
 try{
  const c=document.createElement('canvas');paintSquare(c,bmp,.5);
  const jpeg=encodePortrait(c);inspect?.(bmp.width!==bmp.height);return jpeg;
 }finally{bmp.close()}
}
// The original stays on this editor's File object only. Re-decode for the
// explicit framing review; release the bitmap on cancel or confirmation.
async function framePortrait(file,focus,opener,applyCrop){
 const dialog=document.createElement('dialog');dialog.id='portraitCropDialog';
 dialog.setAttribute('aria-labelledby','portraitCropTitle');
 dialog.innerHTML='<div class="stack tight"><h2 id="portraitCropTitle">Adjust portrait framing</h2>'+
  '<p class="muted">Move the square crop to keep the subject in view. Only the confirmed square is used.</p>'+
  '<canvas hidden aria-label="Square portrait framing preview" role="img"></canvas>'+
  '<label hidden id="portraitCropRange"><span></span><input type="range" min="0" max="100" step="1"></label>'+
  '<p id="portraitCropStatus" role="status">Preparing the original photo…</p>'+
  '<div class="buttons"><button type="button" class="main" id="usePortraitCrop" disabled>Use this crop</button>'+
  '<button type="button" id="cancelPortraitCrop">Cancel</button></div></div>';
 const slider=dialog.querySelector('input'),canvas=dialog.querySelector('canvas');
 const label=dialog.querySelector('label'),status=dialog.querySelector('[role=status]');
 const use=dialog.querySelector('#usePortraitCrop'),cancel=dialog.querySelector('#cancelPortraitCrop');
 let bmp=null,frame=0,disposed=false;
 function dispose(){
  if(disposed)return;
  disposed=true;
  if(frame)cancelAnimationFrame(frame);
  frame=0;bmp?.close();bmp=null;
  dialog.remove();
  if(opener.isConnected&&!opener.disabled)opener.focus({preventScroll:true});
 }
 function fail(ex){
  use.disabled=true;status.textContent=ex.message||'Could not prepare the original photo. Cancel and choose it again.';
 }
 function paint(){
  frame=0;
  if(!dialog.open||!bmp)return;
  try{
   paintSquare(canvas,bmp,Number(slider.value)/100,320);
   canvas.hidden=false;use.disabled=false;status.textContent='';
  }catch(ex){fail(ex)}
 }
 dialog.addEventListener('close',dispose,{once:true});
 cancel.onclick=()=>dialog.close();
 slider.oninput=()=>{
  use.disabled=true;
  if(!frame)frame=requestAnimationFrame(paint);
 };
 use.onclick=()=>{
  if(!dialog.open||!bmp||use.disabled)return;
  const next=Number(slider.value)/100;
  try{
   if(next!==focus){
    const full=document.createElement('canvas');paintSquare(full,bmp,next);
    applyCrop(encodePortrait(full),next);
   }
   dialog.close();
  }catch(ex){status.textContent=ex.message||'Could not use this crop. Try a different framing.'}
 };
 document.body.append(dialog);
 try{
  dialog.showModal();cancel.focus();
  const decoded=await decodeUploadPortrait(file);
  if(!dialog.open||!dialog.isConnected){decoded.close();return}
  bmp=decoded;
  label.querySelector('span').textContent=bmp.width>bmp.height?'Left to right':'Top to bottom';
  slider.value=String(Math.round(focus*100));label.hidden=false;paint();
  slider.focus({preventScroll:true});
 }catch(ex){if(dialog.open)fail(ex);else dispose()}
}
let photoId='',changedImage=false,reading=false;
// An awaited request may replace this card or the entire saved draft. Keep the
// exact submitted inputs immutable to user interaction until it resolves.
// Unlike disabled form controls, inert inputs still belong to FormData.
async function holdEditor(work){
 const form=$('#profile'),status=$('#editorOperation');
 if(!form)return work();
 const wasInert=form.inert,wasBusy=form.getAttribute('aria-busy');
 form.inert=true;form.setAttribute('aria-busy','true');
 if(status){status.hidden=false;status.textContent='Working on this artist card. Please wait before editing.'}
 try{return await work()}
 finally{
  form.inert=wasInert;
  if(wasBusy===null)form.removeAttribute('aria-busy');else form.setAttribute('aria-busy',wasBusy);
  if(status){status.textContent='';status.hidden=true}
 }
}
const editorTransitions=new Set(['go','logout','refresh','discard','reload','save','back','reviewMove','edit','apply','applyNext','invite','revoke','suggestion','resumeSession']);
async function bindProfile(a,provided=''){
 photoId=a.photo||'';picture=provided;changedImage=false;
 const f=$('#profile'),file=$('#file'),status=$('#permissionStatus');
 const permissions=trackPermissions(a,!!review);
 let portrait=photoId,sequence=0,framingSource=null,framing=.5;
 const adjust=f.querySelector('#adjustPortrait');
 const resetFraming=()=>{framingSource=null;framing=.5;adjust.hidden=true};
 adjust.onclick=()=>{
  if(busy||reading||!framingSource||document.getElementById('portraitCropDialog'))return;
  const source=framingSource;
  void framePortrait(source,framing,adjust,(jpeg,next)=>{
   if(!f.isConnected||framingSource!==source)throw Error('This artist card changed. Choose the photo again.');
   picture=jpeg;photoId='';changedImage=true;framing=next;
   // The source and credit are unchanged, but consent for the previous crop is not.
   portrait=++sequence;f.checkPermissions();drawPreview();
  });
 };
 f.onsubmit=e=>e.preventDefault();
 f.checkPermissions=(target)=>{
  const values=Object.fromEntries(new FormData(f));
  const {flags,pending,changed,invalid}=permissions(values,portrait,target?.name,target?.checked);
  for(const [key,ok] of Object.entries(flags))f.elements[key].checked=ok;
  const labels={nameOK:'name',profileOK:'profile',photoOK:'image and credit'};
  const message=invalid?'Fix invalid details before approving.':
   pending.length?(review?'Details changed. Confirm the updated card before sending.':
   'Review required for '+pending.map(k=>labels[k]).join(', ')+'.'):'';
  if(status.textContent!==message)status.textContent=message;
  if(review){
   dirty=changed;
   const draftStatus=$('#artistDraftStatus');
   const note=dirty?'Changes are only in this tab until you send them for organiser review.':'Review this card and send it when ready.';
   if(draftStatus&&draftStatus.textContent!==note)draftStatus.textContent=note;
   return;
  }
  // A failed save can leave the form open over a newer in-memory draft.
  // Reapply it on retry even if all edits were reverted to the opening values.
  editing=byId(current)!==a||changed||values.owner!==a.owner||values.notes.normalize('NFC').trim()!==a.notes;
  const next=editing||JSON.stringify(d)!==JSON.stringify(state.draft);
  if(dirty!==next){dirty=next;$('#savebar').innerHTML=saveControls()}
 };
 f.oninput=e=>{
  if(e.target===file)return;
  f.checkPermissions(e.target);
  if(Object.hasOwn(fields,e.target.name))drawPreview();
 };
 f.clearPortrait=()=>{
  if(reading)throw Error('Wait for the image to finish.');
  if(a.photo)f.elements.credit.value='';
  picture='';photoId='';portrait='';changedImage=false;file.value='';resetFraming();
  f.checkPermissions();drawPreview();
 };
 f.choosePhoto=async source=>{
  if(!source||reading)return;
  reading=true;file.disabled=true;adjust.disabled=true;
  try{
   let adjustable=false;
   const jpeg=await convert(source,value=>{adjustable=value});
   if(!f.isConnected)return;
   if(picture||photoId)f.elements.credit.value='';
   picture=jpeg;changedImage=true;photoId='';
   framingSource=adjustable?source:null;framing=.5;adjust.hidden=!framingSource;
   // A local selection has a distinct identity even before it is uploaded.
   portrait=++sequence;f.checkPermissions();drawPreview();
  }catch(ex){file.value='';if(f.isConnected)err(ex)}
  finally{reading=false;file.disabled=false;adjust.disabled=false}
 };
 // A preview is a read only. Keep the editor usable during a slow request;
 // never replace a selected photo or update a card we have since left.
 f.loadPortrait=async(retrying=false)=>{
  if(!photoId||picture||f.dataset.portraitRead==='loading')return;
  const id=photoId,retry=$('#portraitRetry'),active=()=>f.isConnected&&id===photoId&&!picture;
  f.dataset.portraitRead='loading';drawPreview();
  try{
   const scope=portraitJobs,jpeg=await readPortrait(id,active);
   if(!active())return;
   if(scope!==portraitJobs)throw Error('Portrait read cancelled.');
   picture=jpeg;f.dataset.portraitRead='';drawPreview();
   if(retrying&&(document.activeElement===retry||document.activeElement===document.body))$('#portraitNote')?.focus({preventScroll:true});
  }catch(ex){
   if(!active())return;
   f.dataset.portraitRead='failed';drawPreview();
   if(retrying&&(document.activeElement===retry||document.activeElement===document.body))retry.focus({preventScroll:true});
  }
 };
 $('#portraitRetry').onclick=()=>{if(!busy)void f.loadPortrait(true)};
 file.onchange=()=>f.choosePhoto(file.files[0]);
 drawPreview();if(photoId&&!provided)void f.loadPortrait();
}
function applyEditor(){
 const f=$('#profile');if(!f)return;
 if(reading||changedImage)throw Error('Wait for the portrait to finish processing.');
 f.checkPermissions();
 const p=Object.fromEntries(new FormData(f));const a=byId(current);
 const r={...a,...profile({...p,photo:photoId}),owner:p.owner,notes:p.notes};
 for(const k of ['nameOK','profileOK','photoOK'])r[k]=!!p[k];
 const copy=structuredClone(d);Object.assign(copy.artists.find(x=>x.id===a.id),r);
 d=sanitise(copy);editing=false;dirty=JSON.stringify(d)!==JSON.stringify(state.draft);
}
async function prepareEditor(){
 if(reading)throw Error('Wait for the image to finish.');
 if(changedImage){
  const file=$('#file');
  file.disabled=true;
  try{
   const jpeg=picture,expected=await jpegHash(jpeg);
   const receipt=await api('upload',{jpeg});
   // Never attach or cache bytes under an unrelated content-addressed ID.
   // A lost receipt can be retried with exactly the same JPEG; the server
   // stores it idempotently by hash. Keep changedImage true until confirmed.
   if(receipt?.id!==expected)throw Error('The service could not confirm the selected portrait.');
   photoId=expected;rememberPortrait(expected,jpeg);changedImage=false;
  }catch(ex){
   // Preserve the existing owner/session and conflict recovery boundaries.
   if(ex.status===401||ex.status===409||ex.code==='OWNER_CHANGED')throw ex;
   throw Error((ex.message||'Could not confirm the portrait upload.')+' Your chosen photo is still in this card. Try again when ready.');
  }
  finally{file.disabled=false}
 }
}
function photoStatus(id){
 const artist=byId(id);
 if(signalled(artist))return 'An artist reply is waiting. Review it before replacing the portrait.';
 if(artist.photo&&(!artist.profileOK||!artist.photoOK))return 'Draft portrait needs profile and image approval. Save and publish before using it here.';
 if(artist.photo&&!state.published.artists.some(a=>a.id===id&&a.photo?.endsWith('='+artist.photo)))return 'A private portrait is awaiting publication. Studio still uses the public release.';
 return '';
}
async function openPhoto(id,source){
 if(busy||page!=='studio'||!byId(id))return;
 busy=true;
 try{
  page='artists';render();
  await edit(id,source);
  const target=source?$('#file'):$('#follow button');
  target?.focus({preventScroll:true});
  (source?$('#portrait'):$('#follow'))?.scrollIntoView({block:'center'});
 }catch(ex){err(ex)}finally{busy=false}
}
async function edit(id,source){
 current=id;const a=byId(id),inv=inviteFor(a);
 const previous=adjacentArtist(id,-1),next=adjacentArtist(id,1);
 $('#view').innerHTML='<div class="row">'+btn('back','← Artist queue')+'<span class="tag">'+esc(reviewPosition(id))+'</span></div>'+
 '<div class="row"><h1 id="reviewArtistTitle" tabindex="-1">'+esc(a.name)+'</h1><div class="buttons">'+
 btn('reviewMove','← Previous','',previous?.id||'',previous?'aria-label="Previous artist: '+esc(previous.name)+'"':'disabled')+
 btn('reviewMove','Next →','',next?.id||'',next?'aria-label="Next artist: '+esc(next.name)+'"':'disabled')+'</div></div>'+profileForm(a);
 $('#follow').innerHTML='<div class="card stack tight"><h3>Private artist check</h3><p class="muted">The artist can upload a spotlight photo and suggest changes. Anyone with the private link can view this card and submit once within seven days. No message is sent.</p>'+
 (inv?(inv.suggestion?'<small>Reply received · waiting for your review</small>':'<small>Expires '+when(inv.expires)+'</small>')+(inv.suggestion?btn('suggestion','Review reply','main'):btn('invite','Replace link'))+btn('revoke','Close link','danger'):btn('invite','Create private link'))+'</div>';
 window.scrollTo(0,0);
 await bindProfile(a);
 $('#reviewArtistTitle')?.focus({preventScroll:true});
 if(source)await $('#profile').choosePhoto(source);
}
async function guestForm(){
 const r=await api('artistRead',{token:review});
 if(!r?.profile||![...Object.keys(fields),'photo'].every(k=>typeof r.profile[k]==='string')||
    typeof r.jpeg!=='string'||(!r.profile.photo&&r.jpeg))throw Error('Incomplete artist card.');
 const card=profile(r.profile);
 // Never let an artist approve a card depicting another person or a broken image.
 // Verify the complete baseline before making the editable form available.
 if(card.photo)await verifyPortrait(card.photo,r.jpeg);
 root.innerHTML='<main style="max-width:1100px;margin:auto;padding-top:34px">'+crest+'<h1 id="artistCardTitle" tabindex="-1" class="mt">Your artist card</h1><p class="lead mb">Check your Melbourne details and add a spotlight photo. The organisers review your submission before it goes public.</p>'+profileForm(card,true)+'</main>';
 await bindProfile(card,r.jpeg);
}
// A private link is removed from the URL on startup. Recover a failed read
// inside this tab without exposing the token or requiring a browser reload.
async function openArtistReview(){
 const retry=!!$('#artistReadError');
 try{await guestForm();if(retry)$('#artistCardTitle')?.focus()}
 catch(ex){
  const closed=ex.status===403||ex.status===410;
  const message=closed?'This private review link is unavailable.':ex.status===429?'Too many attempts. Wait before trying again.':'Could not open your artist card.';
  root.innerHTML='<div class="gate"><div>'+crest+'<h2 id="artistReadError" tabindex="-1">Artist review</h2><p class="mt" role="status">'+message+'</p>'+
   (closed?'<p>It may have expired, been replaced or already been used. Check whether a reply was received for this link, without reopening the card.</p><p id="artistReceiptStatus" role="status"></p>'+btn('checkArtistReceipt','Check receipt','main full','','aria-describedby="artistReceiptStatus"'):
   '<p>Keep this tab open to try again with the same private link. Nothing has been submitted.</p>'+btn('retryArtistRead','Try opening again','main full'))+'</div></div>';
  $('#artistReadError').focus();
 }
}
// Check only acknowledgement, not private profile details. The link remains
// single-use and an affirmative receipt does not identify which edits were sent.
async function checkArtistReceipt(){
 const status=$('#artistReceiptStatus');
 if(!review||!status)return;
 status.hidden=false;status.textContent='Checking receipt...';
 try{
  const r=await api('artistReceipt',{token:review});
  if(typeof r?.received!=='boolean')throw Error('Incomplete receipt response.');
  if(r.received){
   status.textContent=$('#profile')?
    'A reply for this link was received. This does not identify which version was received. Your edits remain in this tab. Confirm any further changes with an organiser.':
    'A reply for this link was received. The organisers will review it. This does not identify which version was received or confirm publication.';
   const submit=$('[data-act=submitArtist]');
   if(submit)submit.disabled=true;
   const check=$('[data-act=checkArtistReceipt]');
   if(check)check.hidden=true;
   status.tabIndex=-1;status.focus();
  }else status.textContent='No receipt could be confirmed. The link may be unused, expired or older than receipt tracking. If you have sent a reply, confirm with an organiser.';
 }catch{
  status.textContent='Receipt check unavailable. Keep this tab open and try checking again. Do not assume your reply failed.';
 }
}
const roundChoices={'':'Unassigned',1:'Round 1',2:'Round 2',3:'Round 3',4:'Round 4',5:'Round 5'};
let pendingSlot=null;
function focusArtist(id){
 const button=all('[data-act=place]').find(b=>b.dataset.val===id);
 button?.focus();
}
function slotText(slot){
 const group=roundChoices[slot.round||''];
 const time=slot.start!=null||slot.end!=null?stamp(slot.start)+' to '+stamp(slot.end):'No set time';
 return '<b>'+esc(group)+'</b><br>'+esc(time);
}
function slotChanges(rows){
 return '<ul class="bulk-list">'+rows.map(row=>'<li class="tile"><h3>'+esc(row.name)+'</h3>'+
    '<div class="bulk-diff"><span><small>Before</small>'+slotText(row.from)+'</span>'+
    '<span><small>After</small>'+slotText(row.to)+'</span></div></li>').join('')+'</ul>';
}
let pendingFit=null;
function reviewFit(){
 const plan=planFit(d);
 const count=plan.changes.length;
 pendingFit={source:d,snapshot:JSON.stringify(d),count};
 modal(count?'Review set times':'Times already match',
  '<p>'+count+(count===1?' change':' changes')+' / '+plan.locks.length+' locked / '+plan.spare+' min spare after final checks and awards.</p>'+
  '<p>Melbourne time. '+(count?'Changes stay in this tab until you save the draft. Publishing is separate.':'No times will change.')+'</p>'+
  (plan.locks.length?'<h3>Fixed slots</h3><ul class="bulk-list">'+plan.locks.map(lock=>
   '<li class="tile"><h3>'+esc(lock.name)+'</h3>'+slotText(lock.slot)+
   (lock.wait?'<p class="warn">'+lock.wait+' min wait beyond the required gap</p>':'')+'</li>').join('')+'</ul>':'')+
  (count?'<h3>Unlocked changes</h3>'+slotChanges(plan.changes)+
   '<div class="buttons">'+btn('close','Cancel')+btn('confirmFit','Apply '+count+(count===1?' change':' changes'),'main')+'</div>':''));
 pop.scrollTop=0;
 $('#dlgtitle').tabIndex=-1;
 $('#dlgtitle').focus();
}
function placeArtist(command,confirmed=false){
 const plan=planRound(d.artists,command);
 if(confirmed&&(!pendingSlot||pendingSlot.source!==d||!plan?.review||
    JSON.stringify(plan.changes)!==JSON.stringify(pendingSlot.changes))){
  throw Error('The slots changed. Close this review and check the current draft.');
 }
 if(!plan){pop.close();return}
 if(plan.review&&!confirmed){
  pendingSlot={source:d,command,changes:plan.changes};
  const clear=command.kind==='move';
  modal(clear?'Clear this set time?':'Exchange these slots?',
   '<p class="warn">'+(clear?'This move clears the existing time. You will need to enter a new time before publishing the schedule.':
    'Each artist takes the other position and its set time, including any unset times.')+'</p>'+
   '<p>Melbourne time. Changes stay in this tab until you save the draft.</p>'+
   slotChanges(plan.changes)+
   '<div class="buttons">'+btn('close','Cancel')+btn('confirmSlot',clear?'Clear time and move':'Swap slots','main')+'</div>');
  pop.scrollTop=0;
  $('#dlgtitle').tabIndex=-1;
  $('#dlgtitle').focus();
  return;
 }
 pendingSlot=null;
 d.artists=plan.artists;
 dirty=JSON.stringify(d)!==JSON.stringify(state.draft);
 $('#savebar').innerHTML=saveControls();
 if(pop.open)pop.close();
 rounds();
 focusArtist(command.id);
 if(confirmed)notice(dirty?'Slots updated in this tab. Save draft when ready.':'Matches the saved draft.');
}
function slotCard(a,i,group){
 const arrow=(kind,label,glyph,other)=>btn(kind,glyph,'mini',a.id,
  'aria-label="Move '+esc(a.name)+' '+label+'"'+(!other||other.locked||a.locked?' disabled':''));
 return '<div class="slot" draggable="'+(!a.locked)+'" data-dj="'+a.id+'"><strong>'+esc(a.name)+'</strong>'+
  '<small>'+(a.locked?'Locked \u00b7 ':'')+esc(stamp(a.start))+'</small><div class="buttons">'+
  arrow('up','up','\u2191',group[i-1])+arrow('down','down','\u2193',group[i+1])+
  btn('place','Edit','mini',a.id,'aria-label="Edit placement for '+esc(a.name)+'"'+(a.locked?' disabled':''))+'</div></div>';
}
function rounds(){
 const free=d.artists.filter(a=>!a.round);
 $('#view').innerHTML=heading('Round builder','Tap a DJ to place them, or drag them into a round.')+
 '<div class="roundRail">'+[1,2,3,4,5].map(i=>{
  const n=d.artists.filter(a=>a.round===i).length;
  return '<button data-locate="'+i+'">R'+i+'<span class="seats">'+Array.from({length:5},(_,j)=>'<i class="'+(j<n?'taken':'')+'"></i>').join('')+'</span><small>'+(n===5?'Full':(5-n)+' open')+'</small></button>';
 }).join('')+'</div><div class="card" data-group="0"><div class="row mb"><h3>Unassigned · '+free.length+'</h3>'+jump('times','Set times <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 14 14 2M3 2h11v11"/></svg>')+'</div><div class="pool">'+
 (free.map(a=>btn('place',esc(a.name),'',a.id,'draggable="'+(!a.locked)+'" data-dj="'+a.id+'"'+(a.locked?' disabled':''))).join('')||'<span class="accent">All DJs assigned</span>')+'</div></div>'+
 '<div class="slots">'+[1,2,3,4,5].map(i=>{
  const list=d.artists.filter(a=>a.round===i);
  return '<section class="group" data-group="'+i+'"><div class="row"><b class="tag">Round '+i+'</b><b class="'+(list.length===5?'accent':'muted')+'">'+list.length+'/5</b></div>'+
   list.map(slotCard).join('')+
   (list.length<5?btn('pick','+ Assign','',i):'')+'</section>';
 }).join('')+'</div><p class="muted">Arrows swap positions and set times. Locks protect fixed slots. Guests see alphabetical groups until set times are published.</p>';
 all('[data-locate]').forEach(b=>b.onclick=()=>{
  const group=$('section[data-group="'+b.dataset.locate+'"]');
  group.tabIndex=-1;group.focus({preventScroll:true});group.scrollIntoView({block:'center'});
 });
 if(free.length){
  $('.pool').insertAdjacentHTML('beforebegin','<input class="mb" type="search" id="findFree" aria-label="Find unassigned DJ" placeholder="Find an unassigned DJ"><p id="poolMatch" role="status"></p>');
  $('#findFree').oninput=e=>{
   const q=e.target.value.toLowerCase().trim();
   all('.pool button').forEach(b=>b.hidden=!b.textContent.toLowerCase().includes(q));
   $('#poolMatch').textContent=$('.pool button:not([hidden])')?'':'No matching DJ';
  };
 }
 let dragging=null;
 const format='application/x-showdown-artist';
 all('[data-dj]').forEach(el=>{
  el.ondragstart=e=>{
   if(!el.draggable||busy||pop.open){e.preventDefault();return}
   dragging=el.dataset.dj;
   e.dataTransfer.setData(format,dragging);
   e.dataTransfer.effectAllowed='move';
  };
  el.ondragend=()=>{dragging=null};
 });
 all('[data-group]').forEach(el=>{
  el.ondragover=e=>{if(dragging)e.preventDefault()};
  el.ondrop=e=>{
   e.preventDefault();
   const id=dragging;dragging=null;
   if(!id||busy||pop.open||e.dataTransfer.getData(format)!==id)return;
   try{placeArtist({kind:'move',id,round:+el.dataset.group})}catch(ex){err(ex)}
  };
 });
}
function placement(a){
 const others=Object.fromEntries(d.artists.filter(x=>x.id!==a.id&&!x.locked).map(x=>[x.id,x.name+(x.round?' · R'+x.round:' · Unassigned')]));
 modal(a.name,'<label>Place in'+select('newRound',roundChoices,a.round||'')+'</label>'+btn('move','Move artist','main',a.id)+
 '<label>Or exchange slots with'+select('other',{'':'Choose an artist',...others},'')+'</label>'+btn('swap','Swap both placements and times','',a.id));
}
const mins=m=>Number.isInteger(m)?String(Math.floor((m+1020)%1440/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0'):'';
function minutes(v){if(!v)return undefined;const [h,m]=v.split(':').map(Number);return (h*60+m-1020+1440)%1440}
const knobNames={length:'Set length',change:'Changeover',reset:'Round reset',welcome:'Welcome',awards:'Awards'};
// Keep schedule controls and the open validation disclosure mounted while
// editing. Replacing them on every change loses focus, scroll and pending clicks.
const inVenue=m=>Number.isInteger(m)&&m>=0&&m<=540;
const validSet=a=>inVenue(a.start)&&inVenue(a.end)&&a.end>a.start;
function setRowStatus(row,a,checks){
 const label=key=>a[key]!=null&&!inVenue(a[key])?'Outside venue hours':stamp(a[key]);
 const backwards=inVenue(a.start)&&inVenue(a.end)&&a.end<=a.start;
 const timeText=label('start')+' to '+label('end')+(backwards?' · End must be after start':'');
 const timeDescription=row.querySelector('small');
 if(timeDescription.textContent!==timeText)timeDescription.textContent=timeText;
 const warning=row.querySelector('[data-schedule-warning]'),description=warning.querySelector('span');
 const targetFields=new Set(checks.flatMap(c=>c.targets.filter(t=>t.id===a.id).map(t=>t.field)));
 const text=checks.length?checks.length+' '+(checks.length===1?'check':'checks')+' · '+checks[0].message+
  (checks.length>1?' · '+(checks.length-1)+' more':''):'';
 warning.hidden=!checks.length;
 if(description.textContent!==text)description.textContent=text;
 const base='schedule-'+a.id,desc=base+(checks.length?' schedule-warning-'+a.id:'');
 row.querySelectorAll('[data-time]').forEach(el=>{
  const value=a[el.dataset.time],invalid=targetFields.has(el.dataset.time)||value!=null&&!inVenue(value)||(el.dataset.time==='end'&&backwards);
  if(invalid)el.setAttribute('aria-invalid','true');else el.removeAttribute('aria-invalid');
  el.setAttribute('aria-describedby',desc);
 });
 row.querySelector('[type=checkbox]').setAttribute('aria-describedby',desc);
}
function scheduleKey(check){return JSON.stringify([check.kind,check.targets])}
function scheduleTarget(target){
 const a=target.id&&byId(target.id);
 if(target.field==='name')return {action:'scheduleArtist',value:a.id,label:'Review name: '+a.name};
 if(a&&!allGroups.includes(a.round))return {action:'scheduleGroup',value:a.id,label:'Assign group: '+a.name};
 if(target.field==='rounds')return {action:'go',value:'rounds',label:'Edit groups'};
 if(a)return {action:'scheduleFocus',value:JSON.stringify(a.locked?{id:a.id,field:'lock'}:target),
  label:(a.locked?'Locked slot':target.field==='start'?'Start':'End')+': '+a.name};
 return {action:'scheduleFocus',value:JSON.stringify(target),label:'Timing: '+knobNames[target.field]};
}
function scheduleList(checks,list=$('#scheduleErrorList')){
 const next=new Set();
 const existing=new Map([...list.children].map(li=>[li.dataset.key,li]));
 for(const [i,check] of checks.entries()){
  const key=scheduleKey(check);next.add(key);
  const li=existing.get(key)||document.createElement('li');
  li.dataset.key=key;li.tabIndex=-1;
  const actions=check.targets.map(scheduleTarget).filter((t,i,list)=>list.findIndex(x=>x.value===t.value&&x.action===t.action)===i);
  // Native time changes can arrive on blur. Keep matching jump controls
  // mounted while changing only the message (e.g. the overlap in minutes).
  if(!li.firstChild)li.innerHTML='<p></p><div class="buttons"></div>';
  if(li.firstChild.textContent!==check.message)li.firstChild.textContent=check.message;
  const signature=JSON.stringify(actions);
  if(li._signature!==signature){
   li.lastChild.innerHTML=actions.map(t=>btn(t.action,esc(t.label),'',t.value)).join('');
   li._signature=signature;
  }
  if(list.children[i]!==li)list.insertBefore(li,list.children[i]||null);
 }
 for(const li of [...list.children])if(!next.has(li.dataset.key))li.remove();
}
function focusSchedule(el){
 if(!el)return;
 el.focus({preventScroll:true});el.scrollIntoView({block:'center',inline:'nearest'});
}
function timingIssue(k){
 const [lo,hi]=knobs[k],value=d[k];
 return !Number.isInteger(value)||value<lo||value>hi?knobNames[k]+' needs '+lo+' to '+hi+' whole minutes.':'';
}
function timingChecks(){
 return Object.keys(knobs).flatMap(field=>{
  const message=timingIssue(field);
  return message?[{kind:'budget-'+field,message,targets:[{field}]}]:[];
 });
}
function stats(){
 const timingErrors=timingChecks();
 all('[data-knob]').forEach(el=>{
  if(timingIssue(el.name))el.setAttribute('aria-invalid','true');
  else el.removeAttribute('aria-invalid');
 });
 const left=540-d.length*25-d.change*20-d.reset*5-d.welcome-d.awards;
 const errors=[...timingErrors,...issueDetails(d,'times')];
 const budget=$('#scheduleBudgetValue');
 $('#scheduleBudgetLabel').textContent=timingErrors.length?'Time budget unavailable':'If all sets are '+d.length+' min';
 budget.textContent=timingErrors.length?'Check timing inputs':left<0?-left+' min over':left+' min spare';
 budget.className=timingErrors.length||left<0?'warn':'accent';
 $('#scheduleSets').textContent=d.artists.filter(validSet).length+' / 25';
 const map=$('#runMap');
 if(map){
  const sets=d.artists.filter(validSet).sort((a,b)=>a.start-b.start);
  const parts=[['Sets',25*d.length],['Changeovers',20*d.change],['Resets',5*d.reset],['Opening & awards',d.welcome+d.awards]];
  map.innerHTML=(timingErrors.length?'':'<div class="parts">'+parts.map(([label,m])=>'<div><b>'+m+' min</b><small>'+label+'</small></div>').join('')+'</div>')+
   (sets.length?'<div class="row"><small>5 pm</small><small>9.30 pm</small><small>2 am</small></div><div class="runTrack">'+sets.map(a=>'<i style="left:'+a.start/5.4+'%;width:'+(a.end-a.start)/5.4+'%" title="'+esc(a.name)+'"></i>').join('')+'</div>':'');
 }
 const details=$('#scheduleErrors'),ready=$('#scheduleReady'),status=$('#scheduleStatus');
 details.hidden=!errors.length;ready.hidden=!!errors.length;
 $('#scheduleErrorCount').textContent=errors.length+' timing or approval checks · review before publishing';
 const announcement=errors.length?errors.length+' timing or approval '+(errors.length===1?'check':'checks')+' remaining.':'No timing or approval checks remaining.';
 if(status.textContent!==announcement)status.textContent=announcement;
 scheduleList(errors);
 const byRow=new Map();
 for(const check of errors)for(const id of new Set(check.targets.filter(t=>t.id&&(t.field==='start'||t.field==='end')).map(t=>t.id))){
  if(!byRow.has(id))byRow.set(id,[]);
  byRow.get(id).push(check);
 }
 all('[data-set]').forEach(row=>{
  const a=byId(row.dataset.set),checks=byRow.get(a.id)||[];
  setRowStatus(row,a,checks);
  row.querySelector('[data-act=scheduleReview]').dataset.val=checks.length?scheduleKey(checks[0]):'';
 });
 ready.textContent=errors.length?'':'Timetable fits · '+(540-Math.max(...d.artists.map(a=>a.end))-d.awards-d.reset)+' minutes spare after final checks and awards';
}
function scheduleChanged(){
 // Once dirty the save controls are already present. Do not recreate them
 // on a later field change or swallow a click on Save during native blur.
 if(!dirty)mark();
 stats();
}
function times(){
 const allocated=d.artists.filter(a=>a.round);
 $('#view').innerHTML=heading('Set times','Saturday 23 January 5 pm to Sunday 24 January 2 am, Melbourne time. Enter minutes below.',jump('rounds','Edit groups'))+
 '<div class="card stack"><div class="timings">'+Object.entries(knobs).map(([k,[lo,hi]])=>input(knobNames[k],k,d[k],'type="number" data-knob min="'+lo+'" max="'+hi+'"')).join('')+'</div><div id="budget"><div class="row"><div><span class="eyebrow" id="scheduleBudgetLabel"></span><h2 id="scheduleBudgetValue"></h2></div><div><span class="eyebrow">Sets entered</span><h2 id="scheduleSets"></h2></div>'+btn('arrange','Fit unlocked sets','main')+'</div>'+
 '<div id="runMap"></div><p class="muted mt">25 performances, 20 changes and five resets including final checks. The estimate excludes custom lengths and locked delays.</p></div>'+
 '<div id="checks"><details id="scheduleErrors" class="errors" hidden><summary id="scheduleErrorCount"></summary><ul id="scheduleErrorList" class="mt timing-check-list"></ul></details><p id="scheduleStatus" class="sr-schedule" role="status" aria-live="polite" aria-atomic="true"></p><p id="scheduleReady" class="accent" hidden></p></div></div>'+
 (!allocated.length?'<div class="card"><h3>Waiting for round groups</h3><p class="muted mt">Assign the 25 DJs before fitting their sets. You can test the time budget above now.</p></div>':'')+
 [1,2,3,4,5].map(i=>{
  const group=allocated.filter(a=>a.round===i);if(!group.length)return '';
  return '<div class="card"><div class="row mb"><h3>Round '+i+'</h3><span class="tag">Start &nbsp; / &nbsp; End &nbsp; / &nbsp; Lock</span></div>'+
   group.map(a=>'<div class="set" data-set="'+a.id+'"><strong>'+esc(a.name)+'<small id="schedule-'+a.id+'"></small></strong>'+
   ['start','end'].map(k=>'<input type="time" aria-label="'+esc(a.name)+' '+k+'" aria-describedby="schedule-'+a.id+'" value="'+mins(a[k])+'" data-time="'+k+'" '+(a.locked?'disabled':'')+'>').join('')+
   '<label class="check"><input type="checkbox" aria-label="Lock '+esc(a.name)+'" '+(a.locked?'checked':'')+'></label>'+
   '<div class="schedule-row-warning" data-schedule-warning hidden><span id="schedule-warning-'+a.id+'"></span>'+
   btn('scheduleReview','Review set checks','','','aria-label="Review set checks for '+esc(a.name)+'"')+'</div></div>').join('')+'</div>';
 }).join('')+
 '<div class="buttons">'+btn('sheet','Review private running sheet')+jump('publish','Go to publisher')+'</div>';
 if(allocated.length){
  $('#checks').insertAdjacentHTML('afterend','<label>Jump to set'+select('locateSet',Object.fromEntries([['','Choose a DJ'],...allocated.map(a=>[a.id,'R'+a.round+' · '+a.name+(a.locked?' · Locked':'')])]),'')+'</label>');
  $('[name=locateSet]').onchange=e=>{
   const row=all('[data-set]').find(r=>r.dataset.set===e.target.value);if(!row)return;
   row.tabIndex=-1;(row.querySelector('input:not(:disabled)')||row).focus();row.scrollIntoView({block:'center'});e.target.value='';
  };
 }
 all('[data-knob]').forEach(el=>el.oninput=()=>{d[el.name]=el.valueAsNumber;scheduleChanged()});
 all('[data-set]').forEach(row=>{
  const a=byId(row.dataset.set);
  const inputs=[...row.querySelectorAll('[data-time]')];
  row.querySelector('[type=checkbox]').onchange=e=>{
   a.locked=e.target.checked;
   inputs.forEach(el=>el.disabled=a.locked);
   scheduleChanged();
  };
  inputs.forEach(el=>el.onchange=()=>{
   a[el.dataset.time]=minutes(el.value);
   scheduleChanged();
  });
 });stats();
}
let pendingSheet=null;
function crewSheetRows(){
 const label=value=>value==null?'Unset':inVenue(value)?stamp(value):'Outside venue hours';
 return d.artists.slice().sort((a,b)=>(validSet(a)?a.start:999)-(validSet(b)?b.start:999)).map(a=>({
  time:label(a.start)+' to '+label(a.end)+(validSet(a)?'':' · NOT A VALID SET'),
  artist:a.name,round:roundChoices[a.round||''],locked:a.locked,notes:crewNotes(a.notes)
 }));
}
function crewSheetCurrent(plan){
 return pendingSheet===plan&&pop.open&&!!$('#crewSheetReview')&&state===plan.base&&d===plan.source&&
  state.actor===plan.actor&&state.version===plan.version&&dirty===plan.dirty&&JSON.stringify(d)===plan.snapshot;
}
function crewSheetMarkup(plan){
 const title=rehearsal?'REHEARSAL / SAMPLE PRIVATE CREW DRAFT':'SHOWDOWN / PRIVATE CREW DRAFT';
 const status=plan.planning?'PLANNING ONLY — NOT READY FOR USE':'PRIVATE DRAFT — NOT A PUBLIC SCHEDULE';
 const context='Melbourne (AEDT) · Sat 23 Jan – Sun 24 Jan 2027 · Draft '+plan.version+(plan.dirty?' + unsaved':'')+' · Reviewed '+when(plan.reviewed);
 const checks=plan.warnings.length?'<ul class="crew-warnings">'+plan.warnings.map(w=>'<li>'+esc(w)+'</li>').join('')+'</ul>':'<p>No timing or name-approval issues found in this snapshot.</p>';
 const rows=plan.rows.map(row=>'<tr data-crew-row><td>'+esc(row.time)+'</td><th scope="row">'+esc(row.artist)+
  '<small>'+esc(row.round)+(row.locked?' · Locked':'')+'</small></th><td>'+esc(row.notes)+'</td></tr>').join('');
 return '<table class="crew-table"><thead><tr><th colspan="3" class="crew-title">'+esc(title)+'<strong>'+esc(status)+'</strong>'+
  '<small>'+esc(context)+'</small><small>'+esc(plan.freshness)+'</small></th></tr>'+
  '<tr class="crew-columns"><th scope="col">Melbourne set time</th><th scope="col">Artist / round</th><th scope="col">Crew notes</th></tr></thead>'+
  '<tbody><tr class="crew-checks"><td colspan="3"><strong>'+plan.valid+' / '+plan.rows.length+' valid time ranges · '+plan.locked+' locked</strong>'+
  checks+'<p>Private snapshot only. Confirm the current plan with both organisers before use. Keep notes secure. Printing does not save or publish.</p></td></tr>'+rows+'</tbody></table>';
}
async function sheet(){
 const base=state;
 const plan={base,source:d,actor:base.actor,version:base.version,dirty,snapshot:JSON.stringify(d),
  valid:d.artists.filter(validSet).length,locked:d.artists.filter(a=>a.locked).length,rows:crewSheetRows(),
  warnings:[...Object.keys(knobs).map(k=>timingIssue(k)).filter(Boolean),...issues(d,'times')]};
 if(dirty)plan.warnings.unshift('Unsaved edits: this copy differs from the last saved draft.');
 pendingSheet=plan;
 modal('Review private running sheet','<div id="crewSheetReview"><p role="status">Checking saved draft…</p></div>');
 try{
  const next=await api('load');
  if(!crewSheetCurrent(plan))return;
  if(next.actor&&next.actor!==plan.actor)throw Object.assign(Error('The signed-in owner changed.'),{code:'OWNER_CHANGED'});
  checkWorkspaceRead(next,base);
  if(next.version!==plan.version){
   plan.freshness='Saved draft '+next.version+' is newer. This tab still has draft '+plan.version+'.';
   plan.warnings.unshift('Another organiser saved a newer version. Compare the drafts before relying on this copy.');
  }else plan.freshness='Saved draft '+plan.version+' checked '+when(Date.now())+' Melbourne time.';
 }catch(ex){
  if(!crewSheetCurrent(plan))return;
  if(ex.status===401||ex.status===403||ex.code==='OWNER_CHANGED'){
   pendingSheet=null;
   if(ex.status===403&&ex.code!=='OWNER_CHANGED'){modal('Access unavailable','<p>Owner access could not be verified. No private sheet was printed.</p>');return}
   throw ex;
  }
  plan.freshness='Saved draft could not be checked.';
  plan.warnings.unshift('Connection or saved version unavailable. This copy may be out of date.');
 }
 if(!crewSheetCurrent(plan))return;
 plan.planning=!!plan.warnings.length;plan.reviewed=Date.now();
 plan.html=crewSheetMarkup(plan);
 $('#crewSheetReview').innerHTML='<p role="status">'+(plan.planning?'Planning copy only. Review the warnings below.':'Saved draft checked. Review the private snapshot below.')+'</p>'+plan.html+'<div class="buttons">'+
  btn('printCrewSheet',plan.planning?'Print planning copy':'Print private draft','main')+btn('close','Cancel')+'</div>';
}
function printCrewSheet(){
 const plan=pendingSheet;
 if(!plan?.html||!crewSheetCurrent(plan))throw Error('This review has changed. Close and review the current running sheet again.');
 const sheet=document.createElement('div');sheet.id='printsheet';sheet.innerHTML=plan.html;
 document.body.append(sheet);
 try{window.print()}finally{sheet.remove()}
 pendingSheet=null;pop.close();
}
const publicTime=t=>t?stamp((Date.parse(t)-Date.parse('2027-01-23T06:00:00Z'))/60000):'';
function diff(next,live){
 const diffs=[];
 if(next.stage!==live.stage)diffs.push('Visibility · '+live.stage+' → '+next.stage);
 if(next.notice!==live.notice)diffs.push('Announcement · '+(next.notice||'removed'));
 for(const a of next.artists){
  const old=live.artists.find(x=>x.id===a.id);
  if(!old){diffs.push('Add '+a.name);continue}
  const keys=[...new Set([...Object.keys(a),...Object.keys(old)])].filter(k=>a[k]!==old[k]);
  if(keys.length)diffs.push(a.name+' · '+keys.map(k=>['start','end'].includes(k)?k+' '+(publicTime(old[k])||'hidden')+' → '+(publicTime(a[k])||'hidden'):k==='round'?'round '+(old.round||'hidden')+' → '+(a.round||'hidden'):k).join(', '));
 }
 for(const a of live.artists)if(!next.artists.some(x=>x.id===a.id))diffs.push('Remove '+a.name);
 return diffs;
}
function preview(pub){
 if(pub.stage==='hidden')return '<p class="warn">The public lineup, profiles, set times and portraits will be hidden.</p>';
 return '<div class="tile mb" data-preview-notice '+(pub.notice?'':'hidden')+'>'+esc(pub.notice)+'</div>'+pub.artists.map(a=>'<details><summary class="line"><b>'+esc(a.name)+'</b><small>'+(a.round?'Round '+a.round+' · ':'')+(a.start?publicTime(a.start)+' to '+publicTime(a.end):'Times hidden')+'</small></summary><div class="tile stack tight">'+
 (a.photo?'<img loading="lazy" width="140" alt="Approved portrait" data-picture="'+a.photo.split('=')[1]+'">':'')+
 Object.entries(labels).filter(([k])=>a[k]&&k!=='name').map(([k,l])=>'<div><span class="tag">'+l+'</span><p>'+esc(a[k])+'</p></div>').join('')+(!a.bio&&!a.genres&&!a.photo?'<p>Artist card · no bio or image</p>':'')+'</div></details>').join('');
}
// Native details hide an image visually, but loading=lazy does not defer
// a JavaScript API request. Fetch only when its enclosing review is open.
function portraitVisible(el){
 return el.isConnected&&!el.closest('details:not([open]),dialog:not([open]),[hidden]');
}
async function showPortrait(el,retrying=false){
 if(!portraitVisible(el)||el.hasAttribute('src')||el.dataset.loading||(!retrying&&el.dataset.failed))return;
 const id=el.dataset.picture,scope=portraitJobs,active=()=>portraitVisible(el)&&id===el.dataset.picture;
 const label=el.dataset.portraitLabel||el.alt;el.dataset.portraitLabel=label;
 const retry=el._portraitRetry,returnFocus=retrying&&document.activeElement===retry;
 el.dataset.loading='true';el.alt='Loading '+label;
 if(retry)retry.disabled=true;
 try{
  const jpeg=await readPortrait(id,active);
  if(!active())return;
  if(scope!==portraitJobs)throw Error('Portrait read cancelled.');
  el.src='data:image/jpeg;base64,'+jpeg;el.alt=label;delete el.dataset.failed;
  if(returnFocus&&(document.activeElement===retry||document.activeElement===document.body)){
   el.tabIndex=-1;el.focus({preventScroll:true});
  }
  if(retry)retry.hidden=true;
 }catch{
  if(!active())return;
  el.alt='Image preview unavailable';el.dataset.failed='true';
  const button=retry||document.createElement('button');
  if(!retry){
   button.type='button';button.textContent='Retry portrait';button.setAttribute('aria-label','Retry '+label);
   button.onclick=()=>void showPortrait(el,true);
   el._portraitRetry=button;el.insertAdjacentElement('afterend',button);
  }
  button.hidden=false;button.disabled=false;
  if(returnFocus&&document.activeElement===document.body)button.focus({preventScroll:true});
 }finally{
  delete el.dataset.loading;
  if(retry)retry.disabled=false;
 }
}
function portraits(scope=document){
 scope.querySelectorAll('[data-picture]').forEach(el=>void showPortrait(el));
}
document.addEventListener('toggle',e=>{
 if(e.target instanceof HTMLDetailsElement&&e.target.open&&e.target.isConnected)portraits(e.target);
},true);
function groupPicker(){
 if(stage!=='rounds')return '';
 return '<div class="tile stack tight"><div class="row"><b>Rounds visible to guests</b>'+btn('allRounds',groups.length===5?'Clear selection':'Select all','mini')+'</div>'+
 '<div class="expose">'+allGroups.map(n=>'<label><input type="checkbox" data-reveal="'+n+'" '+(groups.includes(n)?'checked':'')+'><span>Round '+n+'</span><small>'+d.artists.filter(a=>a.round===n).length+' / 5 DJs</small></label>').join('')+'</div>'+
 '<small>Only checked groups will appear. Everyone else stays on the lineup without a round or time.</small></div>';
}
function reviewLinks(plan,final=false){
 if(!plan.rows.length)return '';
 if(plan.withdrawal)return '<p class="warn">Withdrawing the lineup hides all '+plan.removed+' public artist links.</p>';
 const counts=[plan.removed+' removed',plan.replaced+' replaced',plan.added+' added'].join(' \u00b7 ');
 const rows=plan.rows.map(({id,field,from,to,name,previous})=>
  '<li class="tile link-change"><h3>'+esc(name)+'</h3>'+
  (previous&&previous!==name?'<small>Currently listed as '+esc(previous)+'</small>':'')+
  '<p><b>'+esc(labels[field])+'</b> \u00b7 '+(!to?'Removed':from?'Replaced':'Added')+'</p>'+
  '<div class="bulk-diff"><span><small>Public now</small><bdi>'+esc(from||'Currently blank')+'</bdi></span>'+
  '<span><small>After release</small><bdi>'+esc(to||'Will disappear from the public profile')+'</bdi></span></div>'+
  (!to&&!final&&byId(id)?'<div class="row"><small>'+(!byId(id)[field]?'The draft has no link.':!byId(id).profileOK?'The profile needs approval.':'This release excludes the link.')+'</small>'+btn('edit','Check profile','mini',id)+'</div>':'')+'</li>'
 ).join('');
 const title='<b class="'+(plan.confirm?'warn':'accent')+'">Artist links</b> <span>'+counts+'</span>';
 const list='<ul class="bulk-list link-list">'+rows+'</ul>';
 if(!final)return '<details class="mt link-details"><summary>'+title+'</summary>'+list+'</details>';
 return '<section class="stack tight"><div>'+title+'</div>'+list+
  (plan.confirm?check('I reviewed the public links being removed or replaced.','approveLinks',false):'')+'</section>';
}

function reviewProfilesForRelease(plan,final=false){
 if(!plan.artists.length)return '';
 if(plan.withdrawal)return '<p class="warn">Withdrawing the lineup hides public profile details and portraits.</p>';
 const counts=[plan.removed+' removed',plan.replaced+' replaced',plan.added+' added'].join(' \u00b7 ');
 const label=k=>k==='photo'?'Portrait':labels[k];
 const value=(k,v,side,name)=>{
  if(!v)return 'Not public';
  if(k!=='photo')return '<bdi>'+esc(v)+'</bdi>';
  const id=/^https:\/\/showdownaus\.com\/api\/portrait\?id=([a-f0-9]{64})$/.exec(v)?.[1];
  return id?'<img data-review-picture="'+id+'" alt="'+esc(side+' portrait for '+name)+'" width="120" height="120" style="display:block;max-width:100%;height:auto">':
   'Portrait preview unavailable';
 };
 const rows=plan.artists.map(a=>'<li class="tile profile-change"><details class="link-details" data-profile-review><summary><b>'+esc(a.name)+'</b> \u00b7 '+a.changes.length+' changed field'+(a.changes.length===1?'':'s')+'</summary>'+
  a.changes.map(({field,from,to})=>'<p><b>'+esc(label(field))+'</b> \u00b7 '+(!to?'Removed':from?'Replaced':'Added')+'</p>'+
   '<div class="bulk-diff"><span><small>Public now</small>'+value(field,from,'Current',a.name)+'</span>'+
   '<span><small>After release</small>'+value(field,to,'Proposed',a.name)+'</span></div>').join('')+'</details></li>').join('');
 const title='<b class="'+(plan.confirm?'warn':'accent')+'">Artist profile details</b> <span>'+counts+' \u00b7 '+plan.artists.length+' artist'+(plan.artists.length===1?'':'s')+'</span>';
 const list='<p class="muted">Expand a card to compare public text and portraits. Links are reviewed separately.</p><ul class="bulk-list link-list">'+rows+'</ul>';
 if(!final)return '<details class="mt link-details"><summary>'+title+'</summary>'+list+'</details>';
 return '<section class="stack tight"><div>'+title+'</div>'+list+
  (plan.confirm?check('I reviewed the public profile details and portraits being removed or replaced.','approveProfiles',false):'')+'</section>';
}

function mountProfileReview(scope){
 scope.querySelectorAll('[data-profile-review]').forEach(details=>{
  details.addEventListener('toggle',()=>{
   if(!details.open)return;
   details.querySelectorAll('[data-review-picture]').forEach(img=>{
    img.dataset.picture=img.dataset.reviewPicture;delete img.dataset.reviewPicture;
   });
   portraits(details);
  });
 });
}

function withheldReview(plan){
 if(!plan.artists.length)return '';
 const counts=[plan.profiles?plan.profiles+' artist'+(plan.profiles===1?' has':'s have')+' profile details held by approval':'',
  plan.portraits?plan.portraits+' portrait'+(plan.portraits===1?' is':'s are')+' held by approval':''].filter(Boolean);
 return '<details class="mt link-details"><summary><b class="warn">Not included in this release</b> \u00b7 '+plan.artists.length+' artist'+(plan.artists.length===1?'':'s')+'</summary>'+
  '<p>'+esc(counts.join('. '))+'. These private draft values will not appear in the public preview. Portraits require both profile and image approval.</p>'+
  '<ul class="bulk-list link-list">'+plan.artists.map(a=>'<li class="tile"><b>'+esc(a.name)+'</b> \u00b7 '+[a.profile?'Profile details held':'',a.portrait?'Portrait held':''].filter(Boolean).join(' / ')+'</li>').join('')+'</ul></details>';
}

async function checkFeeds(saved=false,recoveryMessage=''){
 const result=$('#feedResult'),button=$('#verifyFeeds'),details=$('#portraitIssues'),pub=state.published;
 const prefix=(recoveryMessage?recoveryMessage+' ':'')+(rehearsal?'Rehearsal ':'')+'Revision '+pub.revision+(saved?' saved. ':'. ');
 const active=()=>result.isConnected&&state?.published===pub;
 result.dataset.result='checking';result.className='muted';
 result.textContent=prefix+'Checking guest and poster feeds\u2026';
 details.hidden=true;details.open=false;details.querySelector('ul').textContent='';
 button.disabled=true;
 try{
  let {guide,poster}=await verifyPublicFeeds(pub),media=null,portraitStatus='No public portraits in this release.';
  if(!active())return;
  if(guide!=='matched')portraitStatus='Portraits not checked until the guest feed matches.';
  else if(pub.stage!=='hidden'&&pub.artists.some(a=>a.photo)){
   const progress=(done,total)=>{if(active())result.textContent=prefix+'Guest feed matched. Poster '+poster+'. Checking public portraits '+done+'/'+total+'\u2026'};
   progress(0,pub.artists.filter(a=>a.photo).length);
   media=await verifyPublicPortraits(pub,fetch,{active,progress});
   if(!active())return;
   // Do not claim the images are current if a different public revision
   // arrived during the bounded media reads. Never repeat a publish action.
   result.textContent=prefix+'Rechecking the guest revision\u2026';
   guide=await verifyPublicGuide(pub);
   if(!active())return;
   if(guide!=='matched'){media=null;portraitStatus='Portrait checks not confirmed: guest feed changed or became unavailable.'}
   else{
    portraitStatus='Portraits '+media.verified+'/'+media.total+' verified.';
    if(media.issues.length){
     details.querySelector('ul').innerHTML=media.issues.map(x=>'<li><b>'+esc(x.name)+'</b> \u00b7 '+esc(x.status)+'</li>').join('');
     details.hidden=false;details.open=true;
    }
   }
  }
  const ok=guide==='matched'&&poster==='matched'&&(!media||media.ok);
  result.dataset.result=ok?'ok':'warning';result.className=ok?'accent':'warn';
  result.textContent=prefix+'Guest feed '+guide+'. Poster '+poster+'. '+portraitStatus+' '+
   (ok?'Devices refresh separately.':'Check again or refresh Backstage before another release.');
 }catch{
  if(active()){result.dataset.result='warning';result.className='warn';result.textContent=prefix+'Public check could not complete. Check again.'}
 }finally{if(active())button.disabled=false}
}
const publicationStorageError='This browser cannot keep a publication receipt. No publication was sent. Allow session storage and review again.';
function publicationPendingMessage(){
 return pendingPublication?.cleanupBlocked?
  'The browser could not clear the receipt. Allow session storage, then check the saved release and public feeds before another publication.':
  'A publication receipt needs checking in this tab. Check the saved release and public feeds before another publication.';
}
function checkPublicationStorage(){
 if(pendingPublication){publicationStorageBlocked=false;return}
 try{
  pendingPublication=readPublicationReceipt(window.sessionStorage,state.actor);
  if(!pendingPublication)probePublicationStorage(window.sessionStorage);
  publicationStorageBlocked=false;
 }catch{publicationStorageBlocked=true}
}
function syncPublicationStorageUI(){
 const status=$('#publicationStorageStatus');
 if(!status)return;
 status.hidden=!publicationStorageBlocked;
 for(const b of all('#view [data-act=selectProfiles],#view [data-act=confirmRelease]')){
  b.disabled=publicationStorageBlocked;
  if(publicationStorageBlocked)b.setAttribute('aria-describedby','publicationStorageMessage');
  else b.removeAttribute('aria-describedby');
 }
}
function publicationReviewReady(){
 checkPublicationStorage();syncPublicationStorageUI();
 if(pendingPublication){publicationRecovery();return false}
 if(publicationStorageBlocked)throw Error(publicationStorageError);
 return true;
}
function publish(){
 checkPublicationStorage();
 const live=state.published;
 $('#view').innerHTML=heading('Publisher','Review the exact fields guests will see. Selecting an earlier stage hides anything from the later stages.')+
 '<div class="card stack"><div class="row"><div><span class="eyebrow">Currently public · revision '+live.revision+'</span><h2>'+esc(stageTitle(live))+'</h2></div><a class="btn" href="/lineup/" target="_blank" rel="noopener">Guest page <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 14 14 2M3 2h11v11"/></svg></a></div>'+
 '<div class="feed-check"><p id="feedResult" role="status" aria-live="polite">Compare the saved public revision with both feeds and verify released portraits.</p>'+
 '<button id="verifyFeeds" type="button">Check public release</button></div>'+
 (pendingPublication?'<section id="pendingPublication" class="tile stack tight"><p class="warn" role="status">'+esc(publicationPendingMessage())+'</p>'+btn('openPublicationCheck','Check publication','main')+'</section>':'')+
 '<section id="publicationStorageStatus" class="tile stack tight"'+(publicationStorageBlocked?'':' hidden')+'><p id="publicationStorageMessage" class="warn" role="status">Publishing is paused. This browser cannot keep a publication receipt. Private draft editing and public checks still work. Allow session storage, then check again.</p>'+btn('retryPublicationStorage','Check browser storage','main')+'</section>'+
 '<details id="portraitIssues" class="link-details" hidden><summary>Portrait checks needing attention</summary><ul></ul></details>'+
 (live.stage==='hidden'?'':'<section class="tile stack tight"><h3>Artist profile updates</h3><p class="muted">Release selected approved artist cards without changing the public schedule, announcement, names or other artists.</p>'+btn('selectProfiles','Review selected profile updates','main')+'</section>')+
 input('Public announcement · leave blank to remove','notice',d.notice,'maxlength="280"')+
 '<div class="tabs">'+Object.entries(options).map(([k,name])=>btn('stage',name,stage===k?'selected':'',k)).join('')+'</div>'+groupPicker()+'<div id="releaseCheck"></div></div><div id="releaseList" class="card"></div>';
 $('#verifyFeeds').onclick=()=>checkFeeds();
 all('[data-reveal]').forEach(el=>el.onchange=()=>{groups=all('[data-reveal]:checked').map(v=>Number(v.dataset.reveal));publicationCheck();$('[data-act=allRounds]').textContent=groups.length===5?'Clear selection':'Select all'});
 $('[name=notice]').oninput=e=>{d.notice=e.target.value;mark();publicationCheck()};publicationCheck();
}
function publicationCheck(){
 const out=$('#releaseCheck'),list=$('#releaseList');
 const clearPreview=()=>{list.hidden=true;list.innerHTML='';list._previewKey=null};
 // The exact same private corrections are available at the publishing gate.
 // Timing settings must pass sanitise even when guests will not see set times.
 const errs=[...timingChecks(),...issueDetails(d,stage,selection())];
 if(stage!=='times')for(const a of d.artists){
  const targets=['start','end'].filter(k=>a[k]!=null&&(!Number.isInteger(a[k])||a[k]<0||a[k]>540)).map(field=>({id:a.id,field}));
  if(targets.length)errs.push({kind:'range',message:a.name+' needs a valid set inside venue hours.',targets});
 }
 if(errs.length){
  clearPreview();
  // Keep correction links mounted if only the announcement or selection changes.
  if(!$('#publisherErrorList'))out.innerHTML='<section class="errors" aria-label="Private draft checks"><b id="publisherErrorCount" role="status"></b><p class="mt">Correct these private draft checks, then return to Publisher. Nothing is released until you review and confirm.</p><ul id="publisherErrorList" class="mt timing-check-list"></ul></section>';
  const count=errs.length+' '+(errs.length===1?'check':'checks')+' remaining';
  if($('#publisherErrorCount').textContent!==count)$('#publisherErrorCount').textContent=count;
  scheduleList(errs,$('#publisherErrorList'));return;
 }
 let next;try{next=release(sanitise(d),stage,state.published.revision+1,Date.now(),selection())}catch(e){clearPreview();out.textContent=e.message;return}
 const changes=diff(next,state.published);
 out.innerHTML='<div class="row"><b>'+changes.length+' changes to review</b>'+(dirty?btn('save','Save draft first','main'):changes.length?btn('confirmRelease',stage==='hidden'?'Withdraw lineup':'Review release',stage==='hidden'?'danger':'main'):'<span class="pill">Up to date</span>')+'</div>'+
 '<div class="parts">'+Object.entries({instagram:'Instagram',soundcloud:'SoundCloud',photo:'Photos',bio:'Bios'}).map(([field,label])=>'<div><small>'+label+'</small><b>'+state.published.artists.filter(a=>a[field]).length+' → '+next.artists.filter(a=>a[field]).length+'</b></div>').join('')+'</div><small>Public now → after publishing</small>'+
 withheldReview(withheldProfiles(d,stage))+
 reviewLinks(linkReview(state.published,next))+
 reviewProfilesForRelease(profileReview(state.published,next))+
 (changes.length?'<details class="mt"><summary>Compare with public version</summary><p class="mt">'+changes.map(esc).join('<br>')+'</p></details>':'');
 mountProfileReview(out);syncPublicationStorageUI();
 // An announcement edit changes neither the artist projection nor its photos.
 // Keep any expanded cards, image reads, focus and scroll position intact.
 const key=JSON.stringify([next.stage,next.artists]);
 if(list._previewKey!==key){
  list.innerHTML='<h3 class="mb">Guest preview</h3>'+preview(next);list._previewKey=key;
 }else{
  const announcement=list.querySelector('[data-preview-notice]');
  if(announcement){announcement.textContent=next.notice;announcement.hidden=!next.notice}
 }
 list.hidden=false;portraits(list);
}
// The server's optimistic version guard prevents a repeated write from
// silently overwriting another owner. A missing or partial acknowledgement
// still needs an explicit read of the saved publication before another review.
function samePublication(a,b){
 return sameDraftValue({...a,publishedAt:''},{...b,publishedAt:''});
}
function publicationRecovery(){
 if(!pendingPublication)return;
 releaseApproval=null;profileSelection=null;
 if(page==='publish'&&!$('#pendingPublication'))publish();
 modal('Check publication',
  '<p id="releaseRecoveryStatus" role="status">'+esc(pendingPublication.cleanupBlocked?publicationPendingMessage():'The publication could not be confirmed. Check the saved release and both public feeds before reviewing another publication.')+'</p>'+
  '<p class="muted">This check will not publish, withdraw or save any changes.</p>'+
  btn('checkPublication',pendingPublication.cleanupBlocked?'Check again and clear receipt':'Check saved release and feeds','main')+btn('close','Check later'));
 pop.scrollTop=0;$('#dlgtitle').tabIndex=-1;$('#dlgtitle').focus();
}
function forgetPublicationReceipt(){
 try{clearPublicationReceipt(window.sessionStorage,pendingPublication.actor);pendingPublication=null;return true}
 catch{pendingPublication.cleanupBlocked=true;return false}
}
function adoptPublishedWorkspace(next){
 update(next);
 stage=state.published.stage==='hidden'?'lineup':state.published.stage;
 groups=[...(state.published.releasedRounds||allGroups)];
}
function finishPublished(next,saved,message=''){
 if(pendingPublication&&!forgetPublicationReceipt())
  message+=(message?' ':'')+'The browser could not clear the receipt. Check publication before another release.';
 adoptPublishedWorkspace(next);
 pop.close();render();
 // Verification is read-only. A slow feed must not lock the editor.
 const result=$('#feedResult');result.scrollIntoView({block:'nearest'});
 result.tabIndex=-1;result.focus({preventScroll:true});
 void checkFeeds(saved,message);
}
async function checkPublication(){
 const status=$('#releaseRecoveryStatus'),pending=pendingPublication,base=state;
 if(!status||!pending||!pop.open)return;
 if(dirty||editing){status.textContent='Save or discard the current private edits before checking publication.';return}
 const active=()=>pop.open&&status.isConnected&&pendingPublication===pending&&state===base;
 status.textContent='Checking the saved release…';
 $('#modalmsg').textContent='';
 try{
  const next=await api('load');
  if(!active())return;
  checkWorkspaceRead(next,base);
  if(next.actor!==pending.actor||(pending.version!==null&&next.version<pending.version)||(pending.before!==null&&next.published.revision<pending.before))
   throw Error('Unexpected saved release.');
  status.textContent='Checking public guest and poster feeds…';
  const feeds=await verifyPublicFeeds(next.published);
  if(!active())return;
  if(!feeds.ok){
   status.textContent='Saved revision '+next.published.revision+'. Guest feed '+feeds.guide+'. Poster '+feeds.poster+'. Check again before another publication.';
   return;
  }
  // An owner may change the draft, publish, or withdraw during these reads.
  const latest=await api('load');
  if(!active())return;
  checkWorkspaceRead(latest,next);
  if(!sameDraftValue(next,latest)){
   status.textContent='The saved workspace changed during verification. Check again.';
   return;
  }
  const message=pending.expected&&samePublication(latest.published,pending.expected)?
   'The current publication matches the reviewed release.':
   latest.published.revision===pending.before?
    'No new public release was visible at the time of this check. Review again before publishing.':
    pending.expected?'The current publication differs from the reviewed release. Review current information before publishing.':
     'The saved release and feeds agree. This tab cannot confirm that it matches the previously reviewed release. Review current information before publishing.';
  // A verified saved release is not an uncertain publication merely
  // because this browser cannot remove its local receipt. Keep the retry
  // in this dialog, retain the marker, and adopt the latest saved workspace.
  if(!forgetPublicationReceipt()){
   adoptPublishedWorkspace(latest);
   render();
   status.textContent='Saved revision '+latest.published.revision+' and public feeds agree. '+message+' The browser could not clear the receipt. Allow session storage, then check again before another publication.';
   $('[data-act=checkPublication]').textContent='Check again and clear receipt';
   return;
  }
  finishPublished(latest,false,message);
 }catch(ex){
  if(!active())return;
  if(ex.status===401||ex.code==='OWNER_CHANGED')throw ex;
  status.textContent='The saved release could not be checked. Try again when connected.';
 }
}
async function published(action,data,next){
 if(!publicationReviewReady())return;
 const base=state;
 // Write the smallest possible marker before dispatch. A reload can happen
 // before fetch even returns; neither a catch handler nor an unload hook is
 // sufficient. If the browser cannot retain it, do not send a publication.
 let existing;
 try{existing=beginPublicationReceipt(window.sessionStorage,base.actor,base.version,base.published.revision)}
 catch{publicationStorageBlocked=true;syncPublicationStorageUI();throw Error(publicationStorageError)}
 if(existing){pendingPublication=existing;publicationRecovery();return}
 pendingPublication={actor:base.actor,version:base.version,before:base.published.revision,expected:next};
 publicationSending=true;
 let result;
 try{
  result=await api(action,{version:base.version,...data});
  checkMutationSnapshot(result,base);
  if(result.version!==base.version+1||!samePublication(result.published,next)||!sameDraftValue(result.draft,base.draft))
   throw Error('Unconfirmed release response.');
 }catch(ex){
  // Explicit application/client rejections retain the original conflict,
  // permission and session handling; a server/transport failure may commit.
  if(ex.code==='OWNER_CHANGED'||(ex.structured&&ex.status>=400&&ex.status<500)){
   forgetPublicationReceipt();throw ex;
  }
  publicationRecovery();return;
 }finally{publicationSending=false}
 finishPublished(result,true);
}
function selectedProfilePlan(){
 cleanOnly();
 if(!profileSelection||profileSelection.source!==d||profileSelection.version!==state.version||profileSelection.live!==state.published)
  throw Error('Saved draft changed. Reopen the profile release review.');
 return profileReleasePlan(d,state.published);
}
function profileReleasePicker(restore=false){
 cleanOnly();
 if(!restore)profileSelection={source:d,version:state.version,live:state.published,ids:[]};
 const plan=selectedProfilePlan(),ready=plan.rows.filter(r=>!r.reason&&r.changed.length),blocked=plan.rows.filter(r=>r.reason);
 modal('Select artist profile updates',
  '<p>Only selected, fully approved profile changes will be released. Existing public names, rounds, set times, announcement and unselected cards stay exactly as published. No messages are sent.</p>'+
  '<form id="selectedProfiles" class="stack tight">'+
  (ready.length?'<div class="row"><b>'+ready.length+' ready</b><div class="buttons">'+btn('profileSelectAll','Select all ready')+btn('profileSelectNone','Clear')+'</div></div>'+
   '<ul class="bulk-list">'+ready.map(r=>'<li class="tile"><label class="check"><input type="checkbox" name="profileArtist" value="'+esc(r.id)+'" '+(profileSelection.ids.includes(r.id)?'checked':'')+'><span><b>'+esc(r.name)+'</b><small style="display:block">'+esc(r.changed.map(k=>k==='photo'?'Portrait':labels[k]).join(', '))+'</small></span></label></li>').join('')+'</ul>':'<p>No changed artist cards have every required approval.</p>')+
  (blocked.length?'<details class="link-details"><summary>'+blocked.length+' blocked or not ready</summary><ul class="bulk-list">'+blocked.map(r=>'<li class="tile"><b>'+esc(r.name)+'</b><p>'+esc(r.reason)+'</p></li>').join('')+'</ul></details>':'')+
  '<p id="profileSelectionStatus" role="status"></p><div class="buttons">'+btn('reviewSelectedProfiles','Review selected cards','main')+btn('close','Cancel')+'</div></form>');
 const form=$('#selectedProfiles');form.onsubmit=e=>e.preventDefault();form.onchange=profileSelectionChanged;
 profileSelectionChanged();pop.scrollTop=0;$('#dlgtitle').tabIndex=-1;$('#dlgtitle').focus();
}
function profileSelectionChanged(){
 const form=$('#selectedProfiles'),status=$('#profileSelectionStatus'),button=$('[data-act=reviewSelectedProfiles]');
 const ids=new FormData(form).getAll('profileArtist');profileSelection.ids=ids;
 button.disabled=true;
 if(!ids.length){status.textContent='Select at least one approved card.';return}
 try{
  selectedProfilePlan().apply(ids,state.published.revision+1);
  status.textContent=ids.length+' artist'+(ids.length===1?'':'s')+' selected. Other public information stays unchanged.';button.disabled=false;
 }catch(e){status.textContent=e.message}
}
function reviewSelectedProfileRelease(){
 const plan=selectedProfilePlan(),ids=[...profileSelection.ids],next=plan.apply(ids,state.published.revision+1);
 releaseApproval={kind:'profiles',source:d,version:state.version,preview:JSON.stringify({...next,publishedAt:''}),ids};
 modal('Check profile release '+next.revision,
  '<p>Update '+ids.length+' selected artist '+(ids.length===1?'card':'cards')+' on the website and supported apps. The current '+esc(stageTitle(state.published).toLowerCase())+' release, schedule, announcement and all other cards remain unchanged. No messages are sent.</p>'+
  reviewLinks(linkReview(state.published,next),true)+reviewProfilesForRelease(profileReview(state.published,next),true)+
  '<div class="scroll tile" tabindex="0" role="region" aria-label="All profile changes">'+diff(next,state.published).map(esc).join('<br>')+'</div>'+
  check('I checked the selected public cards and their release permissions.','approveRelease',false)+
  '<div class="buttons">'+btn('publishSelectedProfiles','Publish selected profiles','main')+btn('profileSelectBack','Back to selection')+btn('close','Cancel')+'</div>');
 mountProfileReview(pop);pop.scrollTop=0;$('#dlgtitle').tabIndex=-1;$('#dlgtitle').focus();
}
async function publishSelectedProfileRelease(){
 const plan=selectedProfilePlan(),approval=releaseApproval;
 if(approval?.kind!=='profiles'||approval.source!==d||approval.version!==state.version||
    JSON.stringify(approval.ids)!==JSON.stringify(profileSelection.ids))throw Error('Release changed. Close and review the selected cards again.');
 const next=plan.apply(approval.ids,state.published.revision+1);
 if(approval.preview!==JSON.stringify({...next,publishedAt:''}))throw Error('Release changed. Close and review the selected cards again.');
 const links=$('[name=approveLinks]'),profiles=$('[name=approveProfiles]'),permission=$('[name=approveRelease]');
 if(linkReview(state.published,next).confirm&&!links?.checked){links?.focus();throw Error('Review the public links first.')}
 if(profileReview(state.published,next).confirm&&!profiles?.checked){profiles?.focus();throw Error('Review the public profile details and portraits first.')}
 if(!permission?.checked){permission?.focus();throw Error('Confirm the public preview first.')}
 await published('publishProfiles',{artists:approval.ids},next);
}
function currentRestore(){
 if(!restoreTarget)throw Error('Reopen Activity to review the revision.');
 const {past,source,snapshot,version}=restoreTarget;
 if(source!==d||snapshot!==JSON.stringify(d)||version!==state.version)throw Error('Draft changed. Reopen Activity.');
 return planRestore(d,past,past.revision);
}
function currentProfileRestore(){
 cleanOnly();
 if(!restoreTarget)throw Error('Reopen Activity to review the revision.');
 const {past,source,snapshot,version}=restoreTarget;
 if(source!==d||snapshot!==JSON.stringify(d)||version!==state.version)throw Error('Draft changed. Reopen Activity.');
 return planProfileRestore(d,past,past.revision,state.invites);
}
function profileRestoreChoices(form){
 return new FormData(form).getAll('restoreField').map(value=>{
  const [id,key]=value.split(':');return {id,key};
 });
}
function reviewProfileRestore(){
 const plan=currentProfileRestore();
 if(!plan)throw Error('This revision has no public profile details.');
 const value=(key,v,earlier)=>earlier&&(key==='portrait'?!v.photo&&!v.credit:!v)
  ?'<p class="muted">Not public in this revision. Selecting this clears the draft value.</p>'
  :recoveryValue(key,v).replaceAll('data-picture=','data-restore-picture=');
 const rows=plan.rows.map(({id,name,changes,reason})=>'<details class="tile link-details" data-profile-restore="'+id+'" '+(plan.rows.length===1?'open':'')+'><summary><b>'+esc(name)+'</b> <span class="muted">'+changes.length+' changed field'+(changes.length===1?'':'s')+(reason?' · Review in progress':'')+'</span></summary><div class="stack tight">'+(reason?'<p class="warn">'+esc(reason)+'. Finish the review before restoring this artist.</p>':'')+changes.map(({key,from,to})=>{
  const label=labels[key]||'Portrait and image credit';
  return '<fieldset class="tile resolve"><legend>'+esc(label)+'</legend><div class="compare-grid"><div><b>Saved private draft</b><div>'+value(key,from,false)+'</div></div><div><b>Earlier public revision</b><div>'+value(key,to,true)+'</div></div></div><label class="check"><input type="checkbox" name="restoreField" value="'+id+':'+key+'" '+(reason?'disabled':'')+'>Restore '+esc(label)+'</label></fieldset>';
 }).join('')+'</div></details>').join('');
 modal('Restore profile fields from revision '+restoreTarget.past.revision,
  '<p>Choose only the fields you want to copy. Nothing is preselected. Names, private notes, owners, running order, slot locks and announcements stay as they are.</p>'+
  '<form id="profileRestore" class="stack tight">'+(rows||'<p>No profile fields differ from this revision.</p>')+
  '<p id="profileRestoreStatus" role="status" aria-live="polite">No fields selected.</p><div class="buttons">'+btn('close','Cancel')+btn('confirmProfileRestore','Copy selected fields to draft','main')+'</div></form>');
 const form=$('#profileRestore'),confirm=form.querySelector('[data-act=confirmProfileRestore]'),status=$('#profileRestoreStatus');
 form.onsubmit=e=>e.preventDefault();
 const update=()=>{
  const choices=profileRestoreChoices(form);confirm.disabled=true;
  if(!choices.length){status.textContent='No fields selected.';return}
  try{
   const p=plan.apply(choices);
   status.textContent=p.fields+' field'+(p.fields===1?'':'s')+' across '+p.artists+' artist'+(p.artists===1?'':'s')+' selected. '+p.cleared+' cleared; '+p.profileApprovals+' profile and '+p.photoApprovals+' portrait approvals reset. Save and reapprove separately.';
   confirm.disabled=false;
  }catch(ex){status.textContent=ex.message}
 };
 form.onchange=update;update();
 const loadPictures=details=>{
  if(!details.open)return;
  details.querySelectorAll('[data-restore-picture]').forEach(el=>{el.dataset.picture=el.dataset.restorePicture;delete el.dataset.restorePicture});
  portraits(details);
 };
 form.querySelectorAll('[data-profile-restore]').forEach(details=>{details.ontoggle=()=>loadPictures(details);loadPictures(details)});
 pop.scrollTop=0;$('#dlgtitle').tabIndex=-1;$('#dlgtitle').focus();
}
// Check selected historical media, then the latest owner/version and review
// eligibility. Neither read changes the saved draft. A closed review never applies.
async function restorePreflight(target,form,photos,artists,guard){
 const active=()=>form.isConnected&&pop.open&&restoreTarget===target;
 const conflict=(unconfirmed=false)=>{throw Error('The saved draft or artist reviews changed'+(unconfirmed?', or could not be confirmed.':'.')+' Close, refresh and review this revision again.')};
 const ids=[...new Set(photos.filter(Boolean))];
 form.inert=true;
 $('#modalmsg').textContent='Checking historical portraits, the saved draft and artist reviews…';
 try{
  for(let i=0;i<ids.length;i+=4){
   await Promise.all(ids.slice(i,i+4).map(async id=>{
    try{const {jpeg}=await api('photo',{id});await verifyPortrait(id,jpeg);}
    catch(ex){if(ex.status===401||ex.code==='OWNER_CHANGED')throw ex;throw Error('A selected historical portrait is unavailable. Keep the current portrait or select other fields.');}
   }));
   if(!active())return false;
  }
  const latest=await api('load');
  if(!active())return false;
  guard();
  checkReviewWorkspace(latest,state,conflict);
  if(restoreReviewBlocks(d,latest.invites).some(row=>artists.has(row.id)))conflict();
  return true;
 }catch(ex){
  if(!active())return false;
  throw ex;
 }finally{form.inert=false}
}
async function restoreSelectedProfiles(){
 const target=restoreTarget,form=$('#profileRestore'),plan=currentProfileRestore();
 if(!form||!plan)throw Error('Reopen the profile restore review.');
 const choices=profileRestoreChoices(form);
 plan.apply(choices);
 const ids=choices.filter(c=>c.key==='portrait').map(c=>plan.rows.find(r=>r.id===c.id).changes.find(r=>r.key==='portrait').to.photo);
 if(await restorePreflight(target,form,ids,new Set(choices.map(c=>c.id)),currentProfileRestore)){
  d=currentProfileRestore().apply(choices).next;
  page='artists';restoreTarget=null;filter='';ownerQueue='';search='';mark();pop.close();render();
  notice('Selected historical fields copied to this tab. Review approvals and save. The public release is unchanged.');
 }
}
function reviewRestore(){
 const {past}=restoreTarget;
 const {changes:details,permissions,locks,cleared}=currentRestore();
 const blocked=restoreReviewBlocks(d,state.invites);
 const pair=(before,after)=>'<div class="bulk-diff"><span><small>Before</small>'+before+
  '</span><span><small>After</small>'+after+'</span></div>';
 const value=(a,k)=>k==='photo'?(a.photo?'Portrait on file':'No portrait'):esc(a[k]||'Blank');
 modal('Review revision '+past.revision,
  '<div id="fullRestore" class="stack tight"><p>'+esc(stageTitle(past))+' · Melbourne time. This copy stays in this tab until saved. The public release stays as it is.</p>'+
  (blocked.length?'<div class="tile warn"><b>Full restore blocked while artist reviews are open</b><ul>'+blocked.map(r=>'<li>'+esc(r.name)+' · '+esc(r.reason)+'</li>').join('')+'</ul><p>Finish these reviews or use the selected profile restore for other artists.</p></div>':'')+
  '<div class="bulk-counts">'+[[permissions,'Approvals cleared'],[locks,'Locks removed'],[cleared,'Profile fields cleared']]
   .map(([n,label])=>'<span><strong>'+n+'</strong>'+label+'</span>').join('')+'</div>'+
  '<p>All 25 artists need fresh approval. Private notes, owners and timing settings stay in place. '+
  (past.stage==='times'?'Set times restore the published running order.':'Only published rounds are copied. All set times are removed.')+'</p>'+
  (d.notice===past.notice?'':'<div class="tile"><h3>Announcement</h3>'+pair(esc(d.notice||'Blank'),esc(past.notice||'Blank'))+'</div>')+
  '<ul class="bulk-list">'+details.map(({from,to,changed,slot,position})=>
   '<li class="tile"><h3>'+esc(from.name)+'</h3>'+
   (from.locked?'<p class="warn">Removes slot lock</p>':'')+
   (position?'<p>Running order '+position.before+' → '+position.after+'</p>':'')+
   (slot?pair(slotText(from),slotText(to)):'')+
   changed.map(k=>'<p class="mt">'+(labels[k]||'Portrait')+'</p>'+
    pair(value(from,k),k==='photo'&&to.photo?'Earlier portrait':value(to,k))).join('')+'</li>').join('')+'</ul>'+
  '<div class="buttons">'+btn('close','Cancel')+btn('confirmRestore','Copy to draft for reapproval','main','',blocked.length?'disabled':'')+'</div></div>');
 pop.scrollTop=0;
 $('#dlgtitle').tabIndex=-1;
 $('#dlgtitle').focus();
}
async function restore(){
 const target=restoreTarget,form=$('#fullRestore'),plan=currentRestore(),{past}=target;
 if(!form||!plan)throw Error('Reopen the full restore review.');
 if(restoreReviewBlocks(d,state.invites).length)throw Error('Finish open artist reviews before a full restore.');
 if(!await restorePreflight(target,form,plan.next.artists.map(a=>a.photo),new Set(d.artists.map(a=>a.id)),currentRestore))return;
 d=currentRestore().next;
 stage=past.stage;groups=[...(past.releasedRounds||allGroups)];page='artists';
 restoreTarget=null;filter='';ownerQueue='';search='';mark();pop.close();render();
 notice('Earlier release copied to this tab. Check approvals before saving.');
}
function cleanOnly(){if(dirty)throw Error('Save or discard your current draft first.')}
// Imported sources stay in owner notes, outside artist reviews and crew sheets.
const sourceBlock=/\[Profile files\]([\s\S]*?)(?:\[\/Profile files\]|$)/gi;
function crewNotes(notes){
 const remaining=notes.replace(sourceBlock,'').trim();
 // A damaged opening tag must not expose private links on the printed run sheet.
 return /profile files|\b(?:drive\.google\.com|bit\.ly|1drv\.ms)\//i.test(remaining)?'':remaining;
}
function profileFiles(notes){
 const links=[];
 for(const [,block] of notes.matchAll(sourceBlock)){
  for(const match of block.matchAll(/https:\/\/[^\s<>\\]+/g)){
   let url;try{url=new URL(match[0])}catch{continue}
   if(url.username||url.password||url.port||!['drive.google.com','bit.ly','1drv.ms'].includes(url.hostname))continue;
   const prefix=block.slice(0,match.index).split('|').pop().trim();
   const label=/^[a-z ]{1,40}$/i.test(prefix)?prefix:'File '+(links.length+1);
   links.push('<a class="btn" target="_blank" rel="noopener noreferrer" href="'+esc(url.href)+'">'+esc(label)+' · '+esc(url.hostname)+'</a>');
  }
 }
 return links.length?'<div><h4>Private artist files</h4><div class="buttons">'+links.join('')+'</div></div>':'';
}
function profilePlan(source,data,invites=[],published={artists:[]}){
 const keys=['bio','genres','city','website'],allowed=['id','name','notes',...keys];
 if(data?.format!=='showdown-profiles-v1'||Object.keys(data).length!==2||!Array.isArray(data.artists)||
    !data.artists.length||data.artists.length>25)throw Error('Choose a SHOWDOWN profile file with 1 to 25 artists.');
 const original=structuredClone(source),seen=new Set(),changes=[],unchanged=[],skipped=[];
 const open=new Set(invites.map(i=>i.artist)),publicCards=new Map((published?.artists||[]).map(a=>[a.id,a]));
 for(const [index,row] of data.artists.entries()){
  const line=index+1,fail=message=>{throw Error('Row '+line+' · '+message)};
  const a=original.artists.find(x=>x.id===row?.id);
  if(!a||a.name!==row.name)fail('The artist ID and name must match this draft exactly.');
  if(seen.has(a.id))fail('Repeated artist.');
  seen.add(a.id);
  for(const [key,value] of Object.entries(row)){
   if(!allowed.includes(key)||typeof value!=='string'||/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/u.test(value))
    fail('Use only the supported single-line text fields.');
  }
  let normal;
  try{normal=profile(row)}catch(error){fail(error.message)}
  const note=row.notes?.normalize('NFC').trim();
  if(note&&(note.length>500||/\[\/?Profile files\]/i.test(note)))fail('Check the internal note.');
  // Validate the whole file, even rows which cannot be imported.
  for(const key of keys){
   const to=normal[key];
   if(!to)continue;
   if(key==='website'?/(^|\.)(drive\.google\.com|docs\.google\.com|forms\.gle|dropbox\.com|1drv\.ms|bit\.ly|onedrive\.live\.com|sharepoint\.com)$/.test(new URL(to).hostname.replace(/\.$/,'')):
      /https?:\/\/|[^\s@]+@[^\s@]+\./i.test(to))fail('Keep file links and contact details in private notes.');
  }
  if(open.has(a.id)){skipped.push(a.name+' · Has an open artist review or reply');continue}
  const edits=[];
  for(const key of keys){
   const to=normal[key];
   if(!to||to===a[key])continue;
   if(a[key]){skipped.push(a.name+' · '+labels[key]+' already filled');continue}
   if(publicCards.get(a.id)?.[key]){skipped.push(a.name+' · '+labels[key]+' already public; review the artist card');continue}
   edits.push({key,from:a[key],to});
  }
  const reset=edits.length>0&&a.profileOK;
  if(note){
   const block='[Profile files] '+note+' [/Profile files]';
   if(!a.notes.includes(block)){
    const to=[a.notes,block].filter(Boolean).join(' ');
    if(to.length>500)skipped.push(a.name+' · notes would exceed 500 characters');
    else edits.push({key:'notes',from:a.notes,to});
   }
  }
  if(edits.length)changes.push({line,id:a.id,name:a.name,fields:edits,reset});
  else unchanged.push({line,name:a.name});
 }
 function apply(ids){
  if(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length||ids.some(id=>!changes.some(row=>row.id===id)))
   throw Error('Select one or more eligible artists.');
  const draft=structuredClone(original);
  const selected=changes.filter(row=>ids.includes(row.id));
  for(const row of selected){
   const a=draft.artists.find(a=>a.id===row.id);
   for(const f of row.fields)a[f.key]=f.to;
   if(row.reset)a.profileOK=false;
  }
  sanitise(draft);
  return {draft,changes:selected};
 }
 if(changes.length)apply(changes.map(row=>row.id));
 return {changes,unchanged,skipped,apply};
}
async function reviewProfiles(){
 const input=$('#profiles'),file=input.files[0],source=d,base=state,snapshot=JSON.stringify(d);
 if(!file||file.size>256*1024)throw Error('Select a profile JSON file up to 256 KB.');
 let data;
 try{data=JSON.parse(await file.text())}catch{throw Error('Cannot read this JSON file. Check its format.')}
 if(!pop.open||!input.isConnected||source!==d||base!==state||snapshot!==JSON.stringify(d)||input.files[0]!==file)return;
 reviewProfileImport(profilePlan(source,data,state.invites,state.published),data,source,base,snapshot);
}
let bulkReview=null;
function paste(text='',line){
 bulkReview=null;
 modal('Bulk update',
  '<p id="pasteHelp">Paste one spreadsheet row per artist, without headings. Use tabs between columns. Blank cells keep the current value.</p>'+
  '<ol class="bulk-columns"><li>Artist name</li><li>City</li><li>Genres</li><li>Round 1 to 5</li></ol>'+
  '<label for="paste">Spreadsheet rows</label><textarea id="paste" rows="8" aria-describedby="pasteHelp" spellcheck="false" autocapitalize="off" autocomplete="off"></textarea>'+
  '<p class="muted">Preview changes before applying them to this tab. Nothing is saved or published here.</p>'+
  btn('import','Preview changes','main')+
  '<h3 class="mt">Artist profile file</h3><p id="profileHelp">Choose which artists to update. Fill blank bios, genres, cities and websites without replacing published details or interrupting artist reviews. Private file references append to organiser notes. Your file stays in this browser during review.</p>'+
  '<label>SHOWDOWN profile JSON<input type="file" id="profiles" accept=".json,application/json" aria-describedby="profileHelp"></label>'+
  btn('previewProfiles','Preview artist profiles'));
 const area=$('#paste');
 area.value=text;
 pop.scrollTop=0;
 area.focus();
 if(line){
  const lines=area.value.split('\n');
  const start=lines.slice(0,line-1).reduce((sum,row)=>sum+row.length+1,0);
  area.setSelectionRange(start,start+lines[line-1].length);
  area.scrollTop=(line-1)*parseFloat(getComputedStyle(area).lineHeight||'24');
 }
}
function bulkCard(row,choice=false,extra=''){
 const fields=row.fields.map(({key,from,to})=>{
  const label=key==='round'?'Round':key==='city'?'City':key==='genres'?'Genres':key==='notes'?'Organiser notes':labels[key];
  return '<div><b>'+label+'</b><div class="bulk-diff"><span><small>Before</small>'+esc(from??'')+
   (!from?'Blank':'')+'</span><span><small>After</small>'+esc(to)+'</span></div></div>';
 }).join('');
 return '<li class="tile stack tight"><h3><small>Row '+row.line+'</small> '+esc(row.name)+'</h3>'+
  (choice?'<label class="check"><input type="checkbox" name="profileImportArtist" value="'+esc(row.id)+'">Import details for '+esc(row.name)+'</label>':'')+extra+fields+
  (row.reset?'<p class="warn">'+(choice||extra?'If included, profile approval will be cleared.':'Profile approval will be cleared.')+'</p>':'')+
  (row.slot?'<p class="warn">'+(extra?'If included, clears ':'Clears ')+esc(stamp(row.slot.start))+' to '+esc(stamp(row.slot.end))+' \u00b7 Melbourne time</p>':'')+'</li>';
}
function reviewProfileImport(plan,data,source,base,snapshot){
 const text=$('#paste').value,{changes,unchanged,skipped}=plan;
 bulkReview={kind:'profiles',text,plan,data,source,base,version:base.version,snapshot};
 const kept=skipped.length?'<details class="tile" open><summary>Skipped fields or artists · '+skipped.length+'</summary><ul>'+skipped.map(s=>'<li>'+esc(s)+'</li>').join('')+'</ul></details>':'';
 const same=unchanged.length?'<details class="bulk-same"><summary>Unchanged · '+unchanged.length+'</summary><ul>'+unchanged.map(row=>'<li>Row '+row.line+' · '+esc(row.name)+'</li>').join('')+'</ul></details>':'';
 const back=btn('editBulk','Back to files');
 modal(changes.length?'Review artist profile import':'No eligible changes',
  '<p>Only selected artists are updated in this tab. Nothing is saved or published. Reapprove changed public details before publishing.</p>'+kept+same+
  (changes.length?'<form id="profileImport" class="stack tight"><div class="buttons">'+btn('profileImportAll','Select all eligible')+btn('profileImportNone','Clear selection')+'</div>'+
   '<p id="profileImportStatus" role="status" aria-live="polite"></p>'+
   '<ol class="bulk-list">'+changes.map(row=>bulkCard(row,true)).join('')+'</ol>'+
   '<div class="buttons">'+back+btn('confirmProfileImport','Apply selected to draft','main','','disabled')+'</div></form>':back));
 const form=$('#profileImport');
 if(form){form.onsubmit=e=>e.preventDefault();form.onchange=updateProfileImport;updateProfileImport()}
 pop.scrollTop=0;$('#dlgtitle').tabIndex=-1;$('#dlgtitle').focus();
}
function selectedProfileImports(){
 return all('#profileImport [name=profileImportArtist]:checked').map(el=>el.value);
}
function updateProfileImport(){
 const ids=selectedProfileImports(),rows=bulkReview.plan.changes.filter(row=>ids.includes(row.id));
 $('#profileImportStatus').textContent=rows.length+' of '+bulkReview.plan.changes.length+' eligible artists selected · '+rows.filter(row=>row.reset).length+' profile approvals cleared';
 $('[data-act=confirmProfileImport]').disabled=!rows.length;
}
function chooseProfileImports(on){
 all('#profileImport [name=profileImportArtist]').forEach(el=>{el.checked=on});
 updateProfileImport();
}
async function applyProfileImport(){
 const review=bulkReview,form=$('#profileImport');
 const guard=()=>{
  if(!review||review.kind!=='profiles'||!form||review!==bulkReview||review.source!==d||review.base!==state||
     review.version!==state.version||review.snapshot!==JSON.stringify(d))
   throw Error('Draft changed. Preview the profile file again.');
 };
 guard();
 const ids=selectedProfileImports(),next=review.plan.apply(ids);
 form.inert=true;
 $('#modalmsg').textContent='Checking the latest saved draft and artist reviews…';
 try{
  let latest;
  try{latest=await api('load')}catch(ex){if(!pop.open||!form.isConnected||review!==bulkReview)return;throw ex}
  if(!pop.open||!form.isConnected||review!==bulkReview)return;
  guard();
  const conflict=(unconfirmed=false)=>{throw Error('The saved draft or artist reviews changed'+(unconfirmed?', or could not be confirmed.':'.')+' Keep your edits, refresh or compare the saved version, then preview again.')};
  checkReviewWorkspace(latest,review.base,conflict);
  // The saved revision is the primary guard. Also recheck eligibility so a
  // newly opened artist review or published field cannot be raced by a stale preview.
  const fresh=profilePlan(d,review.data,latest.invites,latest.published);
  const rows=fresh.changes.filter(row=>ids.includes(row.id));
  if(JSON.stringify(rows)!==JSON.stringify(next.changes))conflict();
  d=next.draft;dirty=JSON.stringify(d)!==JSON.stringify(state.draft);
  bulkReview=null;pop.close();render();
  $('[data-act=paste]')?.focus({preventScroll:true});
  notice(next.changes.length+' artist'+(next.changes.length===1?'':'s')+' updated in this tab. Save draft when ready.');
 }finally{form.inert=false}
}
function reviewBulk(){
 const text=$('#paste').value;
 const plan=bulkPlan(d,text);
 const {changes,unchanged,errors}=plan;
 const reviews=new Map(changes.map(row=>[row.id,bulkRowReview(row,state.invites,state.published)]));
 bulkReview={kind:'spreadsheet',text,plan,reviews,source:d,base:state,version:state.version,snapshot:JSON.stringify(d)};
 const edit=btn('editBulk','Edit rows');
 const same=unchanged.length?'<details class="bulk-same"><summary>Unchanged \u00b7 '+unchanged.length+'</summary><ul>'+
  unchanged.map(row=>'<li>Row '+row.line+' \u00b7 '+esc(row.name)+'</li>').join('')+'</ul></details>':'';
 if(errors.length){
  modal('Check your rows','<p>Nothing changed. Fix the flagged rows and preview the whole batch again.</p>'+
   '<ul class="bulk-list">'+errors.map(e=>'<li class="tile">'+(e.line?btn('fixRow','Edit row '+e.line,'',e.line):'')+
    '<p>'+esc(e.message)+'</p></li>').join('')+'</ul>'+edit);
 }else if(!changes.length){
  modal('No changes','<p>The pasted values match this draft. Approvals and set times are unchanged.</p>'+same+edit);
 }else{
  const cards=changes.map(row=>{
   const review=reviews.get(row.id);
   const choice='<label class="check"><input type="checkbox" name="bulkArtist" value="'+esc(row.id)+'" '+(review.blocked?'disabled':'checked')+'>Include '+esc(row.name)+'</label>';
   const warning=review.blocked?'<p class="warn">This row has a pending artist review or reply. Remove its city/genre changes or resolve the artist card first. Round-only rows are still allowed.</p>':'';
   const publicValues=review.publicFields.map(f=>'<p class="muted">Currently public · '+esc(labels[f.key])+': '+esc(f.value)+'</p>').join('');
   return bulkCard(row,false,choice+warning+publicValues);
  }).join('');
  modal('Review bulk update',
   '<p>All eligible changed rows are selected. Uncheck any row you want to leave alone. Swaps between full rounds must include both sides. Changes stay in this tab until you save the draft.</p>'+same+
   '<form id="bulkSelection" class="stack tight"><div class="buttons">'+btn('bulkSelectAll','Select all eligible')+btn('bulkSelectNone','Clear selection')+'</div>'+
   '<div class="bulk-counts" role="status" aria-live="polite" aria-atomic="true"><span><strong id="bulkCount"></strong> Artists selected</span><span><strong id="bulkResets"></strong> Approvals cleared</span>'+
    '<span><strong id="bulkSlots"></strong> Slots cleared</span></div>'+
   '<div id="bulkSelectionErrors" class="warn" role="alert"></div>'+
   '<p class="warn" id="bulkApprovalWarning" hidden>Reapprove changed profiles before publishing or their links and photos may be withheld from the next release.</p>'+
   '<ol class="bulk-list">'+cards+'</ol>'+
   '<label class="check warn" id="bulkClearWarning" hidden><input id="confirmClears" type="checkbox">I understand that moving the selected rounds clears the set times shown above.</label>'+
   '<div class="buttons">'+edit+btn('applyBulk','Apply selected to draft','main')+'</div></form>');
  const form=$('#bulkSelection');
  form.onsubmit=e=>e.preventDefault();
  form.onchange=e=>{if(e.target.name==='bulkArtist')updateBulkSelection(true)};
  updateBulkSelection();
 }
 pop.scrollTop=0;
 $('#dlgtitle').tabIndex=-1;
 $('#dlgtitle').focus();
}
function selectedBulkRows(){
 return all('#bulkSelection [name=bulkArtist]:checked:not(:disabled)').map(el=>el.value);
}
function updateBulkSelection(resetConsent=false){
 const ids=selectedBulkRows(),next=bulkReview.plan.select(ids),rows=next.changes;
 const slots=rows.filter(row=>row.slot).length;
 $('#bulkCount').textContent=rows.length+' / '+bulkReview.plan.changes.length;
 $('#bulkResets').textContent=rows.filter(row=>row.reset).length;
 $('#bulkSlots').textContent=slots;
 $('#bulkSelectionErrors').textContent=[...new Set(next.errors.map(e=>e.message))].join(' ')+(next.errors.length?' Select the matching moves or edit the rows.':'');
 $('#bulkApprovalWarning').hidden=!rows.some(row=>row.fields.some(f=>f.key!=='round'));
 $('#bulkClearWarning').hidden=!slots;
 const confirm=$('#confirmClears');
 confirm.required=!!slots;confirm.disabled=!slots;
 if(resetConsent||!slots)confirm.checked=false;
 $('[data-act=applyBulk]').disabled=!next.draft;
}
function chooseBulkRows(checked){
 all('#bulkSelection [name=bulkArtist]:not(:disabled)').forEach(el=>{el.checked=checked});
 updateBulkSelection(true);
}
async function applyBulk(){
 const review=bulkReview,form=$('#bulkSelection');
 const guard=()=>{
  if(!review||review.kind!=='spreadsheet'||!form||review!==bulkReview||!review.plan.draft||
     review.source!==d||review.base!==state||review.version!==state.version||review.snapshot!==JSON.stringify(d))
   throw Error('Draft changed. Preview the spreadsheet again.');
 };
 guard();
 const ids=selectedBulkRows(),next=review.plan.select(ids);
 if(!next.draft||ids.some(id=>review.reviews.get(id)?.blocked))throw Error('Select eligible rows with a valid round allocation.');
 const confirm=$('#confirmClears');
 if(confirm.required&&!confirm.reportValidity())return;
 form.inert=true;
 $('#modalmsg').textContent='Checking the latest saved draft and artist reviews…';
 try{
  let latest;
  try{latest=await api('load')}catch(ex){if(!pop.open||!form.isConnected||review!==bulkReview)return;throw ex}
  if(!pop.open||!form.isConnected||review!==bulkReview)return;
  guard();
  const conflict=(unconfirmed=false)=>{throw Error('The saved draft or artist reviews changed'+(unconfirmed?', or could not be confirmed.':'.')+' Keep your edits, refresh or compare the saved version, then preview the spreadsheet again.')};
  checkReviewWorkspace(latest,review.base,conflict);
  for(const row of next.changes){
   const fresh=bulkRowReview(row,latest.invites,latest.published);
   if(fresh.blocked||JSON.stringify(fresh)!==JSON.stringify(review.reviews.get(row.id)))conflict();
  }
  d=next.draft;dirty=JSON.stringify(d)!==JSON.stringify(state.draft);
  bulkReview=null;pop.close();render();
  $('[data-act=paste]')?.focus({preventScroll:true});
  notice(next.changes.length+' artist'+(next.changes.length===1?'':'s')+' updated in this tab. '+(dirty?'Save draft when ready.':'Matches the saved draft.'));
 }finally{form.inert=false}
}
let portraitReview=null,portraitUploading=false,portraitChecking=false,portraitDialog=false;
const portraitSkip=(a,invites,published=state.published)=>a.photo?'Already has a portrait':a.credit?'Has an image credit to review':
 published?.artists?.some(p=>p.id===a.id&&p.photo)?'Has a published portrait to review':
 invites.some(i=>i.artist===a.id)?'Has an open artist review or reply':'';
// A replacement may only target a saved, approved, publicly matching card.
// Keep credits and unresolved private work in the individual editor.
function replacementSkip(a,invites,published,saved){
 const old=published?.artists?.find(p=>p.id===a.id);
 if(invites.some(i=>i.artist===a.id))return 'Has an open artist review or reply';
 if(a.credit||old?.credit)return 'Has an image credit to review';
 if(!a.photo||old?.photo!==media(a.photo))return 'Draft does not match an existing published portrait';
 if(!a.nameOK||!a.profileOK||!a.photoOK)return 'Has an outstanding approval';
 if(Object.keys(fields).some(k=>k!=='credit'&&(a[k]||'')!==(old[k]||'')))return 'Has unpublished profile fields';
 if(JSON.stringify(a)!==JSON.stringify(saved))return 'Has unsaved artist edits';
 return '';
}
async function replacementBefore(id,active){
 const jpeg=await readPortrait(id,active);
 // Replacement requires an exact content-addressed before-image, including
 // cached uploads. A valid decoded image alone is not sufficient here.
 if(await jpegHash(jpeg)!==id)throw Error('Current portrait could not be verified.');
 return jpeg;
}
function choosePortraitBatch(){
 portraitReview=null;portraitDialog=true;
 modal('Import portraits','<p>Select up to 25 JPEG, PNG or WebP files. Use the exact artist name or artist ID as the filename, with an image extension.</p>'+
  '<p class="muted">By default, only empty portraits with no existing credit or open artist review are eligible. The images stay private and need approval before publication.</p>'+
  '<label class="check"><input id="replacePortraits" type="checkbox">Replace existing public portraits instead</label>'+
  '<p class="muted">Replacement mode requires the saved, approved card to match its public profile and portrait, with no credit or open artist reply. Review the current and proposed images, then select each replacement.</p>'+
  '<label>Artist image files<input id="portraitFiles" type="file" multiple accept="image/jpeg,image/png,image/webp"></label>'+
  btn('previewPortraitBatch','Preview portraits','main')+
  '<details><summary>Artist names and file IDs</summary><ul>'+d.artists.map(a=>'<li><b>'+esc(a.name)+'</b> · <small>'+esc(a.id)+'</small></li>').join('')+'</ul></details>');
 pop.scrollTop=0;$('#portraitFiles').focus();
}
function portraitSkipped(rows){
 return rows.length?'<div class="tile"><h3>Skipped images</h3><ul>'+rows.map(r=>'<li>'+esc(r)+'</li>').join('')+'</ul></div>':'';
}
async function previewPortraitBatch(){
 const input=$('#portraitFiles'),files=[...input.files],mode=$('#replacePortraits'),replace=mode.checked,
  source=d,version=state.version,snapshot=JSON.stringify(d),published=state.published,actor=state.actor;
 const active=()=>pop.open&&input.isConnected&&mode.isConnected&&mode.checked===replace&&d===source&&
  state.version===version&&state.actor===actor&&state.published===published&&
  input.files.length===files.length&&files.every((f,i)=>input.files[i]===f);
 if(!files.length||files.length>25||files.reduce((n,f)=>n+f.size,0)>100*1024*1024)
  throw Error('Choose 1 to 25 images, up to 100 MB total.');
 const key=s=>s.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' ');
 const matched=[],seen=new Set(),skipped=[],rows=[],hashes=new Set();
 const canonical=replace?sanitise(source).artists:source.artists,saved=replace?sanitise(state.draft).artists:state.draft.artists;
 for(const file of files){
  const base=file.name.replace(/\.(?:jpe?g|png|webp)$/i,'');
  const found=base===file.name?[]:source.artists.filter(a=>a.id===base||key(a.name)===key(base));
  if(found.length!==1)throw Error('Cannot match '+file.name+' to one artist. Check the filename.');
  const a=found[0];
  if(seen.has(a.id))throw Error('Choose only one image for '+a.name+'.');
  seen.add(a.id);
  const reason=replace?replacementSkip(canonical.find(x=>x.id===a.id),state.invites,published,saved.find(x=>x.id===a.id)):portraitSkip(a,state.invites);
  if(reason)skipped.push(a.name+' · '+reason);
  else matched.push({a,file});
 }
 for(const {a,file} of matched){
  if(!active())return;
  notice('Preparing '+(rows.length+1)+' of '+matched.length+' local previews…');
  let jpeg;
  try{jpeg=await convert(file)}catch{throw Error('Could not prepare '+file.name+'. Choose a valid JPEG, PNG or WebP under 12 MB.')}
  if(!active())return;
  const hash=await jpegHash(jpeg);
  if(!active())return;
  if(hashes.has(hash)||source.artists.some(other=>other.photo===hash)||published.artists.some(other=>other.photo===media(hash)))
   throw Error('This portrait is repeated or already attached to an artist. Check '+file.name+'.');
  let before='';
  if(replace){
   try{before=await replacementBefore(a.photo,active)}
   catch(e){
    if(!active())return;
    if(e.status===401||e.code==='OWNER_CHANGED')throw e;
    skipped.push(a.name+' · Current public portrait could not be verified');continue;
   }
   if(!active())return;
  }
  hashes.add(hash);rows.push({id:a.id,name:a.name,file:file.name,jpeg,hash,before});
 }
 if(!active()||snapshot!==JSON.stringify(d))return;
 portraitReview={source,version,snapshot,rows,skipped,replace,actor,published};
 modal('Review portrait matches',
  '<p>'+rows.length+' image'+(rows.length===1?'':'s')+' ready for private upload. '+(replace?'Compare both images and select each replacement.':'Check the artist and crop, and deselect any you want to leave out.')+'</p>'+
  portraitSkipped(skipped)+
  '<ul class="bulk-list">'+rows.map(r=>'<li class="tile stack tight">'+(replace?
   '<h3>'+esc(r.name)+'</h3><small>'+esc(r.file)+'</small><div class="portrait-comparison">'+
   '<figure><img src="data:image/jpeg;base64,'+r.before+'" alt="Current public portrait for '+esc(r.name)+'" width="140" height="140"><figcaption>Current public portrait</figcaption></figure>'+
   '<figure><img src="data:image/jpeg;base64,'+r.jpeg+'" alt="Proposed replacement for '+esc(r.name)+'" width="140" height="140"><figcaption>Proposed replacement</figcaption></figure></div>':
   '<div class="portrait-sample"><img src="data:image/jpeg;base64,'+r.jpeg+'" alt="Square portrait preview for '+esc(r.name)+'" width="140" height="140">'+
   '<div><h3>'+esc(r.name)+'</h3><small>'+esc(r.file)+'</small></div></div>')+
   '<label class="check"><input data-portrait-choice type="checkbox" value="'+esc(r.id)+'" '+(replace?'':'checked')+'>'+(replace?'Replace ':'Include ')+esc(r.name)+'</label></li>').join('')+'</ul>'+
  (rows.length?'<p class="warn">Uploads change this tab’s draft and clear the profile and image approvals. Check credit and permissions on each card before publishing. Save draft separately to keep the assignment. The public version stays unchanged.</p>':'')+
  '<div class="buttons">'+btn('portraitBatch','Choose other files')+(rows.length?btn('applyPortraitBatch','Upload selected to draft','main'):'')+'</div>');
 pop.scrollTop=0;$('#dlgtitle').tabIndex=-1;$('#dlgtitle').focus();
}
async function applyPortraitBatch(){
 const plan=portraitReview;
 if(!plan||plan.source!==d||plan.version!==state.version||plan.actor!==state.actor||
    plan.published!==state.published||plan.snapshot!==JSON.stringify(d))
  throw Error('Draft changed. Preview the portrait files again.');
 const chosen=new Set(all('[data-portrait-choice]:checked').map(el=>el.value));
 const rows=plan.rows.filter(r=>chosen.has(r.id));
 if(!rows.length)throw Error('Select at least one portrait to upload.');
 const base=state,active=()=>pop.open&&portraitReview===plan&&state===base;
 portraitUploading=true;portraitChecking=true;
 const controls=all('#pop button,#pop input');
 controls.forEach(el=>{el.disabled=el.dataset.act!=='close'});
 $('#modalmsg').textContent='Checking the latest saved draft and artist reviews…';
 const done=[],completed=new Set(),skippedIds=new Set(),skipped=[...plan.skipped],remaining=[];
 let failure='';
 try{
  const latest=await api('load');
  if(!active())return;
  const conflict=(unconfirmed=false)=>{throw Error('Another owner changed the saved draft or release'+(unconfirmed?', or the saved workspace could not be confirmed.':'.')+' Keep your edits, refresh or compare the saved version, then preview again.')};
  checkReviewWorkspace(latest,base,conflict);
  // From here an upload can commit. Keep the dialog open until the receipt
  // reports which files were added. Only the preceding read can be cancelled.
  portraitChecking=false;
  controls.forEach(el=>{el.disabled=true});
  const working=plan.replace?sanitise(d).artists:d.artists,savedArtists=plan.replace?sanitise(latest.draft).artists:latest.draft.artists;
  for(const r of rows){
   const a=working.find(x=>x.id===r.id),saved=savedArtists.find(x=>x.id===r.id);
   const reason=plan.replace?replacementSkip(a,latest.invites,latest.published,saved):portraitSkip(a,latest.invites,latest.published);
   if(reason){skippedIds.add(r.id);skipped.push(r.name+' · '+reason);continue}
   $('#modalmsg').textContent='Uploading '+(done.length+1)+' · '+r.name;
   const {id}=await api('upload',{jpeg:r.jpeg});
   if(id!==r.hash||d.artists.some(a=>a.photo===id))
    throw Error('The service returned an invalid or repeated portrait. Stop and review.');
   const copy=structuredClone(d),target=copy.artists.find(a=>a.id===r.id);
   target.photo=id;target.profileOK=false;target.photoOK=false;
   d=sanitise(copy);rememberPortrait(id,r.jpeg);mark();done.push(r.name);completed.add(r.id);
  }
 }catch(ex){
  if(portraitChecking&&!active())return;
  failure=ex.status===401?'Sign in again before saving or retrying the remaining images.':ex.message||'An upload failed. Review the remaining images.';
  for(const row of rows)if(!completed.has(row.id)&&!skippedIds.has(row.id))remaining.push(row.name);
 }finally{portraitUploading=false;portraitChecking=false;portraitReview=null}
 render();
 modal('Private portrait upload result',
  '<p>'+done.length+' portrait'+(done.length===1?'':'s')+' added to this tab. No draft save or publication was performed.</p>'+
  (failure?'<p class="warn" role="alert">'+esc(failure)+'</p>':'')+
  (done.length?'<div class="tile"><h3>Added to draft</h3><ul>'+done.map(n=>'<li>'+esc(n)+'</li>').join('')+'</ul></div><p>Review credit and the profile and image permissions on each card. Save draft when ready.</p>':'')+
  portraitSkipped(skipped)+
  (remaining.length?'<div class="tile"><h3>Not uploaded</h3><ul>'+remaining.map(n=>'<li>'+esc(n)+'</li>').join('')+'</ul></div>':'')+
  (failure?'<p class="muted">You can reopen the importer after resolving the error. Previously added portraits will be protected.</p>':'')+
  btn('close','Return to artist queue','main'));
 pop.scrollTop=0;$('#dlgtitle').tabIndex=-1;$('#dlgtitle').focus();
}
let recovery=null;
let backupRecovery=null,backupDialog=false;
const recoveryLabels={...labels,notes:'Internal notes',owner:'Follow-up owner',portrait:'Portrait and credit',
 nameOK:'Name approval',profileOK:'Profile approval',photoOK:'Image approval',notice:'Announcement',schedule:'Rounds and set times'};
function recoveryValue(key,value){
 if(key==='schedule'){
  const settings=Object.entries(value.settings).map(([k,v])=>knobNames[k]+' '+v+' min').join(' \u00b7 ');
  const slots=value.slots.map((a,i)=>esc((i+1)+'. '+byId(a.id).name+' \u00b7 '+(roundChoices[a.round||''])+
   (a.start!=null||a.end!=null?' \u00b7 '+stamp(a.start)+' \u2013 '+stamp(a.end):'')+(a.locked?' \u00b7 Locked':'')));
  return '<details><summary>View order and timing</summary>'+esc(settings)+'<ol class="schedule-compare">'+slots.map(text=>'<li>'+text+'</li>').join('')+'</ol></details>';
 }
 if(key==='portrait')return (value.photo?'<img width="96" alt="Portrait" data-picture="'+esc(value.photo)+'">':'No portrait')+'<p>'+esc(value.credit||'No credit')+'</p>';
 if(typeof value==='boolean')return value?'Approved':'Needs review';
 return esc(value||'Blank');
}
function openBackupFile(){
 backupRecovery=null;backupDialog=true;
 modal('Recover from a private draft file',
  '<p>Select a JSON draft previously downloaded from Backstage. It may contain private information. The file stays in this browser while you compare it.</p>'+
  '<p>Only selected artist text, links and internal notes can be copied. Names and IDs must match all 25 artists. The file cannot restore approvals, owners, images, announcements, locks or running order. It is not proof of which copy is newer.</p>'+
  '<div id="backupFileForm" class="stack tight"><label>Private draft JSON<input type="file" id="backupFile" accept=".json,application/json"></label>'+
  '<div class="buttons">'+btn('close','Cancel')+btn('previewBackup','Compare draft file','main')+'</div></div>');
 pop.scrollTop=0;$('#backupFile').focus();
}
async function previewBackup(){
 const form=$('#backupFileForm'),input=$('#backupFile'),file=input?.files[0],source=d,base=state,snapshot=JSON.stringify(d);
 if(!file||file.size>256*1024)throw Error('Select a private draft JSON file up to 256 KB.');
 const active=()=>pop.open&&form.isConnected&&backupDialog;
 form.inert=true;
 try{
  let data;
  try{data=JSON.parse(await file.text())}catch{if(!active())return;throw Error('Cannot read this JSON file. Check its format.')}
  if(!active())return;
  if(source!==d||base!==state||snapshot!==JSON.stringify(d)||input.files[0]!==file)
   throw Error('Draft changed. Choose the backup again.');
  const plan=backupDraftPlan(source,data,state.invites,state.published);
  backupRecovery={plan,data,source,base,snapshot,version:state.version};
  showBackupReview();
 }finally{form.inert=false}
}
function showBackupReview(){
 const {plan}=backupRecovery;
 const eligible=plan.rows.flatMap(r=>r.changes).filter(c=>!c.reason).length;
 modal('Compare private draft file',
  '<p>Choose individual differences. No field is preselected. A blank value clears the current field only if you select it. The current public release stays unchanged. Artist reviews, other fields and existing local edits are protected.</p>'+
  '<form id="backupReview" class="stack tight">'+
  (plan.rows.length?plan.rows.map(row=>'<details class="tile link-details" data-backup-artist="'+esc(row.id)+'" '+(plan.rows.length===1?'open':'')+'>'+
   '<summary><b>'+esc(row.name)+'</b> · '+row.changes.length+' difference'+(row.changes.length===1?'':'s')+'</summary><div class="stack tight">'+row.changes.map(c=>
    '<fieldset class="tile resolve"><legend>'+esc(recoveryLabels[c.key])+'</legend>'+
    '<div class="compare-grid"><div><b>Current tab</b><div>'+recoveryValue(c.key,c.from)+'</div></div><div><b>Downloaded copy</b><div>'+recoveryValue(c.key,c.to)+'</div></div></div>'+
    (c.key!=='notes'&&c.publicValue!==c.from?'<div class="muted"><b>Currently public</b><p>'+esc(c.publicValue||'Not public')+'</p></div>':'')+
    (c.reason?'<p class="warn">'+esc(c.reason)+'</p>':'')+
    '<label class="check"><input type="checkbox" name="backupField" value="'+esc(row.id+':'+c.key)+'" '+(c.reason?'disabled':'')+'>'+esc(c.to?'Copy '+recoveryLabels[c.key]:'Clear '+recoveryLabels[c.key])+'</label></fieldset>'
   ).join('')+'</div></details>').join(''):'<p>No supported artist fields differ from this backup.</p>')+
  '<p id="backupReviewStatus" role="status" aria-live="polite"></p><div class="buttons">'+
  btn('clearBackupSelection','Clear selection','','',eligible?'':'disabled')+btn('recoverBackup','Choose another file')+
  btn('close','Cancel')+btn('applyBackup','Copy selected to draft','main','','disabled')+'</div></form>');
 const form=$('#backupReview');
 form.onsubmit=e=>e.preventDefault();form.onchange=updateBackupReview;updateBackupReview();
 pop.scrollTop=0;$('#dlgtitle').tabIndex=-1;$('#dlgtitle').focus();
}
function backupChoices(form){
 return new FormData(form).getAll('backupField').map(value=>{const [id,key]=value.split(':');return {id,key}});
}
function updateBackupReview(){
 const form=$('#backupReview'),status=$('#backupReviewStatus'),button=$('[data-act=applyBackup]'),choices=backupChoices(form);
 button.disabled=true;
 if(!choices.length){status.textContent='No fields selected.';return}
 try{
  const p=backupRecovery.plan.apply(choices);
  status.textContent=p.fields+' field'+(p.fields===1?'':'s')+' across '+p.artists+' artist'+(p.artists===1?'':'s')+' selected · '+p.cleared+' cleared · '+p.profileApprovals+' profile approvals reset.';
  button.disabled=false;
 }catch(ex){status.textContent=ex.message}
}
async function applyBackup(){
 const review=backupRecovery,form=$('#backupReview');
 const guard=()=>{
  if(!review||!form||review!==backupRecovery||review.source!==d||review.base!==state||
   review.version!==state.version||review.snapshot!==JSON.stringify(d))throw Error('Draft changed. Compare the backup again.');
 };
 guard();
 const choices=backupChoices(form),next=review.plan.apply(choices);
 const active=()=>pop.open&&form.isConnected&&review===backupRecovery;
 const conflict=(unconfirmed=false)=>{throw Error('The saved draft, public details or artist reviews changed'+(unconfirmed?', or could not be confirmed.':'.')+' Keep your edits, refresh or compare the saved draft, then review the backup again.')};
 form.inert=true;
 $('#modalmsg').textContent='Checking the latest saved draft and artist reviews…';
 try{
  const latest=await api('load');
  if(!active())return;
  guard();
  checkReviewWorkspace(latest,review.base,conflict);
  let fresh;
  try{fresh=backupDraftPlan(d,review.data,latest.invites,latest.published).apply(choices)}catch{conflict()}
  if(JSON.stringify(fresh)!==JSON.stringify(next))conflict();
  d=next.draft;dirty=JSON.stringify(d)!==JSON.stringify(state.draft);
  backupRecovery=null;pop.close();render();
  notice(next.fields+' backup fields copied to this tab. '+(dirty?'Review and save when ready.':'Matches the saved draft.')+' Public release unchanged.');
 }catch(ex){if(active())throw ex}
 finally{form.inert=false}
}
function recoveryRow(change){
 const {id,key,index,kind,from,mine,saved}=change;
 const title=(id?byId(id).name+' \u00b7 ':'')+recoveryLabels[key];
 const name='resolve-'+index;
 const option=(side,label)=>'<label class="check"><input required type="radio" name="'+name+'" value="'+side+'">'+label+'</label>';
 if(kind==='conflict'){
  const schedule=key==='schedule';
  return '<fieldset class="tile resolve"><legend>'+esc(title)+'</legend>'+
   '<div class="muted">Before</div>'+recoveryValue(key,from)+
   '<div class="compare-grid"><div><b>My version</b><div>'+recoveryValue(key,mine)+'</div>'+
   (schedule?'':option('mine','Use mine'))+'</div><div><b>Saved version</b><div>'+recoveryValue(key,saved)+'</div>'+
   (schedule?'':option('saved','Use saved'))+'</div></div>'+
   (schedule?'<p>Both schedules changed. To protect locks and avoid overlaps, keep the saved schedule and reapply your changes manually. Download a copy first if needed.</p>'+
    '<label class="check"><input required type="checkbox" name="'+name+'" value="saved">Replace my local schedule with the saved one</label>':'')+'</fieldset>';
 }
 const source={mine:'My edit',saved:'Saved edit',both:'Same edit'}[kind];
 return '<div class="tile"><b>'+esc(title)+'</b><small class="accent"> \u00b7 '+source+'</small><div>'+recoveryValue(key,kind==='saved'?saved:mine)+'</div></div>';
}
async function compareDraft(checked){
 const base=state;
 const latest=checked||await api('load');
 if(!pop.open||base!==state)return;
 checkWorkspaceRead(latest,base);
 if(latest.version<=base.version)
  throw Error('Check the signed-in owner and draft version. Your local edits are still here.');
 const plan=draftPlan(base.draft,d,latest.draft);
 const conflicts=plan.changes.filter(x=>x.kind==='conflict');
 const independent=plan.changes.filter(x=>x.kind!=='conflict');
 const replies=latest.invites.filter(x=>x.suggestion).length;
 recovery={latest,plan};
 modal('Review draft changes',
  '<p>Draft '+base.version+' \u2192 '+latest.version+'. Review the changes below. Combining them only updates this tab. Save draft when ready.</p>'+
  (replies?'<p class="accent">Artist replies waiting for separate review \u00b7 '+replies+'</p>':'')+
  (latest.published.revision!==base.published.revision?'<p class="warn">The public release changed. Check the new preview before publishing.</p>':'')+
  (conflicts.length?'<h3>Choose which edits to keep</h3>':'<p class="accent">No conflicting fields. Your edits can be combined with the saved draft.</p>')+
  '<form id="resolveDraft" class="stack tight">'+conflicts.map(recoveryRow).join('')+
  (independent.length?'<details><summary>Other changes \u00b7 '+independent.length+'</summary><div class="stack tight mt">'+independent.map(recoveryRow).join('')+'</div></details>':'')+
  (plan.resets.length?'<div class="tile warn">Recheck these permissions after combining<ul>'+plan.resets.map(x=>'<li>'+esc(byId(x.id).name+' \u00b7 '+recoveryLabels[x.key])+'</li>').join('')+'</ul></div>':'')+
  '<div class="buttons">'+btn('combine','Combine in this tab','main')+btn('backup','Download my draft')+btn('close','Keep editing')+'</div></form>');
 pop.scrollTop=0;
 $('#dlgtitle').tabIndex=-1;$('#dlgtitle').focus();
 portraits();
}
function combineDraft(){
 const form=$('#resolveDraft');
 if(!recovery||!form.reportValidity())return;
 const {latest,plan}=recovery, choices={};
 for(const [key,value] of new FormData(form))choices[key.slice('resolve-'.length)]=value;
 const combined=plan.combine(choices);
 update(latest);
 d=combined;
 dirty=JSON.stringify(d)!==JSON.stringify(state.draft);
 stage=latest.published.stage==='hidden'?'lineup':latest.published.stage;
 groups=[...(latest.published.releasedRounds||allGroups)];
 pop.close();render();
 notice(dirty?'Combined in this tab. Review and save the draft.':'The saved draft already contains your choices.');
 $('#savebar button')?.focus({preventScroll:true});
}
function replyRow(row){
 const {key,kind,from,saved,artist}=row,title=key==='portrait'?'Portrait and credit':labels[key];
 const value=v=>recoveryValue(key,v);
 if(kind==='saved'||kind==='same')return '<div class="tile" data-reply-field="'+key+'"><b>'+esc(title)+'</b><small class="accent"> &middot; '+(kind==='saved'?'Organiser-only edit — kept':'Both chose the same value — kept')+'</small><div class="compare-grid"><div><b>Original card</b><div>'+value(from)+'</div></div><div><b>Retained saved draft</b><div>'+value(saved)+'</div></div></div></div>';
 const option=(side,label)=>'<label class="check"><input required type="radio" name="reply-'+key+'" value="'+side+'" '+(kind==='artist'&&side==='artist'?'checked':'')+'>'+label+'</label>';
 return '<fieldset class="tile resolve" data-reply-field="'+key+'"><legend>'+esc(title)+'</legend><p class="'+(kind==='conflict'?'warn':'muted')+'">'+(kind==='conflict'?'Both changed this field. Choose which version to keep.':'Artist-only edit. You can keep the saved value instead.')+'</p><b>Original card</b><div>'+value(from)+'</div><div class="compare-grid"><div><b>Saved draft</b><div>'+value(saved)+'</div>'+option('saved','Keep saved')+'</div><div><b>Artist reply</b><div>'+value(artist)+'</div>'+option('artist','Use artist reply')+'</div></div></fieldset>';
}
function showArtistReply(){
 cleanOnly();
 if(pendingReply&&pendingReply.base===state&&pendingReply.artist!==current)
  throw Error('Check the pending artist reply first, or refresh the saved workspace.');
 const a=byId(current),inv=inviteFor(a);if(!inv?.suggestion)return;
 const plan=artistReplyPlan(inv.baseline,a,inv.suggestion);
 replyReview={artist:current,source:d,version:state.version,plan};
 const conflict=plan.changes.filter(x=>x.kind==='conflict'),artist=plan.changes.filter(x=>x.kind==='artist'),retained=plan.changes.filter(x=>x.kind==='saved'||x.kind==='same');
 modal('Artist reply','<p>Review the original card, saved draft and artist reply. Independent organiser edits are kept. Applying your choices closes this reply and updates the private draft only.</p>'+
 (conflict.length?'<p class="warn">Choose a version for every conflicting field ('+conflict.length+').</p>':'<p class="accent">No conflicting edits.</p>')+
 '<form id="resolveReply" class="stack tight">'+[...conflict,...artist,...retained].map(replyRow).join('')+
 (!plan.changes.length?'<p>The artist confirmed the unchanged card. Existing permissions are retained.</p>':'')+
 '<p id="replyOutcome" role="status"></p><div class="buttons">'+btn('accept','Apply choices privately','main')+btn('close','Cancel')+'</div></form>');
 const form=$('#resolveReply');
 const outcome=()=>{try{const next=plan.apply(replyChoices(form));const reset=['nameOK','profileOK','photoOK'].filter(k=>a[k]&&!next[k]);$('#replyOutcome').textContent=reset.length?'Reapproval needed: '+reset.map(k=>recoveryLabels[k]).join(', ')+'.':'Existing approvals are retained. No new approval is granted.'}catch{$('#replyOutcome').textContent='Choose a version for every conflicting field to see which approvals need review.'}};
 form.onsubmit=e=>e.preventDefault();form.onchange=outcome;
 if(pendingReply?.base===state&&pendingReply.artist===current)showReplyReceipt(pendingReply);
 outcome();
 pop.scrollTop=0;$('#dlgtitle').tabIndex=-1;$('#dlgtitle').focus();portraits();
}
function replyChoices(form){return Object.fromEntries([...form.querySelectorAll('input[type=radio]:checked')].map(el=>[el.name.slice('reply-'.length),el.value]))}
// Preserve the comparison in memory, including every explicit choice. A
// failed or contradictory mutation receipt is not permission to replay it.
function showReplyReceipt(receipt){
 const form=$('#resolveReply');if(!form||receipt!==pendingReply||receipt.base!==state)return;
 for(const radio of form.querySelectorAll('input[type=radio]')){
  const value=receipt.choices[radio.name.slice('reply-'.length)];
  if(value!==undefined)radio.checked=radio.value===value;
 }
 for(const field of form.querySelectorAll('fieldset'))field.disabled=true;
 form.querySelector('[data-act=accept]').hidden=true;
 if(!$('#replyReceiptStatus')){
  form.insertAdjacentHTML('afterbegin','<div id="replyReceipt" class="tile stack tight"><p id="replyReceiptStatus" role="status"></p>'+
   '<p class="muted">Checking only reads your saved workspace. No reply is sent again automatically.</p>'+
   '<div class="buttons">'+btn('checkReplyReceipt','Check saved reply','main')+btn('reloadReplyReceipt','Reload saved workspace','','','hidden')+'</div><a href="/admin/" target="_blank" rel="noopener" id="replyReceiptSignIn" hidden>Open Backstage in another tab</a></div>');
 }
 $('#replyReceiptStatus').textContent='Could not confirm the private change. Your review choices are still here. Check the saved reply before applying again.';
 $('#replyReceipt [data-act=checkReplyReceipt]').focus();
}
async function checkReplyReceipt(reload=false){
 const receipt=pendingReply,form=$('#resolveReply'),status=$('#replyReceiptStatus');
 if(!receipt||receipt.base!==state||!status||!form||!pop.open)return;
 const active=()=>pop.open&&form.isConnected&&pendingReply===receipt&&state===receipt.base;
 const reloadButton=$('[data-act=reloadReplyReceipt]');
 if(reload&&reloadButton.hidden)return;
 status.textContent='Checking the saved reply...';$('#modalmsg').textContent='';
 replyChecking=true;
 let latest;
 try{
  latest=await api('load');if(!active())return;
  checkWorkspaceRead(latest,receipt.observed||receipt.base);
 }catch(ex){
  if(!active())return;
  const ownerLost=ex.status===401||ex.code==='OWNER_CHANGED';
  $('#replyReceiptSignIn').hidden=!ownerLost;
  status.textContent=ownerLost?
   'Could not check the saved reply. Restore the original owner sign-in in another tab, then check again.':
   'Could not check the saved reply. Your review choices are still here. Try again.';
  return;
 }finally{replyChecking=false}
 receipt.observed=latest;$('#replyReceiptSignIn').hidden=true;
 const {base,artist,expected,invite}=receipt;
 const remaining=latest.invites.find(i=>i.artist===artist);
 const confirmed=latest.version===base.version+1&&!remaining&&
  sameDraftValue(latest.draft,expected)&&sameDraftValue(latest.published,base.published);
 if(confirmed||reload){
  update(latest);stage=latest.published.stage==='hidden'?'lineup':latest.published.stage;
  groups=[...(latest.published.releasedRounds||allGroups)];
  pop.close();render();await edit(artist);
  notice(confirmed?'Artist reply confirmed in the saved draft. No second write was sent.':
   'Loaded the saved workspace. Review its current details before taking another action.');
  return;
 }
 if(latest.version===base.version&&sameDraftValue(remaining,invite)){
  // No matching change was confirmed, but the original pending reply is
  // still available. A deliberate retry retains the original version guard.
  pendingReply=null;$('#replyReceipt').remove();
  for(const field of form.querySelectorAll('fieldset'))field.disabled=false;
  const apply=form.querySelector('[data-act=accept]');apply.hidden=false;apply.focus();
  notice('The saved reply is still pending. Review your choices and apply only when ready.');
  return;
 }
 status.textContent='A newer or different saved workspace is available. This check cannot confirm your reviewed choices. Reload it and review before making another change.';
 reloadButton.hidden=false;
}
async function applyArtistReply(){
 cleanOnly();const form=$('#resolveReply'),reviewing=replyReview;
 const active=()=>form?.isConnected&&pop.open&&replyReview===reviewing;
 const guard=()=>{
  cleanOnly();
  if(!active()||!reviewing||reviewing.artist!==current||reviewing.version!==state.version||reviewing.source!==d)throw Error('Reload the artist reply before applying changes.');
 };
 guard();
 if(pendingReply?.base===state){showReplyReceipt(pendingReply);return}
 if(!form.reportValidity())return;
 const choices=replyChoices(form),next=reviewing.plan.apply(choices),a=byId(current);
 // Only a newly adopted nonempty image needs review. Keeping an existing photo,
 // removing it or accepting text alone must not depend on unrelated previews.
 if(next.photo&&next.photo!==a.photo){
  const image=form.querySelector('[data-reply-field="portrait"] img[data-picture="'+next.photo+'"]');
  if(!image?.hasAttribute('src')||!image.complete||!image.naturalWidth)
   throw Error('Review the replacement portrait first. Retry its preview or keep the saved portrait.');
  const fields=[...form.querySelectorAll('fieldset')];
  replyChecking=true;fields.forEach(el=>el.inert=true);
  $('#modalmsg').textContent='Checking the selected replacement portrait...';
  try{
   const {jpeg}=await api('photo',{id:next.photo});await verifyPortrait(next.photo,jpeg);
   if(!active())return;
   guard();
  }catch(ex){
   if(!active())return;
   if(ex.status===401||ex.code==='OWNER_CHANGED')throw ex;
   throw Error('The replacement portrait could not be verified. Retry applying your choices or keep the saved portrait. The reply has not been closed.');
  }finally{replyChecking=false;fields.forEach(el=>el.inert=false)}
 }
 // Cancellation is only possible during the read-only preflight. Once the
 // acceptance is sent, do not imply that closing the dialog cancels the write.
 guard();
 const base=state,artist=current,invite=inviteFor(a);
 const expected=sanitise({...base.draft,artists:base.draft.artists.map(row=>row.id===artist?next:row)});
 replyApplying=true;form.inert=true;
 try{await write('accept',{artist,replyChoices:choices},expected)}
 catch(ex){
  if((ex.structured&&ex.status>=400&&ex.status<500)||ex.status===401||ex.code==='OWNER_CHANGED')throw ex;
  // Only a definite server rejection permits the ordinary failure path.
  pendingReply={base,artist,expected,invite,choices};
  form.inert=false;showReplyReceipt(pendingReply);return;
 }finally{form.inert=false;replyApplying=false}
 pop.close();render();await edit(artist);notice('Artist reply reviewed. Public release unchanged.');
}
function sessionDialog(ex){
 resetPortraitReads();backupRecovery=null;
 const changed=ex.code==='OWNER_CHANGED';
 modal(changed?'Your owner session changed':'Check your session',
  '<p>'+esc(ex.message)+'</p>'+
  '<p>This tab was opened by <b>'+esc(state.actor)+'</b>. Keep it open and sign in as that owner in another tab (sign out there first if needed), then check sign-in here. Nothing will be saved or published automatically.</p>'+
  (dirty?'<p class="accent">Your unsaved working edits remain in this tab.</p>':'')+
  '<div class="buttons"><a class="btn" href="/admin/" target="_blank" rel="noopener">Open Backstage in a new tab</a>'+
  btn('resumeSession','Check sign-in and resume','main')+'</div>'+
  '<p class="muted">A downloaded copy contains the applied working draft and may include private notes.'+
  (editing?' It does not include unapplied changes or an unuploaded portrait in the open card. Keep this tab open.':'')+'</p>'+
  '<div class="buttons">'+btn('backup','Download my draft')+btn('reload','Discard and open saved draft','danger')+'</div>');
 pop.scrollTop=0;$('#dlgtitle').tabIndex=-1;$('#dlgtitle').focus();
}
async function resumeSession(){
 const base=state,latest=await api('load');
 if(!pop.open||base!==state)return;
 checkWorkspaceRead(latest,base);
 // The version guard on save must still compare against the original draft.
 // Do not update the base, close the editor, or upload a local portrait here.
 // If the saved draft advanced, the normal three-way review follows on save.
 if(dirty||editing){
  pop.close();
  notice(latest.version>base.version?'Signed in again. The saved draft changed; save to review and combine your edits.':'Signed in again. Your edits are still here; save when ready.');
  $('#savebar button')?.focus({preventScroll:true});return;
 }
 update(latest);stage=state.published.stage==='hidden'?'lineup':state.published.stage;
 groups=[...(state.published.releasedRounds||allGroups)];pop.close();render();
 notice('Signed in again. Review the latest saved draft before taking action.');
}
async function action(key,v){
 switch(key){
 case 'retryOwnerLoad':if(!review&&$('#ownerLoad'))await openOwnerWorkspace(true);return;
 case 'restartOwnerLoad':if(!ownerLoading&&!review&&$('#ownerLoad')?.dataset.actor){gate();$('[name=email]')?.focus({preventScroll:true})}return;
 case 'checkVerifySession':await checkVerifySession();return;
 case 'useReceivedCode':if($('#requestRecovery')){gate(true);$('[name=code]').focus({preventScroll:true})}return;
 case 'restartRequest':if($('#requestRecovery')){gate();$('[name=email]').focus({preventScroll:true})}return;
 case 'continueVerifiedSession':await continueVerifiedSession(v);return;
 case 'retryExistingCode':if($('#verifyRecovery')?.dataset.unsigned==='yes'){gate(true);$('[name=code]')?.focus({preventScroll:true})}return;
 case 'restartVerify':if($('#verifyRecovery')){gate();$('[name=email]')?.focus({preventScroll:true})}return;
 case 'retryArtistRead':if(review&&!$('#profile'))await openArtistReview();return;
 case 'checkArtistReceipt':await checkArtistReceipt();return;
 case 'close':pop.close();return;
 case 'gate':if(!$('#access')?.dataset.pending)gate();return;
 case 'clearPhoto':$('#profile').clearPortrait();return;
 case 'submitArtist':{
  if(reading)throw Error('Wait for the image to finish.');
  const f=$('#profile');f.checkPermissions();if(!f.reportValidity())return;
  if(!f.elements.approve.checked){f.elements.approve.focus();throw Error('Confirm the current details before sending.')}
  const data=Object.fromEntries(new FormData(f));
  const payload={token:review,profile:profile({...data,photo:photoId}),jpeg:changedImage?picture:undefined,approve:!!data.approve};
  try{
   const receipt=await holdEditor(()=>api('artistSubmit',payload));
   if(receipt?.ok!==true)throw Error('Could not confirm receipt. Your changes are still in this tab.');
  }catch(ex){
   const status=$('#artistReceiptStatus');
   if(status){
    status.hidden=false;
    $('#artistReceiptControls').hidden=false;
    status.textContent=ex.status===403||ex.status===409||ex.status===410?
     'This link can no longer accept changes. Your edits are still in this tab. If you already sent the card, confirm receipt with an organiser before using a replacement link.':
     'Receipt could not be confirmed. The organisers may already have your card. Keep this tab open and check receipt before retrying.';
   }
   throw ex;
  }
  dirty=false;changedImage=false;
  root.innerHTML='<div class="gate"><div>'+crest+'<h2>Details received</h2><p class="mt">Thanks. The organisers will review your card before publication.</p></div></div>';return;
 }
 case 'logout':if(dirty&&!confirm('Discard unsaved edits and sign out?'))return;await api('logout');gate();return;
 case 'go':
  if(editing){await prepareEditor();applyEditor()}
  if(v.startsWith('artists:')){
   const [,status,owner]=v.split(':');
   if(!Object.hasOwn(reviewQueues,status)||!Object.hasOwn(ownerQueues,owner))throw Error('Unknown artist queue.');
   filter=status;ownerQueue=owner;search='';page='artists';render();window.scrollTo(0,0);$('#find')?.focus();return;
  }
  page=v;render();window.scrollTo(0,0);focusWorkspace();return;
 case 'discard':if(confirm('Discard your local edits and reload the saved draft?'))await load();return;
 case 'refresh':await load();return;
 case 'clearActivity':activitySearch='';activityKind='';activity();$('#activitySearch')?.focus();return;
 case 'recoverBackup':openBackupFile();return;
 case 'previewBackup':await previewBackup();return;
 case 'clearBackupSelection':all('#backupReview [name=backupField]').forEach(el=>{el.checked=false});updateBackupReview();return;
 case 'applyBackup':await applyBackup();return;
 case 'clearArtists':filter='';ownerQueue='';search='';artists();$('#find')?.focus();return;
 case 'save':
  root.inert=true;
  try{if(editing)await prepareEditor();await save()}finally{root.inert=false}
  return;
 case 'checkSave':await checkDraftSave();return;
 case 'compareDraft':await compareDraft();return;
 case 'combine':combineDraft();return;
 case 'resumeSession':await resumeSession();return;
 case 'edit':await edit(v);return;
 case 'reviewMove':
  if(!v||!byId(v)||!queuedArtists().some(a=>a.id===v))return;
  if(reading)throw Error('Wait for the image to finish.');
  if(editing&&!confirm('Discard unsaved changes on this artist card?'))return;
  editing=false;dirty=JSON.stringify(d)!==JSON.stringify(state.draft);
  $('#savebar').innerHTML=saveControls();await edit(v);return;
 case 'back':
  if(editing&&!confirm('Discard unsaved changes on this artist card?'))return;
  editing=false;dirty=JSON.stringify(d)!==JSON.stringify(state.draft);returnToRoster(current);return;
 case 'apply':
 case 'applyNext':{
  const id=current,next=key==='applyNext'?adjacentArtist(id,1):null;
  await prepareEditor();applyEditor();
  if(next){
   $('#savebar').innerHTML=saveControls();
   await edit(next.id);
  }else returnToRoster(id);
  notice(dirty?'Working draft updated. Save when ready.':'No changes to save.');return;
 }
 case 'paste':paste();return;
 case 'import':reviewBulk();return;
 case 'previewProfiles':await reviewProfiles();return;
 case 'profileImportAll':chooseProfileImports(true);return;
 case 'profileImportNone':chooseProfileImports(false);return;
 case 'confirmProfileImport':await applyProfileImport();return;
 case 'editBulk':paste(bulkReview.text);return;
 case 'fixRow':paste(bulkReview.text,+v);return;
 case 'bulkSelectAll':chooseBulkRows(true);return;
 case 'bulkSelectNone':chooseBulkRows(false);return;
 case 'applyBulk':await applyBulk();return;
 case 'portraitBatch':choosePortraitBatch();return;
 case 'previewPortraitBatch':await previewPortraitBatch();return;
 case 'applyPortraitBatch':await applyPortraitBatch();return;
 case 'invite':{
  cleanOnly();if(inviteFor(byId(current))&&!confirm('Expire the earlier link and create a replacement?'))return;
  const secret=await write('invite',{artist:current});
  linkValue=location.origin+'/admin/#review='+secret;
  await edit(current);
  modal('Private review link','<p>For '+esc(byId(current).name)+' only. Copy it now. The link is valid for one submission within seven days. Creating another invalidates it.</p><textarea readonly id="privateLink">'+esc(linkValue)+'</textarea>'+btn('copy','Copy link','main'));return;
 }
 case 'copy':try{await navigator.clipboard.writeText(linkValue);notice('Copied')}catch{$('#privateLink').select();notice('Select Copy to save this link.')}return;
 case 'suggestion':showArtistReply();return;
 case 'accept':await applyArtistReply();return;
 case 'checkReplyReceipt':await checkReplyReceipt();return;
 case 'reloadReplyReceipt':await checkReplyReceipt(true);return;
 case 'revoke':
  cleanOnly();if(!confirm('Close this link and discard any pending reply?'))return;
  await write(key,{artist:current});pop.close();await edit(current);return;
 case 'place':placement(byId(v));return;
 case 'pick':{
  const ids=Object.fromEntries(d.artists.filter(a=>!a.round&&!a.locked).map(a=>[a.id,a.name]));
  if(!Object.keys(ids).length)throw Error('No unassigned DJs.');
  modal('Round '+v,'<label>Unassigned artist'+select('pickId',ids,'')+'</label>'+btn('picked','Assign','main',v));return;
 }
 case 'picked':placeArtist({kind:'move',id:$('[name=pickId]').value,round:+v});return;
 case 'move':placeArtist({kind:'move',id:v,round:+$('[name=newRound]').value});return;
 case 'up':case 'down':placeArtist({kind:key,id:v});return;
 case 'swap':placeArtist({kind:'swap',id:v,other:$('[name=other]').value});return;
 case 'confirmSlot':
  if(!pendingSlot)throw Error('Choose the placement again.');
  placeArtist(pendingSlot.command,true);return;
 case 'scheduleFocus':{
  if(page!=='times'&&page!=='publish')return;
  if(page==='publish'){page='times';render()}
  const target=JSON.parse(v),row=target.id&&all('[data-set]').find(el=>el.dataset.set===target.id);
  const el=row?(byId(target.id).locked?row.querySelector('[type=checkbox]'):row.querySelector('[data-time="'+target.field+'"]')):
   all('[data-knob]').find(el=>el.name===target.field);
  focusSchedule(el);return;
 }
 case 'scheduleReview':{
  if(page!=='times')return;
  const item=[...$('#scheduleErrorList').children].find(li=>li.dataset.key===v);
  if(item){$('#scheduleErrors').open=true;focusSchedule(item)}return;
 }
 case 'scheduleGroup':{
  if((page!=='times'&&page!=='publish')||!byId(v))return;
  page='rounds';render();
  const el=all('[data-act=place]').find(b=>b.dataset.val===v&&!b.disabled);
  if(el)focusSchedule(el);else{window.scrollTo(0,0);focusWorkspace()}
  return;
 }
 case 'scheduleArtist':
  if((page==='times'||page==='publish')&&byId(v)){filter='';ownerQueue='';search='';page='artists';render();await edit(v)}return;
 case 'arrange':reviewFit();return;
 case 'confirmFit':{
  if(!pendingFit?.count||pendingFit.source!==d||pendingFit.snapshot!==JSON.stringify(d))
   throw Error('Draft changed. Close this review and fit the times again.');
  d.artists=planFit(d).artists;
  dirty=JSON.stringify(d)!==JSON.stringify(state.draft);
  $('#savebar').innerHTML=saveControls();
  pop.close();times();return;
 }
 case 'sheet':await sheet();return;
 case 'printCrewSheet':printCrewSheet();return;
 case 'allRounds':groups=groups.length===5?[]:[...allGroups];publish();return;
 case 'stage':stage=v;publish();return;
 case 'openPublicationCheck':publicationRecovery();return;
 case 'checkPublication':await checkPublication();return;
 case 'retryPublicationStorage':{
  checkPublicationStorage();syncPublicationStorageUI();
  if(pendingPublication){publicationRecovery();return}
  if(publicationStorageBlocked){$('#publicationStorageMessage').textContent='Publishing is paused. Session storage is still unavailable. Allow session storage, then check again.';return}
  const next=all('#view [data-act=selectProfiles],#view [data-act=confirmRelease]').find(b=>!b.disabled)||$('#verifyFeeds');
  next?.focus({preventScroll:true});return;
 }
 case 'selectProfiles':if(!publicationReviewReady())return;profileReleasePicker();return;
 case 'profileSelectAll':case 'profileSelectNone':
  all('#selectedProfiles [name=profileArtist]').forEach(el=>{el.checked=key==='profileSelectAll'});profileSelectionChanged();return;
 case 'reviewSelectedProfiles':if(!publicationReviewReady())return;reviewSelectedProfileRelease();return;
 case 'profileSelectBack':if(!publicationReviewReady())return;profileReleasePicker(true);return;
 case 'publishSelectedProfiles':await publishSelectedProfileRelease();return;
 case 'confirmRelease':{
  if(!publicationReviewReady())return;
  cleanOnly();
  const next=release(sanitise(d),stage,state.published.revision+1,Date.now(),selection());
  const changes=diff(next,state.published);
  releaseApproval={source:d,version:state.version,preview:JSON.stringify({...next,publishedAt:''})};
  modal('Check release '+next.revision,'<p>'+(stage==='hidden'?'Withdraw the public lineup and artist cards?':'Release '+stageTitle(next).toLowerCase()+' to the website, supported apps and venue screen?')+
   ' No messages will be sent.</p>'+withheldReview(withheldProfiles(d,stage))+
   reviewLinks(linkReview(state.published,next),true)+reviewProfilesForRelease(profileReview(state.published,next),true)+
   '<div class="scroll tile" tabindex="0" role="region" aria-label="All release changes">'+changes.map(esc).join('<br>')+'</div>'+
   check('I checked the public details and release permissions.','approveRelease',false)+
   btn('publish',stage==='hidden'?'Confirm withdrawal':'Publish now',stage==='hidden'?'danger':'main'));
  mountProfileReview(pop);pop.scrollTop=0;return;
 }
 case 'publish':{
  if(pendingPublication){publicationRecovery();return}
  cleanOnly();
  const next=release(sanitise(d),stage,state.published.revision+1,Date.now(),selection());
  if(releaseApproval?.source!==d||releaseApproval.version!==state.version||
     releaseApproval.preview!==JSON.stringify({...next,publishedAt:''}))throw Error('Release changed. Close and review the latest release.');
  const links=$('[name=approveLinks]'),permissions=$('[name=approveRelease]');
  if(linkReview(state.published,next).confirm&&!links?.checked){
   links?.focus();throw Error('Review the public links first.');
  }
  const profiles=$('[name=approveProfiles]');
  if(profileReview(state.published,next).confirm&&!profiles?.checked){
   profiles?.focus();throw Error('Review the public profile details and portraits first.');
  }
  if(!permissions?.checked){permissions?.focus();throw Error('Confirm the public preview first.')}
  await published('publish',{stage,releasedRounds:selection()},next);return;
 }
 case 'past':{
  const p=await api('past',{revision:+v});
  const plan=planRestore(d,p,+v);
  restoreTarget={past:p,source:d,snapshot:JSON.stringify(d),version:state.version};
  modal('Revision '+v,'<p>'+esc(stageTitle(p))+' · '+when(p.publishedAt)+'</p><div class="scroll">'+preview(p)+'</div>'+
   (plan?dirty?'<p>Save or discard your draft to review a restore.</p>':'<div class="buttons">'+btn('restoreProfiles','Restore selected profile fields','main')+btn('restore','Review full draft restore')+'</div>':''));
  portraits();return;
 }
 case 'restore':cleanOnly();reviewRestore();return;
 case 'confirmRestore':cleanOnly();await restore();return;
 case 'restoreProfiles':reviewProfileRestore();return;
 case 'confirmProfileRestore':await restoreSelectedProfiles();return;
 case 'backup':{
  const u=URL.createObjectURL(new Blob([JSON.stringify(d,null,2)],{type:'application/json'})),a=document.createElement('a');
  a.href=u;a.download='Showdown-private-draft-'+state.version+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);return;
 }
 case 'reload':
  if(dirty&&!confirm('Discard all unsaved edits and load the saved draft?'))return;
  await load(true);pop.close();return;
 }
}
document.addEventListener('click',async e=>{
 const b=e.target.closest('[data-act]');if(!b)return;
 if(busy){
  // Let touch users cancel a read-only review preflight as well as
  // keyboard users pressing Escape. Its late response is ignored.
  if(b.dataset.act==='close'&&($('#releaseRecoveryStatus')||$('#saveCheckStatus')||$('#crewSheetReview')||portraitChecking||replyChecking||['#bulkSelection','#profileImport','#profileRestore','#fullRestore','#backupFileForm','#backupReview'].some(s=>$(s)?.inert)))pop.close();
  return;
 }
 const key=b.dataset.act,card=$('#profile'),transition=!!card&&editorTransitions.has(key);
 busy=true;actionTrigger=b;b.disabled=true;
 try{
  // A newly selected portrait has not marked the editor dirty until decoding
  // completes. Never let a clean-looking tab abandon the pending selection.
  if(transition&&reading)throw Error('Wait for the image to finish.');
  if(transition)await holdEditor(()=>action(key,b.dataset.val));
  else await action(key,b.dataset.val);
 }
 catch(ex){
  if(state&&(ex.status===401||ex.code==='OWNER_CHANGED')){
   sessionDialog(ex);
  }else if(ex.status===409&&b.dataset.act==='save'&&dirty){
   modal('Draft changed','<p>Another change arrived before your save. Your edits are still in this tab. Compare them with the latest saved draft before trying again.</p>'+
    btn('compareDraft','Review changes','main')+'<p class="muted">A downloaded copy may contain private notes. Keep it secure.</p>'+
    '<div class="buttons">'+btn('backup','Download my draft')+btn('reload','Discard and reload','danger')+'</div>');
  }else if(state&&ex.status===409){
   modal('Saved draft changed', '<p>'+esc(ex.message)+'</p><p>Your copy can contain private notes. Store it securely.</p>'+btn('backup','Download my draft')+btn('reload','Reload saved version'));
  }else err(ex)
 }finally{
  busy=false;actionTrigger=null;b.disabled=false;
  if(page==='publish'&&publicationStorageBlocked)syncPublicationStorageUI();
  if(key==='sheet'&&!pop.open&&b.isConnected)b.focus({preventScroll:true});
  if((transition||key==='submitArtist')&&card?.isConnected&&b.isConnected&&!pop.open&&document.activeElement===document.body)
   b.focus({preventScroll:true});
 }
});
pop.addEventListener('cancel',e=>{if((portraitUploading&&!portraitChecking)||publicationSending||replyApplying)e.preventDefault()});
pop.addEventListener('close',()=>{linkValue='';if(!pop.open){const opener=dialogReturn;dialogReturn=null;dialogHeaderSize.disconnect();const bulkClosed=!!bulkReview;pop.innerHTML='';recovery=null;pendingSheet=null;bulkReview=null;portraitReview=null;releaseApproval=null;replyReview=null;profileSelection=null;
  backupRecovery=null;if(backupDialog){backupDialog=false;$('[data-act=recoverBackup]')?.focus({preventScroll:true})}
  if(bulkClosed)$('[data-act=paste]')?.focus({preventScroll:true});
  if(portraitDialog){portraitDialog=false;$('[data-act=portraitBatch]')?.focus({preventScroll:true})}
  if(restoreTarget){const id=restoreTarget.past.revision;restoreTarget=null;all('[data-act=past]').find(b=>+b.dataset.val===id)?.focus()}
 if(pendingFit){pendingFit=null;$('[data-act=arrange]')?.focus()}
 if(pendingSlot){focusArtist(pendingSlot.command.id);pendingSlot=null}
 if(document.activeElement===document.body||pop.contains(document.activeElement)){
  if(opener?.isConnected&&!opener.disabled&&opener!==document.body)opener.focus({preventScroll:true});
  else if(state)focusWorkspace();
 }}});
addEventListener('beforeunload',e=>{if(dirty||reading||$('#profile')?.inert){e.preventDefault();e.returnValue=''}});
async function start(){
 if(review){
  await openArtistReview();
  return;
 }
 await openOwnerWorkspace();
}
start();


// Planning records are deliberately separate from the Melbourne draft and release API.
function openSeason(){
 const zones={VIC:'Melbourne',NSW:'Sydney',QLD:'Brisbane',WA:'Perth',SA:'Adelaide',TAS:'Hobart',ACT:'Sydney',NT:'Darwin'};
 const tasks=['Venue booked','Entries open','Lineup confirmed','Photos cleared','Rounds drawn','Times confirmed'];
 const key='showdown.season.v1'+(rehearsal?'.practice':'');
 const box=document.createElement('dialog');
 box.className='season';
 box.setAttribute('aria-label','Event planner');
 root.append(box);
 box.onclose=()=>box.remove();
 const get=q=>box.querySelector(q);
 const field=k=>get('[name="'+k+'"]');
 const valid=p=>p&&Object.hasOwn(zones,p.region)&&typeof p.region==='string'&&
 ['city','venue','date','start','notes'].every(k=>typeof p[k]==='string'&&p[k].length<=500)&&p.city.trim()&&
 /^\d{4}-\d\d-\d\d$/.test(p.date)&&Number.isFinite(Date.parse(p.date))&&new Date(p.date).toISOString().slice(0,10)===p.date&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(p.start)&&
 ['rounds','size','minutes','gap','window'].every(k=>Number.isInteger(p[k])&&p[k]>=(k==='gap'?0:1)&&p[k]<=({rounds:20,size:50,minutes:180,gap:60,window:1440})[k])&&
 Array.isArray(p.done)&&p.done.length===tasks.length&&p.done.every(v=>typeof v==='boolean');
 let plans=[],snapshot,shared=false,version=-1,byline='',busy=false;
 box.oncancel=e=>{if(busy)e.preventDefault()};
 async function sync(next=null,copy=false){
  if(busy)return;
  busy=true;
  const buttons=[...box.querySelectorAll('button,input,textarea')].filter(b=>!b.disabled);
  buttons.forEach(b=>b.disabled=true);
  const status=get('[role=status]');
  status.textContent=next?'Saving shared plans…':'Loading shared plans…';
  try{
   const data=next?await api('savePlans',{version,items:next}):await api('loadPlans');
   if(!box.isConnected)return;
   if(!Array.isArray(data.items)||data.items.length>50||!data.items.every(valid)||!Number.isSafeInteger(data.version)||data.version<0||
      (next&&data.version!==version+1))throw Error('Refresh to check the shared version.');
   version=data.version;plans=data.items;shared=true;
   byline=data.actor&&data.changed?'Last saved by '+data.actor+' · '+when(data.changed):'Visible to Dene and Joel';
   if(copy)edit(copy);else index();
   if(next)get('[role=status]').textContent='Saved for Dene and Joel.';
  }catch(e){
   status.textContent=e.message;
   if(next){
    const refresh=document.createElement('button');refresh.textContent='Reload shared plans';
    refresh.type='button';refresh.onclick=()=>{if(confirm('Discard these edits and reload shared plans?'))sync()};
    status.append(' ',refresh);
   }
  }finally{busy=false;buttons.forEach(b=>b.disabled=false)}
 }
 function localView(){
  try{loadPlans();shared=false;index()}
  catch{frame('Device storage unavailable','<button id="cloudOnly">Open shared plans</button>');get('#cloudOnly').onclick=()=>sync()}
 }
 function loadPlans(){
  snapshot=localStorage.getItem(key);
  plans=JSON.parse(snapshot||'[]');
  if(!Array.isArray(plans)||!plans.every(valid))throw Error();
 }
 function persist(next){
  if(shared)return sync(next);
  try{
   if(localStorage.getItem(key)!==snapshot)throw Error();
   const value=JSON.stringify(next);
   localStorage.setItem(key,value);
   plans=next;snapshot=value;index();
  }catch{get('[role=status]').textContent='Couldn’t save. Check browser storage or reopen the planner to see changes from another tab.'}
 }
 function frame(title,html){
  box.innerHTML='<div class="row"><span class="eyebrow">SHOWDOWN / Australia</span><button type="button" id="leavePlan">Close</button></div><h2>'+title+'</h2>'+html+'<p role="status"></p>';
  get('#leavePlan').onclick=()=>box.close();
  box.scrollTop=0;
 }
 function index(){
  const sorted=plans.map((p,i)=>({p,i})).sort((a,b)=>a.p.date.localeCompare(b.p.date));
  frame('Event planner','<div class="seasonLive"><b>Melbourne · VIC</b><span>23 Jan 2027 · Current workspace</span></div>'+
   '<div class="buttons"><button id="cloudPlans" class="'+(shared?'main':'')+'">Shared</button><button id="myPlans" class="'+(!shared?'main':'')+'">This device</button>'+(shared?'<button id="reloadPlans">Refresh</button>':'')+'</div>'+
   '<small>'+esc(shared?byline:'Only saved in this browser. Open a plan to share a copy.')+'</small>'+
   (plans.some((p,i)=>plans.some((q,j)=>i!==j&&q.date===p.date))?'<p class="warn">Multiple events on the same date. Check crew availability.</p>':'')+
   (plans.length?'<div class="parts"><div><small>Regions planned</small><b>'+new Set(plans.map(p=>p.region)).size+'</b></div><div><small>DJ slots</small><b>'+plans.reduce((n,p)=>n+p.rounds*p.size,0)+'</b></div><div><small>Venues booked</small><b>'+plans.filter(p=>p.done[0]).length+'</b></div><div><small>Lineups ready</small><b>'+plans.filter(p=>p.done[2]).length+'</b></div></div>':'')+'<div class="regions">'+Object.keys(zones).map(z=>'<button data-region="'+z+'">'+z+' ＋</button>').join('')+'</div>'+
   '<div class="row"><b>Plans · '+plans.length+'</b><button id="bring">Import plan</button><input hidden type="file" accept=".json" id="planFile"></div>'+
   (sorted.map(({p,i})=>'<button class="eventRow" data-plan="'+i+'"><span><b>'+esc(p.city)+' · '+p.region+'</b><small>'+esc(p.date)+' · '+esc(p.venue||'Venue undecided')+'</small><small>'+p.rounds+' × '+p.size+' DJs · '+(tasks.find((_,j)=>!p.done[j])?'Next check — '+tasks.find((_,j)=>!p.done[j]):'All checks complete')+'</small></span><span>'+p.done.filter(Boolean).length+'/6 ›</span></button>').join('')||'<p>Choose a state or territory to start a plan.</p>'));
  get('#cloudPlans').onclick=()=>sync();
  get('#myPlans').onclick=localView;
  if(shared)get('#reloadPlans').onclick=()=>sync();
  box.querySelectorAll('[data-region]').forEach(b=>b.onclick=()=>edit({region:b.dataset.region,city:'',venue:'',date:'',start:'17:00',rounds:5,size:5,minutes:15,gap:3,window:540,notes:'',done:tasks.map(()=>false)}));
  box.querySelectorAll('[data-plan]').forEach(b=>b.onclick=()=>edit(plans[b.dataset.plan],Number(b.dataset.plan)));
  get('#bring').onclick=()=>(get('#planFile').value='',get('#planFile').click());
  get('#planFile').onchange=async e=>{
   try{
    const file=e.target.files[0];if(!file)return;
    if(file.size>20000)throw Error();
    const p=JSON.parse(await file.text());
    if(!valid(p))throw Error();
    if(e.target.isConnected)edit(p);
   }catch{get('[role=status]').textContent='Select a valid SHOWDOWN plan (.json).'}
  };
 }
 function edit(p,i){
  const fields={city:'City',venue:'Venue',date:'Event date',start:'First set',rounds:'Rounds',size:'DJs per round',minutes:'Set (min)',gap:'Between sets (min)',window:'Available (min)'};
  frame((shared?'Shared':'This device')+' / '+p.region+' / '+(i==null?'New plan':'Edit plan'),'<form><div class="planGrid">'+Object.entries(fields).map(([k,l])=>'<label>'+l+'<input name="'+k+'" type="'+({city:'text',venue:'text',date:'date',start:'time'}[k]||'number')+'" value="'+esc(p[k])+'" '+(k==='venue'?'':'required')+' maxlength="500" '+(typeof p[k]==='number'?'min="'+(k==='gap'?0:1)+'" max="'+({rounds:20,size:50,minutes:180,gap:60,window:1440})[k]+'"':'')+'></label>').join('')+'</div><output class="seasonLive"></output>'+
   '<div class="planGrid">'+tasks.map((t,j)=>'<label class="check"><input type="checkbox" name="task'+j+'" '+(p.done[j]?'checked':'')+'>'+t+'</label>').join('')+'</div>'+
   '<label>Planning notes<textarea name="notes" maxlength="500">'+esc(p.notes)+'</textarea></label><div class="buttons"><button class="main" type="submit">'+(shared?'Save for both organisers':'Save on this device')+'</button>'+(!shared?'<button type="button" id="sharePlan">Share a copy</button>':'')+'<button type="button" id="exportPlan">Export</button><button type="button" id="backPlan">Cancel</button>'+(i!=null?'<button type="button" id="deletePlan">Delete</button>':'')+'</div></form>');
  const read=()=>Object.fromEntries([['region',p.region],['notes',field('notes').value],['done',tasks.map((_,j)=>field('task'+j).checked)],...Object.keys(fields).map(k=>[k,typeof p[k]==='number'?field(k).valueAsNumber:field(k).value.trim()])]);
  const preview=()=>{
   const a=read(),count=a.rounds*a.size,total=count*a.minutes+(count-1)*a.gap,left=a.window-total;
   const end=field('start').valueAsNumber/60000+total;
   get('output').textContent=Number.isFinite(end+left)&&end<300000&&count>0&&total>0?count+' DJs · '+total+' min · '+Math.abs(left)+' min '+(left<0?'over':'spare')+' · Finish '+new Date(end*60000).toISOString().slice(11,16)+(end>=1440?' (+'+Math.floor(end/1440)+'d)':'')+' · '+zones[p.region]+' time. Allow extra time for breaks and awards.':'Check the time and format.';
  };
  get('form').oninput=preview;preview();
  function checked(){
   if(!get('form').reportValidity())return;
   const a=read();if(valid(a))return a;
   get('[role=status]').textContent='Check the city, date and format.';
  }
  get('form').onsubmit=e=>{e.preventDefault();const a=checked();if(a){const next=plans.slice();next[i??plans.length]=a;persist(next)}};
  if(!shared)get('#sharePlan').onclick=()=>{const a=checked();if(a)sync(null,a)};
  if(i!=null){
   const duplicate=document.createElement('button');duplicate.type='button';duplicate.textContent='Use as template';
   duplicate.onclick=()=>edit({...read(),date:'',done:tasks.map(()=>false),notes:''});
   get('#exportPlan').after(duplicate);
  }
  get('#backPlan').onclick=index;
  if(i!=null)get('#deletePlan').onclick=()=>{if(confirm(shared?'Delete this plan for both organisers?':'Delete this plan from this device?'))persist(plans.filter((_,j)=>j!==i))};
  get('#exportPlan').onclick=()=>{
   const a=checked();if(!a)return;
   const link=document.createElement('a');
   link.href=URL.createObjectURL(new Blob([JSON.stringify(a,null,2)],{type:'application/json'}));
   link.download='Showdown-'+a.region+'-'+a.date+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  };
 }
 localView();
 if(!rehearsal&&!plans.length)sync();
 box.showModal();
}

async function useKey(enrol=false,trust=false){
 if(!window.PublicKeyCredential||!navigator.credentials)throw Error('Use a browser with passkey support or sign in by email.');
 const prefix=enrol?'enrol':'assert';
 const {options}=await api(prefix+'Begin');
 const decode=s=>Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
 const encode=b=>b?btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,''):null;
 options.challenge=decode(options.challenge);
 if(enrol)options.user.id=decode(options.user.id);
 for(const entry of options.excludeCredentials||[])entry.id=decode(entry.id);
 let key;
 try{key=await navigator.credentials[enrol?'create':'get']({publicKey:options})}
 catch(e){throw Error(e.name==='InvalidStateError'?'This device already has a passkey for this account.':'Passkey cancelled or unavailable. Try again or use an email code.')}
 const r=key.response;
 const response={clientDataJSON:encode(r.clientDataJSON),...(enrol?{attestationObject:encode(r.attestationObject),transports:r.getTransports?.()||[]}:
  {signature:encode(r.signature),authenticatorData:encode(r.authenticatorData),userHandle:encode(r.userHandle)})};
 const credential={id:key.id,rawId:encode(key.rawId),response,type:key.type,clientExtensionResults:key.getClientExtensionResults()};
 return api(prefix+'Finish',{credential,trust});
}
async function accountPanel(){
 if(!state||$('.account-panel'))return;
 const actor=state.actor;
 const box=document.createElement('dialog');
 box.className='account-panel season';
 box.setAttribute('aria-label','Account & Security');
 root.append(box);
 box.onclose=()=>box.remove();
 const get=q=>box.querySelector(q);
 box.innerHTML='<div class="row"><div><small>'+esc(actor)+'</small><h2>Account &amp; Security</h2></div><button id="closeAccount">Close</button></div><p role="status">Checking your account…</p><div id="securityBody" class="stack"></div>';
 get('#closeAccount').onclick=()=>box.close();
 box.showModal();
 const say=s=>{get('[role=status]').textContent=s;box.scrollTop=0};
 async function refresh(message=''){
  const info=await api('account');
  if(!box.isConnected)return;
  if(info.actor!==actor)throw Error('Account changed. Refresh before continuing.');
  const row=(name,note,action)=>'<div class="line"><div><b>'+esc(name)+'</b><small>'+esc(note)+'</small></div>'+action+'</div>';
  get('#securityBody').innerHTML='<section><h3>Password</h3><p>'+(info.password?'Password sign-in enabled.':'You haven’t set a password yet.')+'</p>'+
   (info.fresh?'<form id="passwordSetup"><input type="text" autocomplete="username" hidden value="'+esc(actor)+'">'+input('New password · At least 10 characters including a special character such as !, @ or #','password','','type="password" autocomplete="new-password" required minlength="10" maxlength="256"')+
    input('Confirm password','confirmation','','type="password" autocomplete="new-password" required maxlength="256"')+
    '<small>Saving signs out your other devices.</small><button type="submit" class="main">'+(info.password?'Change password':'Set password')+'</button></form>':
    '<p>To change your password or passkeys, verify your email first.</p><button id="verifyAgain">Verify by email</button>')+
   '</section><section><h3>Passkeys</h3><p>Use Face ID, a fingerprint or your device PIN.</p>'+
   info.keys.map((k,i)=>row(k.label,'Added '+when(k.created),info.fresh?'<button data-remove="'+i+'">Remove</button>':'')).join('')+
   (info.fresh?'<button id="newPasskey">Add a passkey</button>':'')+
   '</section><section><h3>Signed-in devices</h3>'+info.devices.map((s,i)=>row(s.label,s.method+' · Expires '+when(s.expires),s.current?'<span class="pill">This session</span>':'<button data-end="'+i+'">Sign out</button>')).join('')+'</section>';
  say(message);
  const run=async(fn,msg)=>{
   const controls=[...box.querySelectorAll('input,button')];
   controls.forEach(b=>b.disabled=true);box.oncancel=e=>e.preventDefault();
   try{
    const result=await fn();
    if(!result?.ok)throw Error('Refresh to confirm this change.');
    get('#passwordSetup')?.reset();
    await refresh(msg);
   }catch(e){say(e.message)}
   finally{controls.forEach(b=>b.disabled=false);box.oncancel=null}
  };
  if(info.fresh){
   get('#passwordSetup').onsubmit=e=>{
    e.preventDefault();const f=new FormData(e.target);
    const candidate=f.get('password').normalize('NFC');
    if([...candidate].length<10||!/[\p{P}\p{S}]/u.test(candidate))return say('Use at least 10 characters including a special character such as !, @ or #.');
    if(f.get('password')!==f.get('confirmation'))return say('Passwords do not match.');
    run(()=>api('setPassword',{password:f.get('password')}),'Password saved. Other sessions signed out.');
   };
   get('#newPasskey').onclick=()=>run(()=>useKey(true),'Passkey added.');
   box.querySelectorAll('[data-remove]').forEach(b=>b.onclick=()=>{
    if(confirm('Remove this passkey and sign out other devices?'))run(()=>api('removeKey',{id:info.keys[b.dataset.remove].id}),'Passkey removed.');
   });
  }else get('#verifyAgain').onclick=async()=>{
   if(dirty||editing)return say('Save your draft and close the editor first.');
   if(!confirm('Sign out here and verify your email to manage credentials?'))return;
   try{await api('logout');box.close();gate();$('#recoverAccount').click()}catch(e){say(e.message)}
  };
  box.querySelectorAll('[data-end]').forEach(b=>b.onclick=()=>{
   const device=info.devices[b.dataset.end];
   if(confirm('Sign out '+device.label+'?'))run(()=>api('revokeDevice',{ref:device.ref}),'Session signed out.');
  });
 }
 try{await refresh()}catch(e){say(e.message)}
}

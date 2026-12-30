import {sanitise,profile,fields,knobs,clock,stamp,issues,arrange,release,allGroups} from './model.js';
import {studio} from './studio.js';
const $=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)],root=$('#app'),pop=$('#pop');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const btn=(action,label,cls='',val='',attr='')=>'<button type="button" class="'+cls+'" data-act="'+action+'" data-val="'+esc(val)+'" '+attr+'>'+label+'</button>';
const check=(label,key,on)=>'<label class="check"><input type="checkbox" name="'+key+'" '+(on?'checked':'')+'>'+esc(label)+'</label>';
const input=(label,key,v='',attr='')=>'<label>'+esc(label)+'<input name="'+key+'" value="'+esc(v)+'" '+attr+'></label>';
const select=(key,choices,v,attr='')=>'<select name="'+key+'" '+attr+'>'+Object.entries(choices).map(([k,label])=>'<option value="'+esc(k)+'" '+(String(v)===k?'selected':'')+'>'+esc(label)+'</option>').join('')+'</select>';
const labels={name:'Artist name',city:'Home city',genres:'Sounds like',listen:'What to listen for',bio:'Artist bio',instagram:'Instagram profile',soundcloud:'SoundCloud profile',website:'Official website',spotify:'Spotify',credit:'Image credit'};
const options={lineup:'Lineup',rounds:'Rounds',times:'Set times',hidden:'Withdraw'};
const pages={home:'Overview',artists:'Artists',rounds:'Rounds',times:'Set times',publish:'Publish',studio:'Creative studio',history:'Activity'};
const icons=['M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z','M5 21v-3a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v3M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0','M3 3h6v6H3zM3 15h6v6H3zM9 6h4v12H9M13 12h8','M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 6v6l4 2','M12 16V3M6 9l6-6 6 6M4 14v7h16v-7','M3 4h18v16H3zM3 17l6-6 5 5 3-3 4 4M16 8h1','M3 12h4l3-8 4 16 3-8h4'];
const rehearsal=location.hostname==='127.0.0.1';
const review=new URLSearchParams(location.hash.slice(1)).get('review');
if(review)history.replaceState(null,'',location.pathname);
let state,d,page='home',dirty=false,stage='lineup',current='',picture='',timer,editing=false,filter='',search='',busy=false,restoreTarget=null,linkValue='';
let groups=[...allGroups];
const selection=()=>stage==='rounds'?groups:undefined;
const stageTitle=p=>p.releasedRounds?'Rounds '+p.releasedRounds.join(', '):p.stage==='hidden'?'Hidden':options[p.stage];
const cache=new Map();
const when=t=>new Date(t).toLocaleString('en-AU',{timeZone:'Australia/Melbourne',day:'numeric',month:'short',hour:'numeric',minute:'2-digit'});
const ready=(a)=>a.nameOK&&(a.profileOK||(!a.bio&&!a.listen&&!a.photo));
const notice=(s,error=false)=>{
 clearTimeout(timer);const n=pop.open?$('#modalmsg'):$('#alert');if(!n)return;
 n.textContent=s;n.className=error?'error warn':'';timer=setTimeout(()=>{n.textContent=''},error?10500:4300);
};
const err=e=>notice(e.message||'Please try again.',true);
async function api(action,fields={}){
 const response=await fetch('/api/backstage',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...fields}),cache:'no-store',signal:AbortSignal.timeout(18000)});
 const data=await response.json().catch(()=>({error:'Backstage is unavailable. Check the deployment.'}));
 if(!response.ok||data.error){
  const e=new Error(data.error||'Check the connection.');e.status=response.status;throw e;
 }
 if(rehearsal&&response.headers.has('X-Rehearsal-Code'))data.localCode=response.headers.get('X-Rehearsal-Code');
 return data;
}
function gate(second=false,code=''){
 state=null;d=null;cache.clear();dirty=false;editing=false;picture='';photoId='';restoreTarget=null;linkValue='';current='';filter='';search='';
 root.innerHTML='<div class="gate"><form id="access"><a href="/" class="brand">SHOWDOWN</a><h1>Backstage</h1><p class="muted">'+(second?'Enter the eight-digit code in the same browser. It expires in ten minutes.':'Private access for the Melbourne organising team.')+'</p>'+
 (rehearsal?'<p class="lime">Local rehearsal · no real email or publishing</p>':'')+
 (second?input('One-time code','code',code,'inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{8}" maxlength="8" required'):input('Organiser email','email',rehearsal?'dene@example.invalid':'','type="email" autocomplete="email" required'))+
 '<button class="main full" type="submit">'+(second?'Open Backstage':'Send sign-in code')+'</button>'+
 (second?btn('gate','Use another address','full'):'<p class="muted">Use an approved inbox. Anyone with access to a forwarded code may be able to sign in.</p>')+
 '<div id="signerror" class="warn" role="alert"></div></form></div>';
 $('#access').onsubmit=async e=>{
  e.preventDefault();const form=e.target,b=form.querySelector('[type=submit]');b.disabled=true;
  try{
   const r=await api(second?'verify':'login',Object.fromEntries(new FormData(form)));
   if(!second)gate(true,r.localCode||'');else {page='home';await load()}
  }catch(e){if($('#signerror'))$('#signerror').textContent=e.message}finally{b.disabled=false}
 };
}
function modal(title,body){
 pop.innerHTML='<div class="row mb"><h2 id="dlgtitle">'+esc(title)+'</h2>'+btn('close','Close')+'</div><div class="stack tight">'+body+'<p id="modalmsg" role="alert"></p></div>';
 if(!pop.open)pop.showModal();
}
function heading(title,lead,side=''){
 return '<div class="row"><div><h1>'+esc(title)+'</h1><p class="lead">'+esc(lead)+'</p></div>'+side+'</div>';
}
function mark(){
 dirty=true;const el=$('#savebar');if(el){el.innerHTML=btn('save','Save draft','main')+btn('discard','Discard')}
}
function update(x){
 state=x;d=structuredClone(x.draft);dirty=false;editing=false;picture='';delete state.secret;
}
async function load(){
 update(await api('load'));stage=state.published.stage==='hidden'?'lineup':state.published.stage;groups=[...(state.published.releasedRounds||allGroups)];render();
}
async function write(action,data={}){
 const result=await api(action,{version:state.version,...data});
 const secret=result.secret;update(result);return secret;
}
async function save(){
 if(editing)applyEditor();
 const clean=sanitise(d);
 await write('save',{draft:clean});render();notice('Draft saved. Public release unchanged.');
}
const navShort={home:'Home',artists:'Artists',rounds:'Rounds',times:'Times',publish:'Publish',studio:'Studio',history:'Activity'};
function nav(){
 return Object.entries(pages).map(([key,name],i)=>btn('go','<svg viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.7" fill="none" aria-hidden="true"><path d="'+icons[i]+'"/></svg><span class="wideLabel">'+name+'</span><span class="shortLabel">'+navShort[key]+'</span>',page===key?'selected':'',key,'aria-label="'+name+'"'+(page===key?' aria-current="page"':''))).join('');
}
function render(){
 const live=state.published;
 root.innerHTML='<div class="frame"><aside><div class="row"><div class="brand">SHOWDOWN<span>Backstage</span></div><div class="mobile">'+btn('logout',esc(state.actor)+' · Sign out')+'</div></div><nav aria-label="Workspace">'+nav()+'</nav><div class="end"><div class="flex mb"><b class="av">'+state.actor[0]+'</b><div><b>'+esc(state.actor)+'</b><small style="display:block">Owner</small></div></div>'+btn('logout','Sign out','full')+'</div></aside>'+
 '<main><header><div><b>Melbourne &nbsp; / &nbsp; 23 Jan 2027</b><div class="muted">'+(rehearsal?'Local rehearsal · no real sends':'Venue time · Melbourne')+'</div></div><div class="flex" id="savebar">'+(dirty?btn('save','Save draft','main')+btn('discard','Discard'):'<span class="pill">'+(live.stage==='hidden'?'Lineup private':stageTitle(live)+' · v'+live.revision)+'</span>'+btn('refresh','Refresh'))+'</div></header><div id="view" class="stack"></div></main></div>';
 const f={home,artists,rounds,times,publish,history:activity,studio:()=>studio($('#view'),live)};
 f[page]();
 if(matchMedia('(max-width:840px)').matches){const nav=$('nav'),b=$('nav button.selected');nav.scrollLeft=Math.max(0,b.offsetLeft-60)}
}
const inviteFor=a=>state.invites.find(x=>x.artist===a.id);
const signalled=a=>!!inviteFor(a)?.suggestion;
const jump=(key,text)=>btn('go',text,'',key);
function home(){
 const total=d.artists.length,cleared=d.artists.filter(a=>a.nameOK).length,grouped=d.artists.filter(a=>a.round).length,
 timed=d.artists.filter(a=>a.end>a.start).length,waiting=d.artists.filter(signalled).length;
 const metric=(title,n,tip)=>'<div class="card"><span class="eyebrow">'+title+'</span><span class="number">'+n+'<span class="muted"> / '+total+'</span></span><div class="track"><div style="width:'+100*n/total+'%"></div></div><div class="mt"><small>'+tip+'</small></div></div>';
 const task=(label,hint,key)=>'<button class="item" data-act="go" data-val="'+key+'"><div><b>'+label+'</b><small>'+hint+'</small></div><span class="lime"><svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 14 14 2M3 2h11v11"/></svg></span></button>';
 $('#view').innerHTML='<div class="hero"><div><span class="tag lime">Sat 23 January &nbsp; / &nbsp; QQQ ST. Park</span><h1>Melbourne</h1><b>5 pm to 2 am &nbsp; · &nbsp; 25 DJs &nbsp; · &nbsp; 5 rounds</b></div><img src="/assets/championship.png" alt=""></div>'+
 '<div class="grid3">'+metric('Lineup',cleared,'Names ready')+metric('Rounds',grouped,'Assigned DJs')+metric('Set times',timed,'Sets timed')+'</div>'+
 '<div class="layout"><div class="card"><div class="row mb"><h3>Needs your attention</h3><span class="tag lime">Draft '+state.version+'</span></div>'+
 task(waiting?waiting+' artist replies to review':'Artist profiles',d.artists.filter(a=>a.profileOK).length+' cards with approved details · '+state.invites.length+' open reviews','artists')+
 task(grouped===25?'Check round assignments':'Assign '+(25-grouped)+' remaining DJs','Five groups of five · no automatic draw','rounds')+
 task(timed===25?'Check the running order':'Prepare the timetable','9 hours available across two dates','times')+
 task('Review your next release','Preview changes before making them public','publish')+'</div>'+
 '<div class="card"><div class="row mb"><h3>Public view</h3><span class="pill">'+(state.published.stage==='hidden'?'Private':'v'+state.published.revision)+'</span></div>'+
 (state.published.stage==='hidden'?'<p class="muted">The lineup has been withdrawn. Profile drafts and set times stay here.</p>':'<p>'+stageTitle(state.published)+' published '+when(state.published.publishedAt)+'</p>')+
 '<div class="mt buttons">'+btn('go','Open publisher','main','publish')+'<a class="btn" href="/lineup/" target="_blank" rel="noopener">Guest page <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 14 14 2M3 2h11v11"/></svg></a></div><div class="mt"><span class="eyebrow">Last change</span>'+historyRow(state.history[0])+'</div></div></div>';
}
function historyRow(h){
 return h?'<div class="line"><div><b>'+esc(h.action)+'</b><small>'+esc(h.actor)+' · '+when(h.changed)+'</small></div>'+(h.released?btn('past','v'+h.revision,'',h.revision):'')+'</div>':'<p class="muted">Melbourne roster and public artist links imported.</p>';
}
function activity(){
 $('#view').innerHTML=heading('Activity','The latest 80 changes. Open an earlier release to compare it with today’s draft.')+'<div class="card">'+state.history.map(historyRow).join('')+'<div class="line"><b>Original Melbourne lineup</b>'+btn('past','v'+state.initialRevision,'',state.initialRevision)+'</div></div>';
}
const byId=id=>d.artists.find(a=>a.id===id);
function artists(){
 $('#view').innerHTML=heading('Artists','25 confirmed competitors. Edit a card or create a private artist review link.',btn('paste','Bulk update'))+
 '<div class="flex"><input class="grow" id="find" type="search" value="'+esc(search)+'" aria-label="Find an artist" placeholder="Name, city or sound">'+select('filter',{'':'All artists',check:'Needs review',waiting:'Waiting for artist',reply:'Artist replied',mine:'Assigned to me',approved:'Profile approved'},filter,'aria-label="Filter artists"')+'</div><div class="card" id="roster"></div>';
 $('#find').oninput=e=>{search=e.target.value;roster()};$('[name=filter]').onchange=e=>{filter=e.target.value;roster()};roster();
}
function roster(){
 const list=d.artists.filter(a=>[a.name,a.genres,a.city].join(' ').toLowerCase().includes(search.trim().toLowerCase())&&(!filter||
 ({check:!ready(a)||!a.profileOK,waiting:inviteFor(a)&&!signalled(a),reply:signalled(a),mine:a.owner===state.actor,approved:a.profileOK})[filter]));
 $('#roster').innerHTML='<span class="eyebrow">'+list.length+' of 25 artists</span>'+list.map(a=>'<button class="item" data-act="edit" data-val="'+a.id+'"><span class="avatar"></span><div class="who"><b>'+esc(a.name)+'</b><small>'+esc([a.city,a.genres,a.owner].filter(Boolean).join(' · ')||'Melbourne 2027')+'</small></div><span class="pill '+(signalled(a)||!a.nameOK?'warn':a.profileOK?'lime':'')+'">'+(signalled(a)?'New reply':!a.nameOK?'Check name':inviteFor(a)?'Link open':a.profileOK?'Approved':'Name only')+'</span><span><svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 14 14 2M3 2h11v11"/></svg></span></button>').join('');
}
const profileInputs=a=>Object.entries(fields).map(([k,max])=>['bio','listen'].includes(k)?'<label>'+esc(labels[k])+'<textarea rows="'+(k==='bio'?5:3)+'" name="'+k+'" maxlength="'+max+'">'+esc(a[k])+'</textarea></label>':input(labels[k],k,a[k],'maxlength="'+max+'" '+(k==='name'?'required':'')+(max===400?' type="url" placeholder="https://"':''))).join('');
function profileForm(a,artist=false){
 return '<div class="editor"><form class="card stack tight" id="profile"><h3>Artist details</h3>'+profileInputs(a)+
 '<label>Portrait · JPEG, PNG or WebP<input type="file" id="file" accept="image/jpeg,image/png,image/webp"></label><p class="muted">We crop the centre to a square. Use only approved photography.</p>'+btn('clearPhoto','Remove portrait')+
 (artist?check('I approve these details and have permission to share the image.','approve',false)+btn('submitArtist','Send for organiser review','main'):
 '<h3 class="mt">Release permissions</h3>'+check('Cleared to announce this name','nameOK',a.nameOK)+check('Publish the profile fields and links','profileOK',a.profileOK)+check('Image and credit cleared for use','photoOK',a.photoOK)+
 '<h3 class="mt">Organiser only</h3><label>Follow-up owner'+select('owner',{'':'Unassigned',Dene:'Dene',Joel:'Joel'},a.owner)+'</label>'+input('Internal notes','notes',a.notes,'maxlength="500"')+btn('apply','Apply to draft','main'))+
 '</form><div class="stack"><div class="preview" id="artistPreview"></div><div id="follow"></div></div></div>';
}
function drawPreview(){
 const p=Object.fromEntries(new FormData($('#profile')));
 $('#artistPreview').innerHTML='<div class="row mb"><span class="brand">SHOWDOWN</span><span class="tag">Card preview</span></div><div class="sleeve">'+(picture?'<img src="data:image/jpeg;base64,'+picture+'" alt="">':'')+'<h2>'+esc(p.name||'Artist')+'</h2></div>'+
 (picture?'<small>'+esc(p.credit)+'</small>':'')+'<p class="tag">'+esc([p.city,p.genres].filter(Boolean).join(' / '))+'</p><p>'+esc(p.bio)+'</p>'+
 (p.listen?'<p class="eyebrow">What to listen for</p><p>'+esc(p.listen)+'</p>':'')+'<div class="buttons mt">'+['instagram','soundcloud','spotify','website'].filter(k=>p[k]).map(k=>'<span class="pill">'+labels[k]+' <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 14 14 2M3 2h11v11"/></svg></span>').join('')+'</div>';
}
async function convert(file){
 if(!file||!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>12000000)throw Error('Use a JPEG, PNG or WebP under 12 MB.');
 const bmp=await createImageBitmap(file);const sz=Math.min(bmp.width,bmp.height);
 const c=document.createElement('canvas');c.width=c.height=Math.min(900,sz);c.getContext('2d').drawImage(bmp,(bmp.width-sz)/2,(bmp.height-sz)/2,sz,sz,0,0,c.width,c.height);bmp.close();
 for(const q of [.89,.78,.66,.52,.38]){const s=c.toDataURL('image/jpeg',q).split(',')[1];if(s.length<292000)return s}
 throw Error('Choose a less detailed image.');
}
let photoId='',changedImage=false,reading=false;
async function bindProfile(a,provided=''){
 photoId=a.photo||'';picture=provided;changedImage=false;const f=$('#profile');f.onsubmit=e=>e.preventDefault();
 f.oninput=e=>{if(!review){editing=true;mark();if(e.target.name==='name')f.elements.nameOK.checked=false;
 if(Object.hasOwn(fields,e.target.name))f.elements.profileOK.checked=false}drawPreview()};
 $('#file').onchange=async e=>{reading=true;try{picture=await convert(e.target.files[0]);changedImage=true;photoId='';if(!review){editing=true;mark();f.elements.photoOK.checked=false;f.elements.profileOK.checked=false}drawPreview()}catch(ex){err(ex)}finally{reading=false}};
 drawPreview();if(photoId&&!provided){const id=photoId;const r=cache.get(id)|| (await api('photo',{id})).jpeg;
 if(f.isConnected&&id===photoId){picture=r;cache.set(id,r);drawPreview()}}
}
function applyEditor(){
 const f=$('#profile');if(!f)return;
 if(reading||changedImage)throw Error('Wait for the portrait to finish processing.');
 const p=Object.fromEntries(new FormData(f));const a=byId(current);
 const r={...a,...profile({...p,photo:photoId}),owner:p.owner,notes:p.notes};
 for(const k of ['nameOK','profileOK','photoOK'])r[k]=!!p[k];
 const copy=structuredClone(d);Object.assign(copy.artists.find(x=>x.id===a.id),r);
 d=sanitise(copy);editing=false;mark();
}
async function prepareEditor(){
 if(reading)throw Error('Wait for the image to finish.');
 if(changedImage){photoId=(await api('upload',{jpeg:picture})).id;cache.set(photoId,picture);changedImage=false}
}
async function edit(id){
 current=id;const a=byId(id),inv=inviteFor(a);
 $('#view').innerHTML='<div class="row">'+btn('back','← All artists')+'<span class="tag">Profile studio</span></div>'+profileForm(a);
 $('#follow').innerHTML='<div class="card stack tight"><h3>Private artist check</h3><p class="muted">Anyone with the link can review this card and send one suggestion. It expires in seven days. No automatic messages.</p>'+
 (inv?(inv.suggestion?'<small>Reply received · waiting for your review</small>':'<small>Expires '+when(inv.expires)+'</small>')+(inv.suggestion?btn('suggestion','Review reply','main'):btn('invite','Replace link'))+btn('revoke','Close link','danger'):btn('invite','Create private link'))+'</div>';
 window.scrollTo(0,0);await bindProfile(a);
}
async function guestForm(){
 const r=await api('artistRead',{token:review});root.innerHTML='<main style="max-width:1100px;margin:auto;padding-top:34px"><div class="brand">SHOWDOWN</div><h1 class="mt">Your artist card</h1><p class="lead mb">Check your details for Melbourne. Your edits go to the organisers for review. Only submit once you’re happy with the card.</p>'+profileForm(r.profile,true)+'</main>';await bindProfile(r.profile,r.jpeg);
}
const roundChoices={'':'Unassigned',1:'Round 1',2:'Round 2',3:'Round 3',4:'Round 4',5:'Round 5'};
function move(id,round,shift=0){
 const a=byId(id);if(!a||a.locked)throw Error('Unlock the slot on Set times before moving it.');
 if(shift){
  const list=d.artists.filter(x=>x.round===a.round),other=list[list.indexOf(a)+shift];if(!other)return;
  if(other.locked)throw Error('The neighbouring slot is locked.');
  const l=d.artists,i=l.indexOf(a),j=l.indexOf(other);
  [l[i],l[j]]=[l[j],l[i]];[a.start,other.start]=[other.start,a.start];[a.end,other.end]=[other.end,a.end];
 }else{
  if((a.round||0)===round)return;
  if(round&&d.artists.filter(x=>x.round===round).length>=5)throw Error('Round full. Swap the two artists or unassign a DJ first.');
  if(round)a.round=round;else delete a.round;
  delete a.start;delete a.end;d.artists=d.artists.filter(x=>x!==a).concat(a);
 }
 mark();rounds();
}
function rounds(){
 const free=d.artists.filter(a=>!a.round);
 $('#view').innerHTML=heading('Round builder','Use the crew’s confirmed groups. Tap a name or drag a DJ into a round. Moving between groups clears that DJ’s old time.')+
 '<div class="card" data-group="0"><div class="row mb"><h3>Unassigned · '+free.length+'</h3>'+jump('times','Set times <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 14 14 2M3 2h11v11"/></svg>')+'</div><div class="pool">'+
 (free.map(a=>btn('place',esc(a.name),'',a.id,'draggable="true" data-dj="'+a.id+'"')).join('')||'<span class="lime">All DJs assigned</span>')+'</div></div>'+
 '<div class="slots">'+[1,2,3,4,5].map(i=>{
  const list=d.artists.filter(a=>a.round===i);
  return '<section class="group" data-group="'+i+'"><div class="row"><b class="tag">Round '+i+'</b><b class="'+(list.length===5?'lime':'muted')+'">'+list.length+'/5</b></div>'+
   list.map(a=>'<div class="slot" draggable="'+(!a.locked)+'" data-dj="'+a.id+'"><strong>'+esc(a.name)+'</strong><small>'+esc(stamp(a.start))+'</small><div class="buttons">'+
    btn('up','↑','mini',a.id,'aria-label="Move up"')+btn('down','↓','mini',a.id,'aria-label="Move down"')+btn('place','Edit','mini',a.id)+'</div></div>').join('')+
   (list.length<5?btn('pick','+ Assign','',i):'')+'</section>';
 }).join('')+'</div><p class="muted">Arrows swap positions and set times. Locks protect fixed slots. Guests see alphabetical groups until set times are published.</p>';
 all('[data-dj]').forEach(el=>el.ondragstart=e=>e.dataTransfer.setData('text/plain',el.dataset.dj));
 all('[data-group]').forEach(el=>{el.ondragover=e=>e.preventDefault();el.ondrop=e=>{e.preventDefault();try{move(e.dataTransfer.getData('text/plain'),+el.dataset.group)}catch(ex){err(ex)}}});
}
function placement(a){
 const others=Object.fromEntries(d.artists.filter(x=>x.id!==a.id&&!x.locked).map(x=>[x.id,x.name+(x.round?' · R'+x.round:' · Unassigned')]));
 modal(a.name,'<label>Place in'+select('newRound',roundChoices,a.round||'')+'</label>'+btn('move','Move artist','main',a.id)+
 '<label>Or exchange slots with'+select('other',others,'')+'</label>'+btn('swap','Swap both placements and times','',a.id));
}
const mins=m=>Number.isInteger(m)?String(Math.floor((m+1020)%1440/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0'):'';
function minutes(v){if(!v)return undefined;const [h,m]=v.split(':').map(Number);return (h*60+m-1020+1440)%1440}
const knobNames={length:'Set length',change:'Changeover',reset:'Round reset',welcome:'Welcome',awards:'Awards'};
function stats(){
 const left=540-d.length*25-d.change*20-d.reset*5-d.welcome-d.awards;
 const errors=issues(d,'times');
 $('#budget').innerHTML='<div class="row"><div><span class="eyebrow">If all sets are '+d.length+' min</span><h2 class="'+(left<0?'warn':'lime')+'">'+(left<0?-left+' min over':left+' min spare')+'</h2></div><div><span class="eyebrow">Sets entered</span><h2>'+d.artists.filter(a=>a.end>a.start).length+' / 25</h2></div>'+btn('arrange','Fit unlocked sets','main')+'</div>'+
 '<p class="muted mt">25 performances, 20 changes and five resets including final checks. The estimate excludes custom lengths and locked delays.</p>';
 $('#checks').innerHTML=errors.length?'<details class="errors"><summary>'+errors.length+' timing or approval checks · review before publishing</summary><p class="mt">'+errors.map(esc).join('<br>')+'</p></details>':'<p class="lime">Timetable fits · '+(540-Math.max(...d.artists.map(a=>a.end))-d.awards-d.reset)+' minutes spare after final checks and awards</p>';
}
function times(){
 const allocated=d.artists.filter(a=>a.round);
 $('#view').innerHTML=heading('Set times','Saturday 23 January 5 pm to Sunday 24 January 2 am, Melbourne time. Enter minutes below.',jump('rounds','Edit groups'))+
 '<div class="card stack"><div class="timings">'+Object.entries(knobs).map(([k,[lo,hi]])=>input(knobNames[k],k,d[k],'type="number" data-knob min="'+lo+'" max="'+hi+'"')).join('')+'</div><div id="budget"></div><div id="checks"></div></div>'+
 (!allocated.length?'<div class="card"><h3>Waiting for round groups</h3><p class="muted mt">Assign the 25 DJs before fitting their sets. You can test the time budget above now.</p></div>':'')+
 [1,2,3,4,5].map(i=>{
  const group=allocated.filter(a=>a.round===i);if(!group.length)return '';
  return '<div class="card"><div class="row mb"><h3>Round '+i+'</h3><span class="tag">Start &nbsp; / &nbsp; End &nbsp; / &nbsp; Lock</span></div>'+
   group.map(a=>'<div class="set" data-set="'+a.id+'"><strong>'+esc(a.name)+'<small>'+stamp(a.start)+' to '+stamp(a.end)+'</small></strong>'+
   ['start','end'].map(k=>'<input type="time" aria-label="'+esc(a.name)+' '+k+'" value="'+mins(a[k])+'" data-time="'+k+'" '+(a.locked?'disabled':'')+'>').join('')+
   '<label class="check"><input type="checkbox" aria-label="Lock '+esc(a.name)+'" '+(a.locked?'checked':'')+'></label></div>').join('')+'</div>';
 }).join('')+
 '<div class="buttons">'+btn('sheet','Print private running sheet')+jump('publish','Go to publisher')+'</div>';
 all('[data-knob]').forEach(el=>el.oninput=()=>{d[el.name]=el.valueAsNumber;mark();stats()});
 all('[data-set]').forEach(row=>{
  const a=byId(row.dataset.set);
  row.querySelector('[type=checkbox]').onchange=e=>{a.locked=e.target.checked;mark();times()};
  row.querySelectorAll('[data-time]').forEach(el=>el.onchange=()=>{
   a[el.dataset.time]=minutes(el.value);
   row.querySelector('small').textContent=stamp(a.start)+' to '+stamp(a.end);mark();stats();
  });
 });stats();
}
function sheet(){
 const sheet=document.createElement('div');sheet.id='printsheet';sheet.innerHTML='<h2>SHOWDOWN / Crew only</h2><p>Melbourne · Jan 23–24 · Draft '+state.version+(dirty?' + unsaved':'')+' · Printed '+when(Date.now())+'</p>'+
 d.artists.slice().sort((a,b)=>(a.start??999)-(b.start??999)).map(a=>'<div class="line"><strong>'+stamp(a.start)+' to '+stamp(a.end)+'</strong><b>R'+(a.round||'?')+' · '+esc(a.name)+'</b><span>'+esc(a.notes)+'</span></div>').join('');
 document.body.append(sheet);window.print();sheet.remove();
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
 return (pub.notice?'<div class="tile mb">'+esc(pub.notice)+'</div>':'')+pub.artists.map(a=>'<details><summary class="line"><b>'+esc(a.name)+'</b><small>'+(a.round?'Round '+a.round+' · ':'')+(a.start?publicTime(a.start)+' to '+publicTime(a.end):'Times hidden')+'</small></summary><div class="tile stack tight">'+
 (a.photo?'<img loading="lazy" width="140" alt="Approved portrait" data-picture="'+a.photo.split('=')[1]+'">':'')+
 Object.entries(labels).filter(([k])=>a[k]&&k!=='name').map(([k,l])=>'<div><span class="tag">'+l+'</span><p>'+esc(a[k])+'</p></div>').join('')+(!a.bio&&!a.genres&&!a.photo?'<p>Artist card · no bio or image</p>':'')+'</div></details>').join('');
}
function portraits(){
 all('[data-picture]').forEach(async el=>{const id=el.dataset.picture;try{const jpeg=cache.get(id)||(await api('photo',{id})).jpeg;cache.set(id,jpeg);el.src='data:image/jpeg;base64,'+jpeg}catch{el.alt='Image preview unavailable'}});
}
function groupPicker(){
 if(stage!=='rounds')return '';
 return '<div class="tile stack tight"><div class="row"><b>Rounds visible to guests</b>'+btn('allRounds',groups.length===5?'Clear selection':'Select all','mini')+'</div>'+
 '<div class="expose">'+allGroups.map(n=>'<label><input type="checkbox" data-reveal="'+n+'" '+(groups.includes(n)?'checked':'')+'><span>Round '+n+'</span><small>'+d.artists.filter(a=>a.round===n).length+' / 5 DJs</small></label>').join('')+'</div>'+
 '<small>Only checked groups will appear. Everyone else stays on the lineup without a round or time.</small></div>';
}
function publish(){
 const live=state.published;
 $('#view').innerHTML=heading('Publisher','Review the exact fields guests will see. Selecting an earlier stage hides anything from the later stages.')+
 '<div class="card stack"><div class="row"><div><span class="eyebrow">Currently public · revision '+live.revision+'</span><h2>'+esc(stageTitle(live))+'</h2></div><a class="btn" href="/lineup/" target="_blank" rel="noopener">Guest page <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 14 14 2M3 2h11v11"/></svg></a></div>'+
 input('Public announcement · leave blank to remove','notice',d.notice,'maxlength="280"')+
 '<div class="tabs">'+Object.entries(options).map(([k,name])=>btn('stage',name,stage===k?'selected':'',k)).join('')+'</div>'+groupPicker()+'<div id="releaseCheck"></div></div><div id="releaseList" class="card"></div>';
 all('[data-reveal]').forEach(el=>el.onchange=()=>{groups=all('[data-reveal]:checked').map(v=>Number(v.dataset.reveal));publicationCheck();$('[data-act=allRounds]').textContent=groups.length===5?'Clear selection':'Select all'});
 $('[name=notice]').oninput=e=>{d.notice=e.target.value;mark();publicationCheck()};publicationCheck();
}
function publicationCheck(){
 const out=$('#releaseCheck'),list=$('#releaseList');list.hidden=true;list.innerHTML='';
 const errs=issues(d,stage,selection());
 if(errs.length){out.innerHTML='<div class="errors"><b>'+errs.length+' checks remaining</b><p class="mt">'+errs.map(esc).join('<br>')+'</p></div>';return}
 let next;try{next=release(sanitise(d),stage,state.published.revision+1,Date.now(),selection())}catch(e){out.textContent=e.message;return}
 const changes=diff(next,state.published);
 out.innerHTML='<div class="row"><b>'+changes.length+' changes to review</b>'+(dirty?btn('save','Save draft first','main'):changes.length?btn('confirmRelease',stage==='hidden'?'Withdraw lineup':'Review release',stage==='hidden'?'danger':'main'):'<span class="pill">Up to date</span>')+'</div>'+
 (changes.length?'<details class="mt"><summary>Compare with public version</summary><p class="mt">'+changes.map(esc).join('<br>')+'</p></details>':'');
 list.hidden=false;list.innerHTML='<h3 class="mb">Guest preview</h3>'+preview(next);portraits();
}
async function published(){
 await write('publish',{stage,releasedRounds:selection()});pop.close();render();
 try{
  const res=await fetch('/api/lineup',{cache:'no-store'}),result=await res.json();
  if(!res.ok||result.revision!==state.published.revision||result.stage!==stage||JSON.stringify(result)!==JSON.stringify(state.published))throw Error();
  notice('Release '+result.revision+' verified on the guest feed. Devices refresh separately.');
 }catch{notice('Saved. Public feed could not be verified. Refresh before publishing again.',true)}
}
function restore(){
 const p=restoreTarget;
 for(const a of d.artists){
  const past=p.artists.find(v=>v.id===a.id);if(!past)continue;
  Object.assign(a,profile({...past,photo:past.photo?.split('=')[1]||''}),{nameOK:false,photoOK:false,profileOK:false,locked:false});
  a.round=past.round;
  for(const k of ['start','end'])a[k]=past[k]?(Date.parse(past[k])-Date.parse('2027-01-23T06:00:00Z'))/60000:undefined;
 }
 d.notice=p.notice;stage=p.stage;groups=[...(p.releasedRounds||allGroups)];page='artists';mark();pop.close();render();notice('Earlier release copied into your working draft. Recheck permissions before saving.');
}
function cleanOnly(){if(dirty)throw Error('Save or discard your current draft first.')}
function paste(){
 modal('Update several artists','<p>Paste one line per artist from a spreadsheet. Columns in order: existing name, city, genres, round number. Leave a column blank to keep its value. No new artists or times will be created.</p><textarea id="paste" rows="8" placeholder="Paste tab-separated rows"></textarea>'+btn('import','Check and apply to draft','main'));
}
function bulk(){
 const rows=$('#paste').value.trimEnd().split(/\r?\n/).filter(x=>x.trim());
 const copy=structuredClone(d),seen=new Set();
 for(const line of rows){
  const [name,city,genres,round,...extra]=line.split('\t').map(s=>s.trim());
  const a=copy.artists.find(x=>x.name.toUpperCase()===name.toUpperCase());
  if(!a||extra.length||seen.has(a.id))throw Error('Check row for '+name+'. Names must match once.');
  seen.add(a.id);
  if(city||genres){if(city)a.city=city;if(genres)a.genres=genres;a.profileOK=false}
  if(round&&+round!==a.round){
   if(a.locked)throw Error('Unlock '+name+' first.');
   a.round=Number(round);delete a.start;delete a.end;
  }
 }
 if(!seen.size)throw Error('Paste at least one row.');
 for(let i=1;i<=5;i++)if(copy.artists.filter(a=>a.round===i).length>5)throw Error('Round '+i+' is over capacity.');
 d=sanitise(copy);mark();pop.close();render();notice('Applied '+seen.size+' rows to draft. Check assignments and approve new profile text.');
}
async function action(key,v){
 switch(key){
 case 'close':pop.close();return;
 case 'gate':gate();return;
 case 'clearPhoto':
  picture='';photoId='';changedImage=false;$('#file').value='';
  if(!review){editing=true;mark();$('[name=photoOK]').checked=false}drawPreview();return;
 case 'submitArtist':{
  if(reading)throw Error('Wait for the image to finish.');
  const f=$('#profile');if(!f.reportValidity())return;
  const data=Object.fromEntries(new FormData(f));
  await api('artistSubmit',{token:review,profile:profile({...data,photo:photoId}),jpeg:changedImage?picture:undefined,approve:!!data.approve});
  root.innerHTML='<div class="gate"><div><h2>Details received</h2><p class="mt">Thanks. The organisers will review your card before publication.</p></div></div>';return;
 }
 case 'logout':if(dirty&&!confirm('Discard unsaved edits and sign out?'))return;await api('logout');gate();return;
 case 'go':
  if(editing){await prepareEditor();applyEditor()}
  page=v;render();window.scrollTo(0,0);return;
 case 'discard':if(confirm('Discard your local edits and reload the saved draft?'))await load();return;
 case 'refresh':await load();return;
 case 'save':if(editing)await prepareEditor();await save();return;
 case 'edit':await edit(v);return;
 case 'back':
  if(editing&&!confirm('Discard unsaved changes on this artist card?'))return;
  editing=false;dirty=JSON.stringify(d)!==JSON.stringify(state.draft);render();return;
 case 'apply':await prepareEditor();applyEditor();render();notice('Artist updated in your working draft. Save when ready.');return;
 case 'paste':paste();return;
 case 'import':bulk();return;
 case 'invite':{
  cleanOnly();if(inviteFor(byId(current))&&!confirm('Expire the earlier link and create a replacement?'))return;
  const secret=await write('invite',{artist:current});
  linkValue=location.origin+'/admin/#review='+secret;
  await edit(current);
  modal('Private review link','<p>For '+esc(byId(current).name)+' only. Copy it now. The link is valid for one submission within seven days. Creating another invalidates it.</p><textarea readonly id="privateLink">'+esc(linkValue)+'</textarea>'+btn('copy','Copy link','main'));return;
 }
 case 'copy':try{await navigator.clipboard.writeText(linkValue);notice('Copied')}catch{$('#privateLink').select();notice('Select Copy to save this link.')}return;
 case 'suggestion':{
  const inv=inviteFor(byId(current)),s=inv?.suggestion;if(!s)return;
  modal('Artist reply','<p>Compare against the saved card. Applying replaces the profile in the private draft and resets bio and portrait permissions.</p>'+
   (inv.changed?check('The saved profile has changed. I reviewed the differences and approve replacing those edits.','acceptChanged',false):'')+(s.photo?'<img width="140" data-picture="'+s.photo+'" alt="Proposed portrait">':'')+
   Object.entries(labels).filter(([k])=>s[k]||byId(current)[k]).map(([k,label])=>'<div class="tile"><b>'+label+'</b><p class="muted">'+esc(byId(current)[k]||'Blank')+'</p><p>'+esc(s[k]||'Remove')+'</p></div>').join('')+btn('accept','Apply privately','main'));portraits();return;
 }
 case 'accept':
 case 'revoke':
  cleanOnly();if(key==='revoke'&&!confirm('Close this link and discard any pending reply?'))return;
  await write(key,{artist:current,acceptChanged:!!$('[name=acceptChanged]')?.checked});pop.close();await edit(current);return;
 case 'place':placement(byId(v));return;
 case 'pick':{
  const ids=Object.fromEntries(d.artists.filter(a=>!a.round).map(a=>[a.id,a.name]));
  if(!Object.keys(ids).length)throw Error('No unassigned DJs.');
  modal('Round '+v,'<label>Unassigned artist'+select('pickId',ids,'')+'</label>'+btn('picked','Assign','main',v));return;
 }
 case 'picked':move($('[name=pickId]').value,+v);pop.close();return;
 case 'move':move(v,+$('[name=newRound]').value);pop.close();return;
 case 'up':case 'down':move(v,0,key==='up'?-1:1);return;
 case 'swap':{
  const a=byId(v),b=byId($('[name=other]').value);
  if(!b||a.locked||b.locked)throw Error('Check both slots are unlocked.');
  const i=d.artists.indexOf(a),j=d.artists.indexOf(b);
  for(const k of ['start','end','round'])[a[k],b[k]]=[b[k],a[k]];
  [d.artists[i],d.artists[j]]=[b,a];mark();rounds();pop.close();return;
 }
 case 'arrange':{
  const fit=arrange(sanitise(d));
  if(fit.spare<0)throw Error('Recover '+(-fit.spare)+' minutes first. Nothing changed.');
  if(!confirm('Replace unlocked draft times using the group order? '+fit.spare+' minutes will remain.'))return;
  d.artists=fit.artists;mark();times();return;
 }
 case 'sheet':sheet();return;
 case 'allRounds':groups=groups.length===5?[]:[...allGroups];publish();return;
 case 'stage':stage=v;publish();return;
 case 'confirmRelease':{
  cleanOnly();const next=release(d,stage,state.published.revision+1,Date.now(),selection()),changes=diff(next,state.published);
  modal('Check release '+next.revision,'<p>'+(stage==='hidden'?'Withdraw the public lineup and artist cards?':'Release '+stageTitle(next).toLowerCase()+' to the website, supported apps and venue screen?')+' No messages will be sent.</p><div class="scroll tile">'+changes.map(esc).join('<br>')+'</div>'+check('I checked the public details and release permissions.','approveRelease',false)+btn('publish',stage==='hidden'?'Confirm withdrawal':'Publish now',stage==='hidden'?'danger':'main'));return;
 }
 case 'publish':cleanOnly();if(!$('[name=approveRelease]').checked)throw Error('Confirm the public preview first.');await published();return;
 case 'past':{
  const p=await api('past',{revision:+v});restoreTarget=p;modal('Revision '+v,'<p>'+esc(stageTitle(p))+' · '+when(p.publishedAt)+'</p><div class="scroll">'+preview(p)+'</div>'+
   (p.stage!=='hidden'?'<p>Restoring replaces current profile fields and clears permissions, locks and unpublished times in your working draft. Internal notes are kept.</p>'+btn('restore','Copy to draft for reapproval'):''));
  portraits();return;
 }
 case 'restore':cleanOnly();restore();return;
 case 'backup':{
  const u=URL.createObjectURL(new Blob([JSON.stringify(d,null,2)],{type:'application/json'})),a=document.createElement('a');
  a.href=u;a.download='Showdown-private-draft-'+state.version+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);return;
 }
 case 'reload':pop.close();await load();return;
 }
}
document.addEventListener('click',async e=>{
 const b=e.target.closest('[data-act]');if(!b||busy)return;
 busy=true;b.disabled=true;
 try{await action(b.dataset.act,b.dataset.val)}
 catch(ex){
  if(ex.status===409||ex.status===401){
   modal('Check your session', '<p>'+esc(ex.message)+'</p><p>Your copy can contain private notes. Store it securely.</p>'+btn('backup','Download my draft')+(ex.status===401?'<a class="btn" href="/admin/" target="_blank">Sign in in a new tab <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 14 14 2M3 2h11v11"/></svg></a>':'')+btn('reload','Reload saved version'));
  }else err(ex)
 }finally{busy=false;b.disabled=false}
});
pop.addEventListener('close',()=>{linkValue='';if(!pop.open)pop.innerHTML=''});
addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=''}});
async function start(){
 if(review){
  try{await guestForm()}catch(ex){root.innerHTML='<div class="gate"><div><h2>Artist review</h2><p class="mt">'+esc(ex.message)+'</p></div></div>'}
  return;
 }
 try{await load()}catch(e){gate();if(e.status!==401)notice(e.message,true)}
}
start();

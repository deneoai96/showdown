'use strict';
const $=s=>document.querySelector(s),view=$('#view'),output=$('#output'),warning=$('#alert');
const mode=location.search==='?manage'?'board':location.search==='?judge'?'desk':'public';
let token=location.hash.slice(1),state,busy=false,reading=false,selected='',editing=false,profile=false,dirty=false,receipt='',codes=[],query='';
history.replaceState(null,'',location.pathname+location.search);
const caps=[30,25,25,15,5],labels=['DJ Performance / Technical Skill','Track Selection & Track Listing','Crowd Reaction / Energy','Mixing, Transitions & Creativity','Originality / Overall Impact'];
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const btn=(action,title,id='',primary=false)=>`<button type="button" data-action="${action}" data-id="${esc(id)}" class="${primary?'primary':''}">${esc(title)}</button>`;
const artist=id=>esc(state.artists.find(a=>a.id===id)?.name||id);
const card=id=>state.cards.find(c=>c.artist===id);
const title=t=>`<h1>${t}</h1>`;
const winners=()=>state.winners?`<section><h2>Champion</h2>${state.winners.champions.map(artist).join(' · ')}<h2>Audience Choice</h2>${state.winners.choice.map(artist).join(' · ')}</section>`:'';
async function api(op,data={}){
 const r=await fetch('/api/voting',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({op,...data}),signal:AbortSignal.timeout(15000)});
 const result=await r.json().catch(()=>null);
 if(!r.ok||!result||result.error)throw Error(result?.error||'Voting unavailable. Check your connection and retry.');
 return result;
}
function problem(e){warning.textContent=e.message;$('#sync').textContent='Update failed'}
async function load(auto=false){
 if(reading||auto&&(busy||editing||profile||document.hidden||receipt||token||document.activeElement.matches('input,textarea,summary')||$('details[open]')))return;
 reading=true;
 try{
  const next=await api(mode);
  if(auto&&(busy||editing||profile||receipt||selected||$('#name')?.value||document.activeElement.matches('input,textarea')||$('details[open]')))return;
  $('#sync').textContent='Updated '+new Date().toLocaleTimeString('en-AU');
  if(!auto||JSON.stringify(next)!==JSON.stringify(state)){const qty=$('#qty')?.value;state=next;render();if(qty&&$('#qty'))$('#qty').value=qty}
 }catch(e){problem(e);if(!state)view.innerHTML=btn('reload','Try again')+' <a href="/admin/">Backstage sign-in</a>'}
 finally{reading=false}
}
function standings(crowd){
 const n=state.judges.length;
 const complete=t=>t.n===n&&n>0;
 const sorted=[...state.totals].sort((a,b)=>crowd?b.votes-a.votes:Number(complete(b))-Number(complete(a))||(b.points||0)/Math.max(1,b.n)-(a.points||0)/Math.max(1,a.n));
 return '<section><h2>'+(crowd?'Audience Choice':'Judge averages')+'</h2>'+sorted.map(t=>`<div class="row"><div>${artist(t.id)}<small>${crowd?'Votes':t.n+' / '+n+' cards'+(complete(t)?'':' · pending')}</small></div><b>${crowd?t.votes:t.n?(t.points/t.n).toFixed(2):'—'}</b></div>`).join('')+'</section>';
}
function board(){
 const votes=state.totals.reduce((a,t)=>a+t.votes,0),count=state.judges.length;
 return '<a href="/admin/">← Backstage</a>'+title('Live voting')+
 `<p>${state.artists.length} artists · ${count} judges · ${votes} of ${state.issued} tickets used</p>`+
 (!state.fit?'<section>Voting paused. Check that the published lineup contains the original 25 artists.</section>':'')+
 (state.locked?winners()+(state.revealed?'Winners published':btn('reveal','Publish winners','',true)):
 `<div class="bar">${btn('toggle',state.rawJudging?'Pause judging':'Open judging','judging',!state.rawJudging)}${btn('toggle',state.rawAudience?'Pause audience vote':'Open audience vote','audience',!state.rawAudience)}${btn('lock','Lock results')}</div>`)+
 `<section><h2>Judges</h2>${state.fixed?'Panel fixed':'<p>Invite every judge before opening either poll. Links expire in seven days.</p><input id="name" maxlength="60" placeholder="Judge name" aria-label="Judge name"><div class="bar">'+btn('invite','Create private link')+'</div>'}
 ${state.judges.map(j=>`<details><summary>${esc(j.name)} · ${j.joined?j.progress+' / 25 submitted':'Profile incomplete'}</summary>${esc(j.handle)}<p>${esc(j.bio)}</p><div class="bar">${!state.locked?btn('replace','Replace link',j.id):''}${!state.fixed?btn('dropJudge','Remove',j.id):''}</div></details>`).join('')}</section>
 <section><h2>Door tickets</h2><div class="row"><img class="qr" src="qr.svg" alt="Audience voting QR"><div>One ticket per guest. Everyone scans the same QR and enters their own code.</div></div>
 <div class="bar">${btn('poster','Print QR poster')}<a href="/vote/" target="_blank" rel="noopener">Open audience page ↗</a></div>
 ${state.locked?'':'<label>New codes (1–200)<input id="qty" type="number" min="1" max="200" value="60"></label>'+btn('issue','Generate tickets')}</section>
 <h2>${state.locked?'Final standings':'Private live standings'}</h2><p>Complete cards rank first. Only submitted scores count. Equal top results share the award if published.</p>
 <div class="grid">${standings(false)}${standings(true)}</div>
 <details><summary>Recent controls</summary>${state.log.map(l=>'<p>'+esc(new Date(l.at).toLocaleString('en-AU'))+' · '+esc(l.actor)+' · '+esc(l.action)+' '+esc(l.detail)+'</p>').join('')}</details>`;
}
function list(judge){
 return '<input id="search" type="search" placeholder="Find a DJ" aria-label="Find a DJ" value="'+esc(query)+'">'+state.artists.map(a=>{
 const c=judge&&card(a.id);
 return `<button class="choice" data-action="${judge?'edit':'pick'}" data-id="${esc(a.id)}" aria-pressed="${selected===a.id}"><span>${esc(a.name)}<small>${a.round?'Round '+esc(a.round):''} ${a.start?esc(new Date(a.start).toLocaleTimeString('en-AU',{timeZone:'Australia/Melbourne',hour:'numeric',minute:'2-digit'})):''}</small></span>${judge?(c?.submitted?'Submitted ✓':c?'Draft':'Score →'):selected===a.id?'✓':'+'}</button>`;
 }).join('');
}
function judge(){
 const j=state.profile,n=state.cards.filter(c=>c.submitted).length;
 if(!j.joined||profile)return title('Judge profile')+`<section><p>Visible to the organisers</p>Display name<input id="name" maxlength="60" value="${esc(j.name)}">Instagram (optional)<input id="handle" maxlength="40" value="${esc(j.handle)}">About you (optional)<textarea id="bio" maxlength="400">${esc(j.bio)}</textarea><div class="bar">${btn('profile','Save profile','',true)}</div></section>`;
 if(editing){
  const c=card(selected),ro=c?.submitted||!state.judging;
  return btn('back','← All DJs')+title(artist(selected))+'<p>Choose whole points from zero to each maximum.</p>'+labels.map((l,i)=>`<label><span>${l}<small>0 – ${caps[i]}</small></span><input class="mark" inputmode="numeric" type="number" min="0" max="${caps[i]}" value="${c?.marks[i]??''}" ${ro?'disabled':''}></label>`).join('')+
  `<p>Private notes</p><textarea id="notes" maxlength="600" ${ro?'disabled':''}>${esc(c?.notes)}</textarea><div class="row total"><strong id="total"></strong><b id="saved">${c?.submitted?'Submitted':ro?'Closed':c?'Draft saved':'New card'}</b></div>`+
  (ro?'':'<div class="bar">'+btn('draft','Save draft')+btn('submit','Submit score','',true)+'</div>');
 }
 return title(esc(j.name))+`<div class="bar">${state.locked?'':btn('change','Edit profile')}${btn('logout','Sign out')}</div><h2>${n} of 25 submitted</h2><progress max="25" value="${n}"></progress>`+(state.judging?'':'<p>Judging is closed. Submitted cards are read-only.</p>')+list(true);
}
function audience(){
 return title('Audience Choice')+(state.revealed?winners():receipt?'<section><h2>Vote counted</h2>Thanks for backing '+esc(receipt)+'.</section>':!state.audience?'<section><h2>Voting is closed</h2>Keep your door ticket. This page updates automatically.</section>':
 '<p>Choose one DJ. Your vote decides Audience Choice. The judges decide the championship.</p>'+(selected?`<section><h2>${artist(selected)}</h2>${btn('reset','Change DJ')}<p>Enter your door code</p><input id="code" autocomplete="off" maxlength="18" placeholder="XXXX-XXXX-XXXX" aria-label="Door code"><div class="bar">${btn('cast','Confirm vote','',true)}</div></section>`:list(false)));
}
function filter(){document.querySelectorAll('.choice').forEach(b=>b.style.display=b.textContent.toLowerCase().includes(query.toLowerCase())?'':'none')}
function render(){view.innerHTML=mode==='board'?board():mode==='desk'?judge():audience();if($('#total'))sum();filter()}
function marks(){return Array.from(document.querySelectorAll('.mark'),e=>e.value===''?null:Number(e.value))}
function sum(){const m=marks();$('#total').textContent=m.reduce((s,v)=>s+(v||0),0)+' / 100'}

let timer,revision=0;
function showTickets(){
 $('#paper').innerHTML=codes.map(c=>'<article><img src="qr.svg" alt=""><div>SHOWDOWN / MEL<br>Audience Choice<b>'+c.match(/.{4}/g).join('-')+'</b>showdownaus.com/vote/</div></article>').join('');
}
async function printSheet(){
 await Promise.all(Array.from(document.querySelectorAll('#paper img'),i=>i.decode()));window.print();
}
async function save(submit){
 clearTimeout(timer);
 const m=marks(),seq=revision,id=selected;
 if(m.some((x,i)=>x===null?submit:!Number.isInteger(x)||x<0||x>caps[i]))throw Error('Check every category and its maximum.');
 if(submit&&!confirm('Submit '+m.reduce((a,b)=>a+b,0)+'/100 for '+state.artists.find(a=>a.id===id).name+'? This is final.'))return;
 const data={marks:m,notes:$('#notes').value,artist:id,submit,version:card(id)?.version||0};
 $('#saved').textContent='Saving…';
 const result=await api('score',data);
 state.cards=state.cards.filter(c=>c.artist!==id).concat({...data,version:result.version,submitted:submit});
 dirty=seq!==revision;
 $('#saved').textContent=dirty?'Unsaved':'Saved';
 if(submit){editing=false;selected='';query='';render();scrollTo(0,0);await load()}
}
function schedule(){
 clearTimeout(timer);timer=setTimeout(()=>{if(!editing||!dirty)return;if(busy)schedule();else run('draft')},900);
}
document.addEventListener('input',e=>{
 if(e.target.id==='search'){query=e.target.value;filter()}
 if(editing){dirty=true;revision++;sum();$('#saved').textContent='Unsaved';schedule()}
});
window.addEventListener('beforeunload',e=>{if(dirty||codes.length){e.preventDefault();e.returnValue=true}});
async function run(action,id){
 if(busy){if(action==='submit')warning.textContent='Saving draft. Press Submit again when saved.';return;}
 if(reading){warning.textContent='Refreshing. Please try again in a moment.';return}
 busy=true;warning.textContent='';
 try{
 if(action==='reload')return location.reload();
 if(action==='claim'){await api('claim',{token});token='';view.innerHTML='Loading profile…';return await load()}
 if(action==='logout'){
  if(!confirm('You will need a new link from an organiser to return. Sign out?'))return;
  await api('logout');return location.reload();
 }
 if(action==='copy'){await navigator.clipboard.writeText($('#link').value);$('#copyStatus').textContent='Copied';return}
 if(action==='print'){showTickets();return await printSheet()}
 if(action==='poster'){$('#paper').innerHTML='<section><h1>Audience Choice</h1><h2>SHOWDOWN / MELBOURNE</h2><img src="qr.svg" alt=""><h2>Scan and choose your DJ</h2>Use your door code at showdownaus.com/vote/</section>';return await printSheet()}
 if(action==='clear'){if(!confirm('Saved your private link or printed the codes? They cannot be recovered.'))return;codes=[];output.innerHTML='';$('#paper').innerHTML='';return}
 if(action==='edit'||action==='pick'||action==='reset'||action==='change'||action==='back'){
  if(dirty&&!confirm('Discard unsaved changes?'))return;
  clearTimeout(timer);dirty=false;editing=action==='edit';profile=action==='change';selected=id||'';render();scrollTo(0,0);return;
 }
 if(action==='profile'){
  await api('profile',{name:$('#name').value,bio:$('#bio').value,handle:$('#handle').value});profile=false;
 }else if(action==='draft'||action==='submit'){
  if(action==='submit')view.inert=true;
  return await save(action==='submit');
 }else if(action==='cast'){
  const name=state.artists.find(a=>a.id===selected).name;
  if(!confirm('Vote for '+name+'? This uses your only vote.'))return;
  await api('cast',{artist:selected,code:$('#code').value});receipt=name;render();return;
 }else{
  if(output.innerHTML&&['issue','invite','replace'].includes(action))throw Error('Save and dismiss the current link or tickets first.');
  const data={rev:state.rev,id};
  if(action==='invite')data.name=$('#name').value;
  if(action==='issue')data.count=Number($('#qty').value);
  if(action==='toggle'){
   data.channel=id;data.open=!(id==='judging'?state.rawJudging:state.rawAudience);
   if(data.open&&!state.fixed&&!confirm('Opening fixes the judge panel and all 25 artists. Every judge must finish all cards. Continue?'))return;
  }
  if(action==='replace'&&!confirm('Revoke this judge’s current device and create a new link?'))return;
  if(action==='dropJudge'&&!confirm('Remove this judge?'))return;
  if(action==='lock'&&!confirm('Permanently freeze scores and votes? Results will stay private.'))return;
  if(action==='reveal'&&!confirm('Publish all winners including any ties to everyone?'))return;
  const result=await api(action,data);
  if(result.link)output.innerHTML='<h2>Private judge invite</h2>Send this once to the intended judge only.<input id="link" readonly value="'+esc(result.link)+'">'+btn('copy','Copy link')+' <span id="copyStatus"></span> '+btn('clear','Dismiss');
  if(result.codes){codes=result.codes;output.innerHTML='<h2>'+codes.length+' new tickets</h2>Print or save as PDF before leaving. Batch '+esc(result.batch)+'<div class="bar">'+btn('print','Print tickets','',true)+btn('clear','Dismiss')+'</div>'}
 }
 scrollTo(0,0);await load();
 }catch(e){problem(e);if($('#saved')&&dirty)$('#saved').textContent='Unsaved'}
 finally{busy=false;view.inert=false}
}
document.addEventListener('click',e=>{const b=e.target.closest('button[data-action]');if(b)run(b.dataset.action,b.dataset.id)});
if(mode==='desk'&&token)view.innerHTML=title('Judge access')+'<p>Open on the phone you’ll be scoring on. This invitation works once. Bookmark this page after signing in.</p>'+btn('claim','Use this device','',true);
else{token='';load()}
setInterval(()=>{if(!selected&&!$('#name')?.value&&!$('#code')?.value&&!token)load(true)},8000);

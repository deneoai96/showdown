// Package the actual interface with an ephemeral in-tab adapter. Never copy to dist.
import {readFileSync as read,writeFileSync as write} from 'node:fs';
import {seed,initialTime,initialRevision} from '../backstage/seed.js';
import {sanitise,release} from '../public/admin/model.js';
import {melbourne} from '../scripts/event.mjs';
const source=x=>read('public/'+x,'utf8').replaceAll('\r\n','\n');
const js=x=>source(x).replace(/^import .*?;\n/gm,'').replace(/^export /gm,'');
const safe=x=>JSON.stringify(x).replaceAll('<','\\u003c');
const data={initialRevision,actor:'Dene',version:0,draft:sanitise(seed()),published:release(seed(),'lineup',initialRevision,initialTime),invites:[],history:[]};
const base=source('admin/index.html').replace(/<link [^>]*>|<script .*?<\/script>/g,'');
const model=js('admin/model.js')+'\n'+js('admin/recovery.js')+'\n'+js('admin/bulk.js')+'\n'+js('admin/permissions.js')+'\n'+js('admin/release-review.js')+'\n'+js('admin/round-plan.js'),studio=js('admin/studio.js')
 .replace("caption.value = makeCaption(state, item);","caption.value = 'REHEARSAL ONLY · SAMPLE' + String.fromCharCode(10) + makeCaption(state, item);")
 .replace('drawArtwork(canvas, state, item, crest, art);', `drawArtwork(canvas, state, item, crest, art);
        const ctx=canvas.getContext('2d'); ctx.save();ctx.fillStyle='#d1ff42';ctx.fillRect(0,0,1080,42);
        ctx.fillStyle='black';ctx.font='bold 24px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
        ctx.fillText('REHEARSAL ONLY    /    SAMPLE',540,21);ctx.restore();`),decoder=js('lineup/release.js');
const face=source('admin/admin.css')+'\n'+source('admin/studio.css');
let app=js('admin/app.js')
 .replace("location.hostname==='127.0.0.1'",'true')
 .replace(/const review=new URLSearchParams.+?;/,'const review=null;')
 .replace(/async function api\(action[\s\S]*?(?=function gate\()/,'')
 .replace(/case 'logout':[\s\S]*?(?=case 'go':)/,"case 'logout':demo.actor=demo.actor==='Dene'?'Joel':'Dene'; state.actor=demo.actor;render();return;\n ")
 .replaceAll('Sign out','Switch owner')
 .replace("case 'invite':{","case 'invite':{notice('Artist links require the hosted service. No link was created.');return;")
 .replace("btn('invite','Create private link')","'<p class=\"muted\">Private review links are available on the server only.</p>'")
 .replaceAll('Local rehearsal · no real sends','Rehearsal · changes reset on reload')
 .replaceAll('SHOWDOWN / Crew only','REHEARSAL / Sample running order')
 .replaceAll('Publish now','Simulate release')
 .replaceAll('Publish selected profiles','Simulate profile update')
 .replaceAll('Confirm withdrawal','Simulate withdrawal')
 .replace("'Release '+stageTitle(next)","'Simulate '+stageTitle(next)")
 .replaceAll("location.origin+'/admin/","'preview/")

 .replace("case 'sheet':","case 'sample':{if(confirm('Use example times and groups in this rehearsal only? Existing changes to the running order will be replaced.')){d.artists.forEach((a,i)=>{a.round=1+Math.floor(i/5);a.locked=false}); Object.assign(d,{length:15,change:3,reset:10,awards:20,welcome:10});d.artists=arrange(d).artists;mark();page='times';render();}return}case 'sheet':")
 .replace("'<section class=\"command-grid\" aria-label=\"Backstage readiness\">'+metric", "'<div class=\"card row\"><div><h3>Try the full workflow</h3><p class=\"muted\">Rehearsal only. Sample slots are fictional. No messages or updates leave this file.</p></div>'+btn('sample','Try sample times','main')+'</div>'+ '<section class=\"command-grid\" aria-label=\"Backstage readiness\">'+metric");
if(!app.includes("btn('sample','Try sample times','main')"))throw Error('Rehearsal sample control is missing from the dashboard.');
const event=JSON.stringify(melbourne);
const frames={};
for (const section of ['lineup','screen']){
 const css=source(section+'/'+section+'.css');
 const script=(section==='lineup'?js('bookmarks.js')+'\n':'')+js(section+'/'+section+'.js')
  .replace("const artistId = () => new URL(location.href).searchParams.get('artist');","let currentId=null; const artistId = () => currentId;")
  .replace("history.pushState({fromLineup: true}, '', link.href);","currentId=dj.id;")
  .replaceAll("history.replaceState(null, '', '/lineup/');","currentId=null;")
  .replace("if (history.state?.fromLineup) history.back();","if (false) {}")
  .replace("location.assign(tickets);","showMessage('Ticket checkout is disabled in this rehearsal.');")
  .replace("photo.src = new URL(dj.photo).pathname + new URL(dj.photo).search;","photo.src = offlineImage(dj.photo);")
  .replaceAll('navigator.onLine','true');
 if (section==='lineup' && !script.includes("showMessage('Ticket checkout is disabled in this rehearsal.');")) {
  throw Error('The rehearsal must disable checkout.');
 }
 frames[section]=source(section+'/index.html').replace(/<link [^>]*>|<script .*?<\/script>/g,'').replace('</head>','<style>'+css+'</style></head>')
   .replace('</body>',()=>'<script>const feed=__FEED__;const offlineImage=url=>(__MEDIA__)[url.split("=")[1]];const fetch=async url=>Response.json(url==="/event.json"?'+event+':feed);const decoding=(()=>{'+decoder+';return {createArtistSearch,normalise,calendar,alarmLeadMs,readGuestState,releaseTracker,edition,profileLink,tickets,readPublicRelease}})();const {createArtistSearch,normalise,calendar,alarmLeadMs,readGuestState,releaseTracker,edition,profileLink,tickets,readPublicRelease}=decoding;document.addEventListener("click",e=>{if(e.target.closest("a")&&!e.target.closest("a[download]"))e.preventDefault()});\n'+script+'<\/script></body>');
}
const adapter=`
const demo=${safe(data)}, saved=[], photos={};
saved[demo.initialRevision]=structuredClone(demo.published);
const offlineImage=url=>photos[url.split('=')[1]];
const fetch=async path=>{
 if(path.startsWith('/api/portrait?id=')){
  const id=path.split('=')[1],url=media(id);
  if(!demo.published.artists.some(a=>a.photo===url)||!photos[id])return new Response(null,{status:404});
  return new Response(Uint8Array.from(atob(photos[id].split(',')[1]),ch=>ch.charCodeAt(0)),{headers:{'Content-Type':'image/jpeg'}});
 }
 return Response.json(path==='/event.json'?${event}:path==='/lineup.json'?expectedPoster(demo.published):demo.published);
};
const decoding=(()=>{${decoder}
 return {readPublicRelease,profileLink,site,decodeLineup}})();
const {planRestore,planProfileRestore,restoreReviewBlocks}=(()=>{const {decodeLineup}=decoding;${js('admin/restore.js')}
 return {planRestore,planProfileRestore,restoreReviewBlocks}})();
const studio=(()=>{const {readPublicRelease,profileLink,site}=decoding;${studio.replace('image(url.pathname + url.search)','image(offlineImage(dj.photo))')}
 return studio;})();
const frames=${safe(frames)};
async function api(action,b={}){
 if(action==='load')return structuredClone(demo);
 if(action==='photo')return {jpeg:photos[b.id]?.split(',')[1]};
 if(action==='upload'){
  const id=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(b.jpeg))),x=>x.toString(16).padStart(2,'0')).join('');
  photos[id]='data:image/jpeg;base64,'+b.jpeg;return {id}
 }
 if(action==='past')return structuredClone(saved[b.revision]);
 if(action==='save')demo.draft=sanitise(b.draft);
 else if(action==='publish'){
  demo.published=release(demo.draft,b.stage,demo.published.revision+1,Date.now(),b.releasedRounds);
  saved[demo.published.revision]=structuredClone(demo.published);
 }else if(action==='publishProfiles'){
  demo.published=profileReleasePlan(demo.draft,demo.published).apply(b.artists,demo.published.revision+1);
  saved[demo.published.revision]=structuredClone(demo.published);
 }else throw Error('This feature requires the hosted service.');
 demo.version++;
 demo.history.unshift({actor:demo.actor,changed:Date.now(),revision:demo.published.revision,released:action!=='save',action:action==='save'?'Saved rehearsal draft':action==='publishProfiles'?'Simulated profile update':'Simulated '+b.stage});
 return structuredClone(demo);
}
document.addEventListener('click',e=>{
 const link=e.target.closest('a');if(!link||link.download)return;e.preventDefault();
 const name=link.getAttribute('href').includes('/screen')?'screen':'lineup';
 const holder=document.getElementById('guestFrame');
 holder.srcdoc=frames[name].replace('__FEED__',()=>JSON.stringify(demo.published).replaceAll('<','\\\\u003c')).replace('__MEDIA__',()=>JSON.stringify(photos));
 document.getElementById('guestView').showModal()
});
document.getElementById('leaveGuest').onclick=()=>document.getElementById('guestView').close();
// Reusing a hidden sandbox after a srcdoc reset can leave the new page
// without any layout. Dispose of the old document and all its timers.
document.getElementById('guestView').onclose=function(){
 if(this.open)return;
 const frame=document.getElementById('guestFrame');
 const empty=frame.cloneNode(false);
 empty.removeAttribute('srcdoc');
 frame.replaceWith(empty);
};
`;
let html=base.replace('</head>',()=>'<style>'+face+'#guestView{width:98vw;height:96svh;max-height:96svh;max-width:1400px;padding:9px;background:#111}#guestFrame{border:none;width:100%;height:calc(100% - 52px);margin-top:6px}#guestView .row{padding:0 6px}</style></head>')
 .replace('</body>',()=>'<dialog id="guestView"><div class="row"><span class="tag lime">Rehearsal</span><button type="button" id="leaveGuest">Back to admin</button></div><iframe title="Guest rehearsal" id="guestFrame" sandbox="allow-scripts allow-modals allow-downloads"></iframe></dialog><script>\n(()=>{\n'+model+'\n'+adapter+'\n'+app+'\n})();<\/script></body>');
for(const [n,mime] of Object.entries({'anton.woff2':'font/woff2','yvette-de-wit.jpg':'image/jpeg','championship.png':'image/png'})){
 html=html.replaceAll('/assets/'+n,'data:'+mime+';base64,'+read('public/assets/'+n).toString('base64'));
}
html=html.replace('<title>Backstage','<title>Local rehearsal · Backstage');
write('SHOWDOWN-Rehearsal.html',html+'\n<!--\n'+read('public/assets/Anton-OFL.txt','utf8')+'\n-->');

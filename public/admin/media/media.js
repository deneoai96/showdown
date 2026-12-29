import {uploadFileToR2} from '../../media-upload.js';
const $=id=>document.getElementById(id);
const fragment=new URLSearchParams(location.hash.slice(1)),review=fragment.get('review');
if(review!==null)history.replaceState(null,'',location.pathname+location.search);
const preset=new URLSearchParams(location.search).get('artist');
const names={avatar:'Artist portrait',cover:'Cover artwork',gallery:'Gallery media',mix:'Competition mix'};
const types={avatar:['image/jpeg','image/png','image/webp'],cover:['image/jpeg','image/png','image/webp'],
 gallery:['image/jpeg','image/png','image/webp','video/mp4','video/webm'],
 mix:['audio/mpeg','audio/wav','audio/x-wav','audio/flac','audio/mp4','audio/aac']};
const max={avatar:12,cover:20,gallery:25,mix:512};
const ext={mp3:'audio/mpeg',wav:'audio/wav',flac:'audio/flac',m4a:'audio/mp4',aac:'audio/aac',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',mp4:'video/mp4',webm:'video/webm'};
const errors={unauthenticated:'Your Backstage session or private artist link has expired. Reopen your original link or sign in.',
 media_unavailable:'Media studio is not active yet. Check with an organiser.',
 mix_window_closed:'The competition mix window is closed for this artist.',mix_window_closing:'The upload window is about to close.',
 upload_limit:'Upload quota reached. Cancel unused reservations or try later.',verification_limit:'Verification attempts reached. Ask an organiser to review this upload.',
 verification_in_progress:'Another verification is in progress. Refresh in a moment.',upload_expired:'This upload expired. Start a new upload.',
 upload_missing:'No completed file was found. Upload again or cancel this reservation.',invalid_media_content:'File content does not match the selected format.',
 forbidden:'You do not have permission for this action.',not_found:'Media or artist unavailable.',invalid_window:'Choose a future closing time within 30 days.',
 media_not_ready:'This media is not ready for preview.',invalid_media_size:'The file exceeds the permitted size.',unsupported_media:'This file format is not supported.'};
let context, current, info, busy=false, controller, activeId, selectedFile;
const msg=text=>{$('message').textContent=text||''};
function element(tag,text,cls){const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(cls)el.className=cls;return el}
function formatTime(x){return new Date(x).toLocaleString('en-AU',{timeZone:'Australia/Melbourne',dateStyle:'medium',timeStyle:'short'})+' Melbourne'}
function bytes(n){return n>=1048576?(n/1048576).toFixed(1)+' MB':Math.ceil(n/1024)+' KB'}
async function api(path,data={}){
 const headers={'Content-Type':'application/json'};
 if(review!==null)headers.Authorization='Bearer '+review;
 const response=await fetch('/api/media/'+path,{method:'POST',headers,credentials:'same-origin',cache:'no-store',body:JSON.stringify(data)});
 let result;try{result=await response.json()}catch{throw Error('Media studio is not available.')}
 if(!response.ok)throw Error(errors[result.error]||'Media request failed. Please try again.');
 return result;
}
function updateControls(){
 $('upload').disabled=busy||!selectedFile||!$('rights').checked||!info||($('kind').value==='mix'&&!info.mixOpen);
 $('cancel').hidden=!busy||!controller; $('artist').disabled=busy||context?.role==='artist';
 $('kind').disabled=busy;$('file').disabled=busy;$('rights').disabled=busy;
 $('refresh').disabled=busy;$('open-window').disabled=busy;$('close-window').disabled=busy;
}
function setKind(){
 const kind=$('kind').value;selectedFile=undefined;$('file').value='';$('rights').checked=false;
 $('file').accept=types[kind].join(',');$('file-description').textContent='Choose a file';
 $('limit').textContent=kind==='mix'?'MP3, WAV, FLAC, M4A or AAC · up to 512 MB':
 kind==='gallery'?'JPEG, PNG, WebP up to 25 MB; MP4 or WebM up to 256 MB':'JPEG, PNG or WebP · up to '+max[kind]+' MB';
 updateControls();
}
function selectFile(file){
 if(!file){selectedFile=undefined;$('file-description').textContent='Choose a file';updateControls();return}
 const kind=$('kind').value,raw=file.type.toLowerCase();
 const type=types[kind].includes(raw)?raw:ext[file.name.split('.').pop()?.toLowerCase()];
 const cap=kind==='gallery'&&type?.startsWith('video/')?256:max[kind];
 if(!types[kind].includes(type)||file.size<12||file.size>cap*1048576){
  selectedFile=undefined;$('file').value='';$('file-description').textContent='Choose a supported file';msg('Choose a supported file within the size limit.');updateControls();return;
 }
 selectedFile={blob:file.slice(0,file.size,type),name:file.name,type};
 $('file-description').textContent=file.name+' · '+bytes(file.size);msg('');updateControls();
}
function resetPreview(){$('player').replaceChildren();$('preview').hidden=true}
function assetButton(label,fn){const button=element('button',label);button.type='button';button.onclick=async()=>{if(busy)return;busy=true;updateControls();msg('');try{await fn()}catch(e){msg(e.message)}finally{busy=false;updateControls()}};return button}
async function preview(asset){
 const grant=await api(asset.id+'/read');
 const url=new URL(grant.url);
 if(url.protocol!=='https:'||!(/^[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/.test(url.hostname))||
  !/^\/showdown-(mixes|artist-media)\/sealed\//.test(url.pathname)||!url.searchParams.has('X-Amz-Signature'))throw Error('Invalid private preview.');
 const tag=asset.contentType.startsWith('audio/')?'audio':asset.contentType.startsWith('video/')?'video':'img';
 const player=element(tag);player.referrerPolicy='no-referrer';
 if(tag!=='img'){player.controls=true;player.preload='metadata';if(tag==='video')player.playsInline=true}
 else{player.alt='Private artist media';player.loading='lazy'}
 player.src=url.href;$('player').replaceChildren(player);$('preview').hidden=false;
}
function render(){
 $('subtitle').textContent=context.role==='owner'?'Private organiser media library':'Private artist upload workspace';
 $('window-summary').textContent=info.mixOpen?'Mix uploads open until '+formatTime(info.window.closesAt):
 info.window&&Date.now()<info.window.opensAt?'Mix uploads open '+formatTime(info.window.opensAt):'Mix uploads closed';
 $('window-summary').classList.toggle('closed',!info.mixOpen);$('owner-window').hidden=context.role!=='owner';
 $('asset-count').textContent=info.assets.length+' media item'+(info.assets.length===1?'':'s')+' · private';
 const list=$('assets');list.replaceChildren();
 if(!info.assets.length)list.append(element('p','No media uploaded for this artist.','muted'));
 for(const asset of info.assets){
  const row=element('div',undefined,'asset-row'),left=element('div'),title=element('div',names[asset.kind]||asset.kind,'asset-title');
  title.append(element('span',asset.status,'asset-status status-'+asset.status));
  left.append(title,element('div',bytes(asset.bytes)+' · '+asset.uploader+' · '+formatTime(asset.createdAt),'asset-meta'));
  const actions=element('div',undefined,'asset-actions');
  if(['ready','approved','rejected'].includes(asset.status)&&(asset.status!=='rejected'||context.role==='owner'))actions.append(assetButton('Preview',()=>preview(asset)));
  if(asset.status==='pending'){
   actions.append(assetButton('Verify',async()=>{await api(asset.id+'/complete');await load(current)}));
   actions.append(assetButton('Cancel',async()=>{if(confirm('Cancel this unfinished upload?')){await api(asset.id+'/cancel');await load(current)}}));
  }
  if(context.role==='owner'&&['ready','approved','rejected'].includes(asset.status)){
   if(asset.status!=='approved')actions.append(assetButton('Approve privately',async()=>{await api(asset.id+'/review',{status:'approved'});await load(current)}));
   if(asset.status!=='rejected')actions.append(assetButton('Reject',async()=>{if(confirm('Mark this media rejected? It remains private.')){await api(asset.id+'/review',{status:'rejected'});await load(current)}}));
  }
  row.append(left,actions);list.append(row);
 }
 updateControls();
}
async function load(artist){const loaded=await api('list',{artistId:artist});current=artist;info=loaded;render()}
async function begin(){
 context=await api('context');
 if(!context.artists?.length)throw Error('No artists available for this session.');
 if(review!==null){$('back').href='/admin/#review='+encodeURIComponent(review);$('back').textContent='← Artist card'}
 const select=$('artist');select.replaceChildren();
 for(const artist of context.artists){const opt=element('option',artist.name);opt.value=artist.id;select.append(opt)}
 select.value=context.artists.some(a=>a.id===preset)?preset:context.artists[0].id;
 await load(select.value);$('workspace').hidden=false;setKind();
}
$('artist').onchange=async()=>{if(busy)return;busy=true;updateControls();resetPreview();setKind();try{await load($('artist').value);msg('')}catch(e){$('artist').value=current;msg(e.message)}finally{busy=false;updateControls()}};
$('kind').onchange=setKind;$('file').onchange=()=>selectFile($('file').files[0]);$('rights').onchange=updateControls;
$('dropzone').ondragover=e=>{e.preventDefault();if(!busy)$('dropzone').classList.add('dragover')};
$('dropzone').ondragleave=()=> $('dropzone').classList.remove('dragover');
$('dropzone').ondrop=e=>{e.preventDefault();$('dropzone').classList.remove('dragover');if(!busy)selectFile(e.dataTransfer.files[0])};
$('refresh').onclick=async()=>{if(busy)return;busy=true;updateControls();try{await load(current);msg('')}catch(e){msg(e.message)}finally{busy=false;updateControls()}};
$('close-preview').onclick=resetPreview;
$('cancel').onclick=()=>controller?.abort();
$('upload').onclick=async()=>{
 if(busy||!selectedFile||!$('rights').checked)return;
 busy=true;controller=new AbortController();activeId=undefined;updateControls();msg('');
 const status=$('upload-status'),progress=$('progress');progress.hidden=false;progress.value=0;status.textContent='Requesting secure upload…';
 try{
  const file=selectedFile,kind=$('kind').value,artistId=current;
  const grant=await api('uploads',{artistId,kind,contentType:file.type,bytes:file.blob.size,consent:true});activeId=grant.uploadId;
  if(controller.signal.aborted)throw new DOMException('Aborted','AbortError');
  status.textContent='Uploading directly to storage…';
  await uploadFileToR2(file.blob,grant,{signal:controller.signal,onProgress:({loaded,total})=>{progress.value=total?100*loaded/total:0;status.textContent='Uploading '+Math.floor(progress.value)+'%'}});
  controller=undefined;updateControls();progress.value=100;status.textContent='Verifying uploaded file…';
  await api(activeId+'/complete');activeId=undefined;status.textContent='Upload received for private review.';
  $('rights').checked=false;setKind();
 }catch(e){
  if(e.name==='AbortError'&&activeId){try{await api(activeId+'/cancel');activeId=undefined}catch{}}
  status.textContent=e.name==='AbortError'?'Upload cancelled.':e.message+' If the file reached storage, use Verify in the media library; otherwise cancel the reservation.';
 }finally{
  activeId=undefined;controller=undefined;busy=false;progress.hidden=true;
  try{await load(current)}catch(e){msg(e.message)}updateControls();
 }
};
$('timezone').textContent='('+Intl.DateTimeFormat().resolvedOptions().timeZone+')';
$('closes').oninput=()=>{const t=Date.parse($('closes').value);$('deadline-confirm').textContent=Number.isFinite(t)?'Closes '+formatTime(t):''};
$('open-window').onclick=async()=>{
 if(busy||context?.role!=='owner')return;
 const closesAt=Date.parse($('closes').value),opensAt=Date.now();
 if(!Number.isFinite(closesAt)||closesAt<=opensAt){msg('Choose a future closing time.');return}
 if(!confirm('Open mix uploads until '+formatTime(closesAt)+' for '+info.artistName+'?'))return;
 busy=true;updateControls();try{await api('windows',{artistId:current,opensAt,closesAt});await load(current);msg('Mix submission window opened.')}catch(e){msg(e.message)}finally{busy=false;updateControls()}
};
$('close-window').onclick=async()=>{
 if(busy||context?.role!=='owner'||!confirm('Close this artist’s mix window? Unfinished mixes cannot be accepted.'))return;
 busy=true;updateControls();try{await api('windows',{artistId:current,close:true});await load(current);msg('Mix submission window closed.')}catch(e){msg(e.message)}finally{busy=false;updateControls()}
};
begin().catch(e=>{$('subtitle').textContent='Workspace unavailable';msg(e.message)});

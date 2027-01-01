// Compare only public projections. Unapproved fields and private notes never
// participate in this review, even when an approval change removes every URL.
const destinations=['instagram','soundcloud','spotify','website'];
export function linkReview(live,next){
 const old=new Map(live.artists.map(a=>[a.id,a]));
 const planned=new Map(next.artists.map(a=>[a.id,a]));
 const rows=[];
 let removed=0,replaced=0,added=0;
 for(const id of new Set([...old.keys(),...planned.keys()])){
  const before=old.get(id),after=planned.get(id);
  for(const field of destinations){
   const from=before?.[field]||'',to=after?.[field]||'';
   if(from===to)continue;
   if(!from)added++;
   else if(!to)removed++;
   else replaced++;
   rows.push({id,field,from,to,name:after?.name||before.name,previous:before?.name});
  }
 }
 const withdrawal=next.stage==='hidden';
 return {rows,removed,replaced,added,withdrawal,confirm:!withdrawal&&(removed+replaced>0)};
}

// Only content present in the public projections is eligible for comparison.
// Names on new/removed cards are already covered by the roster/stage review;
// name corrections on retained IDs need an explicit before/after review.
const profileFields=['name','city','genres','listen','bio','photo','credit'];
export function profileReview(live,next){
 const old=new Map(live.artists.map(a=>[a.id,a]));
 const planned=new Map(next.artists.map(a=>[a.id,a]));
 let added=0,replaced=0,removed=0;
 const artists=[];
 for(const id of new Set([...old.keys(),...planned.keys()])){
  const before=old.get(id),after=planned.get(id),changes=[];
  for(const field of profileFields){
   if(field==='name'&&(!before||!after))continue;
   const from=before?.[field]||'',to=after?.[field]||'';
   if(from===to)continue;
   if(!from)added++;
   else if(!to)removed++;
   else replaced++;
   changes.push({field,from,to});
  }
  if(changes.length)artists.push({id,name:after?.name||before.name,changes});
 }
 const withdrawal=next.stage==='hidden';
 return {artists,added,replaced,removed,withdrawal,confirm:!withdrawal&&(removed+replaced>0)};
}

// Report approval gaps without copying private values, reviewer notes or links
// into the result. A name-only lineup is still legal when these fields are held.
export function withheldProfiles(draft,stage){
 if(stage==='hidden')return {artists:[],profiles:0,portraits:0};
 const fields=['city','genres','listen','bio',...destinations];
 const artists=[];
 let profiles=0,portraits=0;
 for(const a of draft.artists){
  const profile=!a.profileOK&&fields.some(k=>!!a[k]);
  const portrait=!!a.photo&&(!a.profileOK||!a.photoOK);
  if(profile)profiles++;
  if(portrait)portraits++;
  if(profile||portrait)artists.push({id:a.id,name:a.name,profile,portrait});
 }
 return {artists,profiles,portraits};
}

// The poster follows the original roster order. The guide can be sorted by
// name or time. Compare poster entries by stable ID, including missing links.
export function expectedPoster(pub){
 return {schema_version:1,slug:pub.event,revision:pub.revision,published:pub.stage!=='hidden',
  artists:pub.artists.map(a=>({id:a.id,display_name:a.name,
   ...(a.instagram?{instagram_url:a.instagram}:{}),...(a.soundcloud?{soundcloud_url:a.soundcloud}:{})}))};
}

function equalFeed(a,b){
 if(a===b)return true;
 if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
 const keys=Object.keys(a);
 return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&equalFeed(a[k],b[k]));
}

async function verifyFeed(pub,url,poster,read){
 try{
  const response=await read(url,{cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!response.ok||!/^application\/json(?:;|$)/i.test(response.headers.get('content-type')||''))return 'unavailable';
  const actual=await response.json();
  if(response.headers.has('X-Showdown-Event-Withdrawn')||actual?.eventWithdrawn===true)return 'event withdrawn';
  if(!Number.isSafeInteger(actual?.revision))return 'invalid response';
  if(actual.revision!==pub.revision)return 'different revision ('+actual.revision+')';
  const expected=poster?expectedPoster(pub):pub;
  if(poster&&Array.isArray(actual.artists)){
   const order=new Map(expected.artists.map((a,i)=>[a.id,i]));
   actual.artists.sort((a,b)=>order.get(a.id)-order.get(b.id));
  }
  return equalFeed(expected,actual)?'matched':'content differs';
 }catch{return 'unavailable'}
}
export const verifyPublicGuide=(pub,read=fetch)=>verifyFeed(pub,'/api/lineup',false,read);
export async function verifyPublicFeeds(pub,read=fetch){
 const [guide,poster]=await Promise.all([verifyPublicGuide(pub,read),verifyFeed(pub,'/lineup.json',true,read)]);
 return {guide,poster,ok:guide==='matched'&&poster==='matched'};
}

// The existing public portrait API returns a content-addressed JPEG.
// Never use draft/approval/review media here and never follow arbitrary URLs.
const portraitUrl=/^https:\/\/showdownaus\.com\/api\/portrait\?id=([a-f0-9]{64})$/;
const maxPortraitBytes=220000; // Matches the existing Backstage upload API.
async function decodePortrait(bytes){
 const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/jpeg'}));
 try{if(!bitmap.width||!bitmap.height)throw Error('Empty image')}
 finally{bitmap.close()}
}

async function checkPortrait(hash,read,decode,signal){
 try{
  const response=await read('/api/portrait?id='+hash,{cache:'no-store',credentials:'omit',redirect:'error',signal});
  const stop=message=>{void response.body?.cancel().catch(()=>{});return message};
  if(response.status!==200||response.redirected)return stop('unavailable'+(response.status===200?'':' (HTTP '+response.status+')'));
  if(!/^image\/jpeg(?:;|$)/i.test(response.headers.get('content-type')||'')||!response.body)return stop('not a JPEG response');
  if(Number(response.headers.get('content-length'))>maxPortraitBytes)return stop('image exceeds size limit');
  const reader=response.body.getReader(),chunks=[];
  let length=0;
  try{
   for(;;){
    const {value,done}=await reader.read();
    if(done)break;
    length+=value.length;
    if(length>maxPortraitBytes){void reader.cancel().catch(()=>{});return 'image exceeds size limit'}
    chunks.push(value);
   }
  }finally{reader.releaseLock()}
  const bytes=new Uint8Array(length);
  let at=0;for(const chunk of chunks){bytes.set(chunk,at);at+=chunk.length}
  if(length<5||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255||bytes[length-2]!==255||bytes[length-1]!==217)
   return 'invalid JPEG bytes';
  // The upload service hashes the canonical base64 JPEG, not the decoded bytes.
  let binary='';for(let i=0;i<length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(btoa(binary)));
  if(Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')!==hash)return 'image content differs';
  if(signal.aborted)return 'timed out';
  try{await decode(bytes)}catch{return 'image could not be decoded'}
  return signal.aborted?'timed out':'verified';
 }catch{return signal.aborted?'timed out':'unavailable'}
}

export async function verifyPublicPortraits(pub,read=fetch,{active=()=>true,progress=()=>{},decode=decodePortrait}={}){
 const rows=pub.stage==='hidden'?[]:pub.artists.filter(a=>a.photo).map(a=>({id:a.id,name:a.name,url:a.photo,status:'not checked'}));
 const unique=new Map();
 for(const row of rows){
  const match=typeof row.url==='string'&&portraitUrl.exec(row.url);
  if(!match||match[0]!==row.url){row.status='invalid public portrait URL';continue}
  if(!unique.has(match[1]))unique.set(match[1],[]);
  unique.get(match[1]).push(row);
 }
 const work=[...unique].slice(0,25),deadline=AbortSignal.timeout(20000);
 let index=0,finished=rows.filter(r=>r.status!=='not checked').length;
 // Four in flight, five seconds per request and twenty seconds overall.
 // A disconnected Publisher stops starting requests; already-started reads
 // finish or time out. Duplicate URLs receive one check for all artists.
 async function worker(){
  while(active()&&!deadline.aborted&&index<work.length){
   const [hash,group]=work[index++];
   const signal=AbortSignal.any([deadline,AbortSignal.timeout(5000)]);
   const status=await checkPortrait(hash,read,decode,signal);
   for(const row of group)row.status=status;
   finished+=group.length;if(active())progress(finished,rows.length);
  }
 }
 await Promise.all(Array.from({length:Math.min(4,work.length)},worker));
 const issues=rows.filter(r=>r.status!=='verified').map(({id,name,status})=>({id,name,status}));
 return {total:rows.length,verified:rows.length-issues.length,issues,ok:issues.length===0};
}


// Session-scoped receipt metadata only. Never persist the candidate, approvals,
// private draft, artist IDs, owner aliases, authentication or other content.
function receiptKey(actor){
 if(!['Dene','Joel'].includes(actor))throw Error('Unknown publication owner.');
 return 'showdown.backstage.publication.v1.'+actor;
}
const receiptNumber=n=>Number.isSafeInteger(n)&&n>=0;
export function readPublicationReceipt(storage,actor){
 const raw=storage.getItem(receiptKey(actor));
 if(raw===null)return null;
 try{
  const value=raw.length<=120?JSON.parse(raw):null;
  if(value&&Object.keys(value).length===2&&receiptNumber(value.version)&&receiptNumber(value.before))
   return {actor,version:value.version,before:value.before,expected:null};
 }catch{}
 // A malformed marker is still a reason to check the current saved release.
 // Do not use its data or pretend its original review can be reconstructed.
 return {actor,version:null,before:null,expected:null};
}
export function beginPublicationReceipt(storage,actor,version,before){
 if(!receiptNumber(version)||!receiptNumber(before))throw Error('Invalid publication receipt.');
 const existing=readPublicationReceipt(storage,actor);
 if(existing)return existing;
 const key=receiptKey(actor),raw=JSON.stringify({version,before});
 storage.setItem(key,raw);
 if(storage.getItem(key)!==raw)throw Error('Publication receipt was not retained.');
 return null;
}
export function clearPublicationReceipt(storage,actor){
 const key=receiptKey(actor);
 storage.removeItem(key);
 if(storage.getItem(key)!==null)throw Error('Publication receipt could not be cleared.');
}

// Exercise the same storage operations without creating or removing an owner
// receipt. Clear a stale probe first so a silent write cannot pass by accident.
export function probePublicationStorage(storage){
 const key='showdown.backstage.publication.probe.v1';
 const clear=()=>{
  storage.removeItem(key);
  if(storage.getItem(key)!==null)throw Error('Publication storage could not be cleared.');
 };
 clear();
 try{
  storage.setItem(key,'1');
  if(storage.getItem(key)!=='1')throw Error('Publication storage was not retained.');
 }finally{clear()}
}

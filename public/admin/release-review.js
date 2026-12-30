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

export async function verifyPublicFeeds(pub,read=fetch){
 async function verify(url,poster){
  try{
   const response=await read(url,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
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
 const [guide,poster]=await Promise.all([verify('/api/lineup',false),verify('/lineup.json',true)]);
 return {guide,poster,ok:guide==='matched'&&poster==='matched'};
}

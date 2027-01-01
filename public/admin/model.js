export const fields={name:70,genres:120,city:80,bio:900,listen:240,instagram:400,soundcloud:400,spotify:400,website:400,credit:120};
export const knobs={length:[1,120],change:[0,90],reset:[0,90],welcome:[0,240],awards:[0,180]};
const hosts={instagram:['instagram.com','www.instagram.com'],spotify:['open.spotify.com'],soundcloud:['soundcloud.com','www.soundcloud.com'],website:[]};
const profiles = {
  instagram_url: /^https:\/\/www\.instagram\.com\/(?!.*\.\.)([a-z0-9_](?:[a-z0-9_.]{0,28}[a-z0-9_])?)\/$/,
  soundcloud_url: /^https:\/\/soundcloud\.com\/([a-z0-9_-]{1,50})$/
};
const reserved = new Set(['accounts','direct','explore','p','reel','reels','stories','tv',
  'discover','search','stream','you','upload','settings','charts','messages','pages']);

export function approvedArtistLink(field,url){
 const match=typeof url==='string'&&profiles[field]?.exec(url);
 return !!match&&!reserved.has(match[1]);
}
const startMs=Date.parse('2027-01-23T06:00:00.000Z');
export const iso=m=>new Date(startMs+m*60000).toISOString();
export const clock=m=>Number.isInteger(m)?(Math.floor((m+1020)/60)%12||12)+':'+String(m%60).padStart(2,'0')+(Math.floor((m+1020)/60)%24<12?' am':' pm'):'Unset';
export const stamp=m=>Number.isInteger(m)?clock(m)+(m>=420?' Sun':' Sat'):'Unset';
export const media=id=>'https://showdownaus.com/api/portrait?id='+id;
// This read-only summary never changes the draft or the release projection.
export function profileContent(a,live){
 const current=live?.stage==='hidden'?null:live?.artists?.find(p=>p.id===a.id);
 const describe=(draftValue,publicValue,approved)=>{
  const draft=!!draftValue, published=!!publicValue;
  const matches=draft&&published&&draftValue===publicValue;
  const label=!draft?(published?'Empty draft; public version retained':'Missing in draft'):
   matches?(approved?'Public':'Public; approval needed'):
   (approved?'Draft approved; not public':'Draft needs approval')+(published?'; public version retained':'');
  return {draft,published,matches,approved:draft&&approved,label};
 };
 return {
  bio:describe(a.bio?.trim(),current?.bio?.trim(),!!(a.nameOK&&a.profileOK)),
  photo:describe(a.photo?media(a.photo):'',current?.photo,!!(a.nameOK&&a.profileOK&&a.photoOK))
 };
}
export class Invalid extends Error {}
function requireThat(ok,message){if(!ok)throw new Invalid(message)}
function clean(s,max,key){
 if(s===undefined)return '';
 requireThat(typeof s==='string'&&s.length<=max&&!/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/u.test(s),'Check '+key+' and use at most '+max+' characters on one line.');
 return s.normalize('NFC').trim();
}
export function profile(input){
 const r={};
 for(const [k,max] of Object.entries(fields)){
  const raw=input[k];
  const val=clean(['bio','listen'].includes(k)&&typeof raw==='string'?raw.replace(/[\r\n]+/g,' '):raw,max,k);
  if(val&&Object.hasOwn(hosts,k)){
   let u;try{u=new URL(val)}catch{}
   requireThat(u&&val.startsWith('https://')&&!/[\s\\]/.test(val)&&!u.username&&!u.password&&!u.port&&
    u.hostname.includes('.')&&!/^([0-9.]+|.*\.local)$/.test(u.hostname)&&(!hosts[k].length||hosts[k].includes(u.hostname)),
    'Use a full, valid https link for '+k+'.');
   if(k==='instagram'||k==='soundcloud'){
    requireThat(!u.hash&&!u.search&&!val.includes('?')&&!val.includes('#')&&!val.includes('/../')&&!val.includes('/./'),'Use a direct profile without tracking parameters for '+k+'.');
    if(k==='instagram'){u.hostname='www.instagram.com';u.pathname=u.pathname.toLowerCase().replace(/\/?$/,'/')}
    else{u.hostname='soundcloud.com';u.pathname=u.pathname.toLowerCase().replace(/\/$/,'')}
    requireThat(approvedArtistLink(k+'_url',u.href),'Use a direct artist profile for '+k+'.');
   }
   r[k]=u.href;requireThat(r[k].length<=max,'Link too long');
  }else r[k]=val;
 }
 requireThat(r.name&&!/[<>\u2014]/.test(r.name),'Check the display name.');
 if(input.photo)requireThat(typeof input.photo==='string'&&/^[a-f0-9]{64}$/.test(input.photo),'Invalid portrait.');
 r.photo=input.photo||'';
 return r;
}
// An artist edits the card they received, not the newer organiser draft.
// Compare those three versions without letting a reply touch private fields,
// roster identity, running order, or approval flags. Treat image and credit
// as a single choice so a credit cannot be attached to another photograph.
export function artistReplyPlan(original,saved,proposed){
 requireThat(original&&saved&&proposed,'Reload Backstage to review the original artist card.');
 const [base,current,reply]=[original,saved,proposed].map(profile);
 const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const pair=p=>({photo:p.photo,credit:p.credit});
 const changes=[];
 for(const key of [...Object.keys(fields).filter(k=>k!=='credit'),'portrait']){
  const value=p=>key==='portrait'?pair(p):p[key];
  const from=value(base),existing=value(current),artist=value(reply);
  if(equal(from,existing)&&equal(from,artist))continue;
  const kind=equal(existing,artist)?'same':equal(from,artist)?'saved':equal(from,existing)?'artist':'conflict';
  changes.push({key,kind,from,saved:existing,artist});
 }
 const selectable=changes.filter(row=>row.kind==='artist'||row.kind==='conflict');
 function apply(choices={}){
  requireThat(choices&&typeof choices==='object'&&!Array.isArray(choices),'Check the artist reply selections.');
  for(const [key,side] of Object.entries(choices)){
   requireThat(selectable.some(row=>row.key===key)&&['saved','artist'].includes(side),'Check the artist reply selections.');
  }
  const next={...current};
  for(const row of selectable){
   const explicit=Object.hasOwn(choices,row.key);
   requireThat(row.kind!=='conflict'||explicit,'Choose which version to keep for every conflicting field.');
   if((explicit?choices[row.key]:'artist')!=='artist')continue;
   if(row.key==='portrait')Object.assign(next,row.artist);else next[row.key]=row.artist;
  }
  const p=profile(next);
  return {...saved,...p,nameOK:saved.nameOK===true&&p.name===current.name,
   photoOK:saved.photoOK===true&&equal(pair(p),pair(current)),
   profileOK:saved.profileOK===true&&equal(p,current)};
 }
 return {changes,apply};
}
export function sanitise(input){
 requireThat(input&&Array.isArray(input.artists)&&input.artists.length===25,'Melbourne needs 25 artists.');
 const d={notice:clean(input.notice,280,'notice')};
 for(const [key,[low,high]] of Object.entries(knobs)){
  const n=input[key];requireThat(Number.isInteger(n)&&n>=low&&n<=high,'Check '+key+' ('+low+' to '+high+' min).');d[key]=n;
 }
 const ids=new Set(), names=new Set(),destinations=new Set();
 d.artists=input.artists.map(a=>{
  requireThat(a&&typeof a.id==='string'&&/^[a-z0-9-]{1,64}$/.test(a.id)&&!ids.has(a.id),'Duplicate or invalid artist ID.');
  ids.add(a.id);
  const p=profile(a),slug=p.name.normalize('NFKC').toLowerCase().replace(/\s+/g,' ');
  requireThat(!names.has(slug),'Repeated name: '+p.name);names.add(slug);
  for(const url of [p.instagram,p.soundcloud])if(url){
   requireThat(!destinations.has(url),'Duplicate artist link for '+p.name+'.');
   destinations.add(url);
  }
  const r={...p,id:a.id,notes:clean(a.notes,500,'notes'),owner:['Joel','Dene'].includes(a.owner)?a.owner:'',
   nameOK:a.nameOK===true,photoOK:a.photoOK===true,profileOK:a.profileOK===true,locked:a.locked===true};
  for(const k of ['round','start','end'])if(a[k]!=null){
   const n=a[k];requireThat(Number.isInteger(n)&&n>=(k==='round'?1:0)&&n<=(k==='round'?5:540),'Invalid '+k+' for '+p.name+'.');
   r[k]=n;
  }
  return r;
 });
 return d;
}
export const allGroups=[1,2,3,4,5];
// Keep the public/server validator's string contract while allowing the
// private editor to navigate to the exact relevant controls without parsing names.
export function issues(d,stage,groups){
 return issueDetails(d,stage,groups).map(row=>row.message);
}
export function issueDetails(d,stage,groups){
 const item=(kind,message,targets=[])=>({kind,message,targets});
 const at=(a,field)=>({id:a.id,field});
 if(groups!==undefined&&stage!=='rounds')return [item('selection','Choose individual groups only in the Rounds release.')];
 if(stage==='rounds'&&groups!==undefined&&(!Array.isArray(groups)||!groups.length||
   groups.length>5||new Set(groups).size!==groups.length||!groups.every(n=>allGroups.includes(n))))
   return [item('selection','Select one or more complete groups. To hide them all, select Lineup.')];
 if(stage==='hidden')return [];
 const errors=[];
 if(!['lineup','rounds','times'].includes(stage))return [item('stage','Unknown release.')];
 for(const a of d.artists)if(!a.nameOK)errors.push(item('name','Confirm display name for '+a.name+'.',[at(a,'name')]));
 if(stage==='lineup')return errors;
 for(let i=1;i<=5;i++){
  let n=d.artists.filter(a=>a.round===i).length;
  if((stage==='times'||!groups||groups.includes(i))&&n!==5)errors.push(item('round-'+i,'Round '+i+' has '+n+' of 5 DJs.',[{field:'rounds'}]));
 }
 if(stage!=='times')return errors;
 // Isolate invalid ranges first; invalid values must not affect other checks.
 const inVenue=m=>Number.isInteger(m)&&m>=0&&m<=540;
 const list=d.artists.filter(a=>{
  const valid=inVenue(a.start)&&inVenue(a.end)&&a.end>a.start;
  if(!valid){
   const targets=['start','end'].filter(k=>!inVenue(a[k])).map(k=>at(a,k));
   if(!targets.length)targets.push(at(a,'end'));
   errors.push(item('range',a.name+' needs a valid set inside venue hours.',targets));
  }
  return valid;
 }).sort((a,b)=>a.start-b.start);
 let highestRound=0,highestArtist=null,latestEnd=0;
 for(let i=0;i<list.length;i++){
  const a=list[i];
  latestEnd=Math.max(latestEnd,a.end);
  if(a.start<d.welcome)errors.push(item('welcome','Welcome overlaps '+a.name+'.',[at(a,'start'),{field:'welcome'}]));
  if(allGroups.includes(a.round)){
   if(a.round<highestRound)errors.push(item('order','Round order changes at '+a.name+'.',[at(a,'start'),at(highestArtist,'start')]));
   if(a.round>highestRound){highestRound=a.round;highestArtist=a}
  }
  // Check nested overlaps as well as required clearance between adjacent slots.
  for(let j=0;j<i;j++){
   const prev=list[j],overlap=Math.min(prev.end,a.end)-a.start;
   const pair=prev.name+' → '+a.name;
   const gap=prev.round===a.round?d.change:d.reset;
   const targets=[at(prev,'end'),at(a,'start')];
   if(j===i-1&&Number.isInteger(gap)&&gap>0&&a.start<prev.end+gap){
    errors.push(item('overlap',pair+' needs '+gap+' minutes clear between sets'+
     (overlap>0?' ('+overlap+' min overlap).':'.'),targets));
   }else if(overlap>0)errors.push(item('overlap',pair+' overlaps by '+overlap+' min.',targets));
  }
 }
 if(list.length&&latestEnd+d.reset+d.awards>540)errors.push(item('closing','Final checks and awards run past 2 am.',
  [...list.filter(a=>a.end===latestEnd).map(a=>at(a,'end')),{field:'reset'},{field:'awards'}]));
 return errors;
}
export function arrange(d){
 let tick=d.welcome;const artists=[];
 for(let i=1;i<=5;i++){
  const group=d.artists.filter(a=>a.round===i);
  requireThat(group.length===5,'Assign five DJs to each round before fitting times.');
  group.forEach((a,j)=>{
   if(a.locked){
    requireThat(Number.isInteger(a.start)&&a.end>a.start,'Unlock '+a.name+' and enter a valid start and end before fitting.');
    requireThat(a.start>=tick,'Locked slot conflicts with '+a.name+' at '+stamp(a.start)+
     '. Recover '+(tick-a.start)+' min before this set. Nothing changed.');
    tick=a.start;
   }
   const end=a.locked?a.end:tick+d.length;
   artists.push({...a,start:tick,end});tick=end+(j===4?d.reset:d.change);
  });
 }
 return {artists,spare:540-tick-d.awards};
}
export function release(d,stage,revision,now=Date.now(),groups){
 const errors=issues(d,stage,groups);requireThat(!errors.length,errors.join(' '));
 const hidden=stage==='hidden';
 const artists=hidden?[]:d.artists.map(a=>{
  const out={id:a.id,name:a.name};
  if(a.profileOK){
   for(const k of Object.keys(fields))if(k!=='credit'&&a[k])out[k]=a[k];
   if(a.photoOK&&a.photo){out.photo=media(a.photo);out.credit=a.credit}
  }
  if(stage==='times'||(stage==='rounds'&&(!groups||groups.includes(a.round))))out.round=a.round;
  if(stage==='times'){out.start=iso(a.start);out.end=iso(a.end)}
  return out;
 });
 artists.sort((a,b)=>stage==='times'?a.start.localeCompare(b.start):a.name.localeCompare(b.name,'en-AU'));
 const partial=groups&&groups.length<5?{releasedRounds:[...groups].sort((a,b)=>a-b)}:{};
 return {schema:1,event:'melbourne-2027',revision,...partial,publishedAt:new Date(now).toISOString(),stage,notice:hidden?'':d.notice,artists};
}

// Profile-only publishing never derives public scheduling, display names or
// announcements from private draft values. Rebuild only explicitly selected,
// approved cards and preserve the exact rest of the saved public projection.
const cardFields=Object.keys(fields).filter(k=>k!=='name'&&k!=='credit');
const profilePatchFields=[...cardFields,'photo','credit'];
export function profileReleasePlan(draft,live){
 requireThat(live&&['lineup','rounds','times'].includes(live.stage),'Publish a lineup first. A profile update cannot reveal a hidden lineup.');
 const d=sanitise(draft),byId=new Map(d.artists.map(a=>[a.id,a]));
 requireThat(live.artists.length===d.artists.length&&new Set(live.artists.map(a=>a.id)).size===d.artists.length&&live.artists.every(a=>byId.has(a.id)),'The public roster does not match the saved draft.');
 const rows=[];
 for(const old of live.artists){
  const a=byId.get(old.id),next={id:old.id,name:old.name};
  for(const key of cardFields)if(a[key])next[key]=a[key];
  if(a.photo){next.photo=media(a.photo);next.credit=a.credit}
  for(const key of ['round','start','end'])if(Object.hasOwn(old,key))next[key]=old[key];
  const changed=profilePatchFields.filter(key=>old[key]!==next[key]);
  if(!changed.length&&a.name===old.name)continue;
  const reason=a.name!==old.name?'Display name changed; use the full release review.':
   !a.nameOK?'Confirm the saved display name.':!a.profileOK?'Approve the saved profile.':
   a.photo&&!a.photoOK?'Approve the saved image and credit.':'';
  rows.push({id:a.id,name:old.name,changed,reason,next});
 }
 function apply(selected,revision,now=Date.now()){
  requireThat(Array.isArray(selected)&&selected.length>0&&selected.length<=25&&new Set(selected).size===selected.length,'Select one or more changed, approved artist cards.');
  const choices=new Set(selected),eligible=new Map(rows.filter(r=>!r.reason&&r.changed.length).map(r=>[r.id,r]));
  requireThat(selected.every(id=>typeof id==='string'&&eligible.has(id)),'Select only changed artist cards with all required approvals.');
  requireThat(Number.isSafeInteger(revision)&&revision===live.revision+1,'Check the latest public revision.');
  const artists=live.artists.map(a=>choices.has(a.id)?eligible.get(a.id).next:{...a});
  // The draft may transfer a handle between artists. If only one is selected,
  // the unchanged public artist can still hold it. Never publish duplicates.
  const destinations=new Set();
  for(const a of artists)for(const key of ['instagram','soundcloud'])if(a[key]){
   requireThat(!destinations.has(a[key]),'A public artist link would be duplicated. Review both affected cards or use a full release.');
   destinations.add(a[key]);
  }
  return {...live,revision,publishedAt:new Date(now).toISOString(),artists};
 }
 return {rows,apply};
}

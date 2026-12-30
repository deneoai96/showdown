import {decodeLineup} from '../lineup/release.js';
import {fields,iso,sanitise} from './model.js';

const venue={starts_at:iso(0),ends_at:iso(540)};
const minute=t=>(Date.parse(t)-Date.parse(venue.starts_at))/60000;
const approvals=['nameOK','profileOK','photoOK'];
const profileFields=[...Object.keys(fields),'photo'];

// The review link and any submitted reply are for the current profile.
// Historical values must not silently replace that profile under review.
export function restoreReviewBlocks(draft,invites){
 if(!Array.isArray(invites))throw Error('Artist review status is unavailable. Refresh Backstage.');
 const open=new Map(invites.map(i=>[i.artist,i]));
 return draft.artists.filter(a=>open.has(a.id)).map(a=>({
  id:a.id,name:a.name,reason:open.get(a.id).suggestion?'Artist reply awaiting review':'Artist review link open'
 }));
}

// A published release contains no notes, owner assignments, locks or approvals.
// Only a timed release knows the running order. Other releases are alphabetical.
export function planRestore(draft,raw,revision){
 const past=decodeLineup(raw,venue);
 if(past.revision!==revision)throw Error('The requested revision did not match. Reopen Activity.');
 if(past.stage==='hidden')return null;
 const saved=new Map(draft.artists.map(a=>[a.id,a]));
 const cards=new Map(past.artists.map(a=>[a.id,a]));
 for(const a of raw.artists){
  if(!saved.has(a.id))throw Error('The roster has changed. Check the artist list.');
  for(const field of ['photo','instagram','soundcloud','website','spotify']){
   if(Object.hasOwn(a,field)&&!cards.get(a.id)[field])throw Error('Check '+field+' for '+a.name+'.');
  }
 }
 const timed=past.stage==='times';
 const order=timed?past.artists:draft.artists;
 const artists=order.map(({id})=>{
  const {owner,notes}=saved.get(id);
  const a=cards.get(id);
  return {...a,owner,notes,photo:a.photo.split('=')[1]||'',
   ...(timed?{start:minute(a.start),end:minute(a.end)}:{})};
 });
 // sanitise validates the entire candidate and defaults every permission
 // and lock to false. Never write to any part of the input draft.
 const next=sanitise({...draft,notice:past.notice,artists});
 const changes=[];
 let permissions=0,locks=0,cleared=0;
 for(const [i,to] of next.artists.entries()){
  const from=saved.get(to.id);
  const reset=approvals.filter(key=>from[key]);
  permissions+=reset.length;
  if(from.locked)locks++;
  const changed=profileFields.filter(key=>from[key]!==to[key]);
  cleared+=changed.filter(key=>!to[key]).length;
  const slot=['round','start','end'].some(key=>from[key]!==to[key]);
  const position=timed&&draft.artists[i]!==from?{before:draft.artists.indexOf(from)+1,after:i+1}:null;
  if(changed.length||slot||position||from.locked)
   changes.push({from,to,changed,slot,position});
 }
 return {next,changes,permissions,locks,cleared};
}

// Copy only explicit profile choices from a validated public revision. Never
// restore an artist's identity, private fields, schedule or unrelated approvals.
export function planProfileRestore(draft,raw,revision,invites=[]){
 const original=sanitise(draft),historical=planRestore(original,raw,revision);
 if(!historical)return null;
 const blocked=new Map(restoreReviewBlocks(original,invites).map(r=>[r.id,r.reason]));
 const past=new Map(historical.next.artists.map(a=>[a.id,a]));
 const keys=[...Object.keys(fields).filter(k=>k!=='name'&&k!=='credit'),'portrait'];
 const value=(a,key)=>key==='portrait'?{photo:a.photo,credit:a.credit}:a[key];
 const rows=original.artists.map(a=>({id:a.id,name:a.name,reason:blocked.get(a.id)||'',changes:keys.map(key=>({
  key,from:value(a,key),to:value(past.get(a.id),key)
 })).filter(c=>JSON.stringify(c.from)!==JSON.stringify(c.to))})).filter(r=>r.changes.length);
 const choicesById=new Map(rows.flatMap(r=>r.changes.map(c=>[r.id+':'+c.key,c])));
 function apply(choices){
  if(!Array.isArray(choices)||!choices.length||choices.length>choicesById.size)throw Error('Select at least one changed profile field.');
  const next=structuredClone(original),artists=new Set(),seen=new Set();
  const byId=new Map(next.artists.map(a=>[a.id,a]));
  let cleared=0,profileApprovals=0,photoApprovals=0;
  for(const choice of choices){
   if(!choice||typeof choice!=='object'||Object.keys(choice).length!==2||!Object.hasOwn(choice,'id')||!Object.hasOwn(choice,'key')||typeof choice.id!=='string'||typeof choice.key!=='string')throw Error('Check the profile restore selections.');
   const {id,key}=choice,token=id+':'+key,c=choicesById.get(token);
   if(!c||seen.has(token))throw Error('Check the profile restore selections.');
   if(blocked.has(id))throw Error('Finish the artist review before restoring '+byId.get(id).name+'.');
   seen.add(token);artists.add(id);
   const a=byId.get(id);
   if(a.profileOK)profileApprovals++;
   a.profileOK=false;
   if(key==='portrait'){
    if(a.photoOK)photoApprovals++;
    a.photoOK=false;
    Object.assign(a,c.to);
    if(!c.to.photo&&!c.to.credit)cleared++;
   }else{
    a[key]=c.to;
    if(!c.to)cleared++;
   }
  }
  return {next:sanitise(next),artists:artists.size,fields:seen.size,cleared,profileApprovals,photoApprovals};
 }
 return {rows,apply};
}

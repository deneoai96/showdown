import {sanitise, fields, knobs} from './model.js';

const slotKeys = ['round','start','end','locked'];
const timingKeys = Object.keys(knobs);
const cardKeys = [...Object.keys(fields),'photo'];
const pick = (row,keys) => Object.fromEntries(keys.map(k=>[k,row[k]]));
const same = (a,b) => JSON.stringify(a)===JSON.stringify(b);
const byIdentity = draft => new Map(draft.artists.map(a=>[a.id,a]));
const scheduleOf = draft => ({
  settings:pick(draft,timingKeys),
  slots:draft.artists.map(a=>pick(a,['id',...slotKeys]))
});

// Compare three private snapshots. Never splice two running orders or attach
// a portrait credit to a different image. Nothing here persists or publishes.
export function draftPlan(original,working,saved) {
  const [base,mine,latest]=[original,working,saved].map(sanitise);
  const [before,local,remote]=[base,mine,latest].map(byIdentity);
  const changes=[], resets=[];
  function compare(id,key,from,left,right) {
    if(same(from,left)&&same(from,right))return;
    const kind=same(left,right)?'both':same(left,from)?'saved':same(right,from)?'mine':'conflict';
    changes.push({id,key,kind,from,mine:left,saved:right,index:changes.length});
  }
  compare(null,'notice',base.notice,mine.notice,latest.notice);
  compare(null,'schedule',scheduleOf(base),scheduleOf(mine),scheduleOf(latest));
  const permissions=new Map();
  for(const [id,b] of before) {
    const l=local.get(id),r=remote.get(id);
    if(!l||!r)throw Error('The roster changed. Keep a private copy and check the saved artists.');
    for(const key of [...Object.keys(fields),'owner','notes']) {
      if(key!=='credit')compare(id,key,b[key],l[key],r[key]);
    }
    const portrait=a=>pick(a,['photo','credit']);
    compare(id,'portrait',portrait(b),portrait(l),portrait(r));

    // Preserve an approval only for the exact content reviewed on one side.
    // Two different edits to the same permission scope require fresh review.
    const approvals={};
    for(const [key,scope] of [
      ['nameOK',['name']],['photoOK',['photo','credit']],['profileOK',cardKeys]
    ]) {
      const record=a=>pick(a,[...scope,key]);
      const old=record(b),left=record(l),right=record(r);
      if(same(left,right)||same(left,old))approvals[key]=r[key];
      else if(same(right,old))approvals[key]=l[key];
      else {
        approvals[key]=false;
        if(l[key]||r[key])resets.push({id,key});
      }
      if(b[key]!==l[key]||b[key]!==r[key])compare(id,key,b[key],l[key],r[key]);
    }
    permissions.set(id,approvals);
  }

  function combine(choices={}) {
    const next=structuredClone(latest), artists=byIdentity(next);
    for(const change of changes) {
      const {id,key,kind,index}=change;
      const side=kind==='conflict'?choices[index]:kind;
      if(kind==='conflict'&&side!=='saved'&&(side!=='mine'||key==='schedule')){
        throw Error('Review each conflicting change before continuing.');
      }
      if(side!=='mine')continue;
      if(key==='schedule'){
        Object.assign(next,change.mine.settings);
        next.artists=change.mine.slots.map(slot=>Object.assign(artists.get(slot.id),slot));
      }else if(key==='notice')next.notice=change.mine;
      else if(key==='portrait')Object.assign(artists.get(id),change.mine);
      else artists.get(id)[key]=change.mine;
    }
    for(const a of next.artists)Object.assign(a,permissions.get(a.id));
    return sanitise(next);
  }
  return {changes,resets,combine};
}

// A downloaded draft has no trusted common ancestor. Treat it as a source of
// individually reviewed values, not a merge, permission grant or saved revision.
const backupKeys=['city','genres','bio','listen','instagram','soundcloud','spotify','website','notes'];
const backupPrivateHosts=/(^|\.)(drive\.google\.com|docs\.google\.com|forms\.gle|dropbox\.com|1drv\.ms|bit\.ly|onedrive\.live\.com|sharepoint\.com)$/i;
function backupFieldBlock(key,value){
 if(!value||key==='notes')return '';
 if(key==='website'&&backupPrivateHosts.test(new URL(value).hostname.replace(/\.$/,''))||
    ['city','genres','bio','listen'].includes(key)&&/https?:\/\/|[^\s@]+@[^\s@]+\./i.test(value))
  return 'Keep private links and contact details in organiser notes.';
 return '';
}
export function backupDraftPlan(draft,backup,invites,published){
 const original=structuredClone(draft);
 sanitise(original);
 if(!Array.isArray(invites)||!Array.isArray(published?.artists))
  throw Error('Refresh Backstage to check current artist reviews and public details.');
 if(!backup||!Array.isArray(backup.artists)||backup.artists.length!==original.artists.length)
  throw Error('Choose a complete downloaded Melbourne draft with all 25 artists.');
 const current=byIdentity(original),seen=new Set();
 for(const a of backup.artists){
  if(!a||!current.has(a.id)||seen.has(a.id)||a.name!==current.get(a.id).name)
   throw Error('The artist IDs and display names must match this draft exactly.');
  if(backupKeys.some(k=>!Object.hasOwn(a,k)||typeof a[k]!=='string'))
   throw Error('The backup is missing artist fields. Choose a complete downloaded draft.');
  seen.add(a.id);
 }
 const source=byIdentity(sanitise(backup)),open=new Map(invites.map(i=>[i.artist,i])),
  live=new Map(published.artists.map(a=>[a.id,a]));
 const rows=original.artists.map(a=>{
  const b=source.get(a.id),review=open.get(a.id);
  const reason=review?(review.suggestion?'Artist reply awaiting review':'Artist review link open'):'';
  const changes=backupKeys.filter(k=>a[k]!==b[k]).map(key=>({
   key,from:a[key],to:b[key],reason:reason||backupFieldBlock(key,b[key]),
   ...(key!=='notes'?{publicValue:live.get(a.id)?.[key]||''}:{})
  }));
  return {id:a.id,name:a.name,changes};
 }).filter(row=>row.changes.length);
 const options=new Map(rows.flatMap(row=>row.changes.map(change=>[row.id+':'+change.key,{...change,id:row.id}])));
 function apply(choices){
  if(!Array.isArray(choices)||!choices.length||choices.length>options.size)
   throw Error('Select one or more eligible backup fields.');
  const next=structuredClone(original),artists=byIdentity(next),selected=new Set(),affected=new Set(),resets=new Set();
  let cleared=0;
  for(const choice of choices){
   if(!choice||typeof choice!=='object'||Object.keys(choice).length!==2||
      typeof choice.id!=='string'||typeof choice.key!=='string')
    throw Error('Check the selected backup fields.');
   const token=choice.id+':'+choice.key,c=options.get(token);
   if(!c||c.reason||selected.has(token))throw Error('Choose only eligible backup fields.');
   const a=artists.get(c.id);selected.add(token);affected.add(c.id);
   if(!c.to)cleared++;
   a[c.key]=c.to;
   if(c.key!=='notes'){
    if(a.profileOK)resets.add(c.id);
    a.profileOK=false;
   }
  }
  // Partial social-link swaps must never duplicate a destination.
  sanitise(next);
  return {draft:next,fields:selected.size,artists:affected.size,cleared,profileApprovals:resets.size};
 }
 return {rows,apply};
}

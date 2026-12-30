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

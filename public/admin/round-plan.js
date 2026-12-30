import {arrange,sanitise} from './model.js';

// Build the next private order without mutating the working draft. A set
// belongs to the position during a swap, but is cleared by a direct move.
const placementKeys=['round','start','end'];
function slotOf(a){
 return Object.fromEntries(placementKeys.filter(k=>a[k]!=null).map(k=>[k,a[k]]));
}
function inSlot(a,slot){
 const copy={...a};
 for(const key of placementKeys)delete copy[key];
 return Object.assign(copy,slot);
}
const timed=slot=>slot.start!=null||slot.end!=null;

export function planRound(artists,command){
 const {kind,id}=command;
 const a=artists.find(x=>x.id===id);
 if(!a)throw Error('Choose an artist from this lineup.');
 if(a.locked)throw Error('Unlock the slot in Set times before moving it.');
 const from=slotOf(a);
 if(kind==='move'){
  const n=command.round;
  if(!Number.isInteger(n)||n<0||n>5)throw Error('Choose a valid round or Unassigned.');
  if((a.round||0)===n)return null;
  if(n&&artists.filter(x=>x.round===n).length>=5)throw Error('Round full. Swap the two artists or unassign a DJ first.');
  const to=n?{round:n}:{};
  return {artists:artists.filter(x=>x!==a).concat(inSlot(a,to)),review:timed(from),
   changes:[{id,name:a.name,from,to}]};
 }
 let other;
 if(kind==='up'||kind==='down'){
  if(!a.round)throw Error('Assign the artist to a round first.');
  const group=artists.filter(x=>x.round===a.round);
  other=group[group.indexOf(a)+(kind==='up'?-1:1)];
  if(!other)return null;
 }else if(kind==='swap'){
  other=artists.find(x=>x.id===command.other);
  if(!other||other===a)throw Error('Select another artist to swap with.');
 }else throw Error('Choose a valid placement action.');
 if(other.locked)throw Error('The other slot is locked. Check Set times.');
 const to=slotOf(other);
 const next=artists.slice();
 next[artists.indexOf(a)]=inSlot(other,from);
 next[artists.indexOf(other)]=inSlot(a,to);
 return {artists:next,review:timed(from)||timed(to),changes:[
  {id,name:a.name,from,to},
  {id:other.id,name:other.name,from:to,to:from}
 ]};
}

// Work in round order for timing, but keep the draft's artist order and
// unsaved fields intact. Only changed times may be applied.
export function planFit(draft){
 const clean=sanitise(draft);
 const {artists,spare}=arrange(clean);
 if(spare<0)throw Error('Recover '+(-spare)+' min first. Nothing changed.');
 const originals=new Map(draft.artists.map(a=>[a.id,a]));
 const changes=[],locks=[],times=new Map();
 let earliest=clean.welcome;
 for(const [i,a] of artists.entries()){
  const original=originals.get(a.id);
  const to=slotOf(a);
  if(a.locked){
   locks.push({name:a.name,slot:to,wait:a.start-earliest});
  }else if(original.start!==a.start||original.end!==a.end){
   changes.push({name:a.name,from:slotOf(original),to});
   times.set(a.id,{start:a.start,end:a.end});
  }
  earliest=a.end+(artists[i+1]?.round===a.round?clean.change:clean.reset);
 }
 return {changes,locks,spare,artists:draft.artists.map(a=>times.has(a.id)?{...a,...times.get(a.id)}:a)};
}

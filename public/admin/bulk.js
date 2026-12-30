import {profile,sanitise,allGroups} from './model.js';

// Use the same name identity as sanitise. The selected roster is fixed.
function bulkName(value){
 return value.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' ');
}

// Both the whole sheet and a chosen subset must fit the final groups.
// In particular, unchecking one side of a full-round swap cannot overfill a round.
function bulkOccupancy(next,changes,issue){
 for(const n of allGroups){
  const count=next.artists.filter(a=>a.round===n).length;
  if(count<=5)continue;
  const incoming=changes.filter(c=>c.fields.some(f=>f.key==='round'&&f.to===n));
  const message='Round '+n+' would have '+count+' artists. The limit is five.';
  if(!incoming.length)issue(null,message);
  for(const row of incoming)issue(row.line,message);
 }
}

// A review link belongs to the profile, not to the running order.
// Block changed profile fields while a review/reply is open, but permit a
// round-only row. Existing public values are shown for deliberate TSV edits.
export function bulkRowReview(row,invites,published){
 const fields=row.fields.filter(f=>f.key==='city'||f.key==='genres');
 const prior=published.artists.find(a=>a.id===row.id);
 return {blocked:fields.length>0&&invites.some(i=>i.artist===row.id),
  publicFields:fields.filter(f=>prior?.[f.key]).map(f=>({key:f.key,value:prior[f.key]}))};
}

export function bulkPlan(draft,input){
 const original=structuredClone(draft),next=structuredClone(original);
 const artists=new Map(next.artists.map(a=>[bulkName(a.name),a]));
 const rows=input.split(/\r\n?|\n/);
 const seen=new Map(),changes=[],unchanged=[],errors=[];
 const issue=(line,message)=>errors.push({line,message});
 for(const [index,row] of rows.entries()){
  if(!row.trim())continue;
  const line=index+1;
  const [name,city='',genres='',round='',...extra]=row.split('\t').map(v=>v.trim());
  const a=artists.get(bulkName(name));
  if(!a){issue(line,'Use the existing artist name in the first column.');continue}
  if(seen.has(a.id)){
   issue(line,a.name+' is already listed on row '+seen.get(a.id)+'.');continue;
  }
  seen.set(a.id,line);
  if(extra.length){issue(line,'Use up to four columns. Remove extra cells.');continue}
  if(round&&!/^[1-5]$/.test(round)){issue(line,'Enter a round from 1 to 5 or leave it blank.');continue}
  const moves=round!==''&&Number(round)!==a.round;
  if(moves&&a.locked){issue(line,a.name+' has a locked slot. Keep the round or unlock it in Set times.');continue}
  let normal;
  try{normal=profile({...a,city:city||a.city,genres:genres||a.genres})}
  catch(error){issue(line,error.message);continue}
  const fields=[];
  for(const key of ['city','genres']){
   if(normal[key]===a[key])continue;
   fields.push({key,from:a[key],to:normal[key]});
   a[key]=normal[key];
  }
  const reset=fields.length>0&&a.profileOK;
  if(fields.length)a.profileOK=false;
  let slot=null;
  if(moves){
   fields.push({key:'round',from:a.round,to:Number(round)});
   if(a.start!=null||a.end!=null)slot={start:a.start,end:a.end};
   a.round=Number(round);
   delete a.start;delete a.end;
  }
  if(fields.length)changes.push({line,id:a.id,name:a.name,fields,reset,slot});
  else unchanged.push({line,name:a.name});
 }
 if(!seen.size&&!errors.length)issue(null,'Paste at least one artist row.');
 // Check final occupancy, so exchanging two artists in full rounds works.
 bulkOccupancy(next,changes,issue);
 if(!errors.length&&changes.length)sanitise(next);
 // Do not expose a partially valid batch for application.
 if(errors.length)return {errors,changes:[],unchanged:[],draft:null};
 // All input rows have been validated, even those later left unchecked.
 // Work from the original copy each time, so no unselected row or previous
 // preview can introduce incidental edits.
 function select(ids){
  if(!Array.isArray(ids)||new Set(ids).size!==ids.length||ids.some(id=>!changes.some(c=>c.id===id)))
   throw Error('Select only eligible changed spreadsheet rows.');
  const selected=changes.filter(c=>ids.includes(c.id)),problems=[];
  if(!selected.length)return {errors:problems,changes:selected,draft:null};
  const result=structuredClone(original);
  for(const row of selected){
   const index=result.artists.findIndex(a=>a.id===row.id);
   result.artists[index]=structuredClone(next.artists.find(a=>a.id===row.id));
  }
  bulkOccupancy(result,selected,(line,message)=>problems.push({line,message}));
  if(problems.length)return {errors:problems,changes:selected,draft:null};
  sanitise(result);
  return {errors:problems,changes:selected,draft:result};
 }
 return {errors,changes,unchanged,draft:changes.length?structuredClone(next):null,select};
}

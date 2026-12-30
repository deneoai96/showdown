import {profile} from './model.js';

// Each checkbox covers its own content. An explicit uncheck forgets that
// permission for the lifetime of this form, even if an edit is undone.
function signatures(values,portrait){
 let card=null,name=null,credit=null;
 try{
  const clean=profile({...values,photo:''});
  card=JSON.stringify([clean,portrait]);
  name=clean.name;
  credit=clean.credit;
 }catch{
  // An incomplete URL must not revoke an unrelated name or image clearance.
  try{name=profile({name:values.name}).name}catch{}
  try{credit=profile({name:'_',credit:values.credit}).credit}catch{}
 }
 return {nameOK:name,photoOK:credit===null?null:JSON.stringify([credit,portrait]),profileOK:card,approve:card};
}

export function trackPermissions(initial,artist=false){
 const keys=artist?['approve']:['nameOK','photoOK','profileOK'];
 const base=signatures(initial,initial.photo||'');
 const grants=new Map();
 if(!artist)for(const key of keys)if(initial[key]&&base[key])grants.set(key,base[key]);
 return (values,portrait,action,checked)=>{
  const now=signatures(values,portrait);
  if(keys.includes(action)){
   if(checked&&now[action])grants.set(action,now[action]);
   else grants.delete(action);
  }
  const flags={},pending=[];
  for(const key of keys){
   flags[key]=grants.has(key)&&grants.get(key)===now[key];
   if(grants.has(key)&&!flags[key]){
    pending.push(key);
    if(artist)grants.delete(key);
   }
  }
  const changed=now.profileOK===null||base.profileOK!==now.profileOK||
    keys.some(key=>flags[key]!==!!initial[key]);
  return {flags,pending,changed,invalid:checked===true&&keys.includes(action)&&!now[action]};
 };
}

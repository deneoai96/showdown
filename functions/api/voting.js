const site='https://showdownaus.com',project='https://tnagrhznsoieoqozeycw.supabase.co';
const hex=b=>Array.from(b,n=>n.toString(16).padStart(2,'0')).join('');
const random=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
const hash=async s=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))));
const reply=(data,status=200,extra={})=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',...extra}});
const fail=(error,status=400)=>reply({error},status);
const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ticket=()=>Array.from(crypto.getRandomValues(new Uint8Array(12)),n=>alphabet[n%32]).join('');
export async function onRequest({request:r,env}){
 if(r.method!=='POST'||new URL(r.url).origin!==site||r.headers.get('Origin')!==site||
 !/^application\/json(?:;|$)/i.test(r.headers.get('content-type')||''))return fail('Use the SHOWDOWN website.',403);
 if(!env.SHOWDOWN_BACKSTAGE_KEY||env.SUPABASE_URL?.replace(/\/$/,'')!==project||!env.SUPABASE_PUBLISHABLE_KEY)return fail('Voting unavailable.',503);
 if(Number(r.headers.get('Content-Length'))>8192)return fail('Request too large.',413);
 let b;
 try{const raw=await r.text();if(raw.length>8192)return fail('Request too large.',413);b=JSON.parse(raw)}catch{return fail('Invalid request.')}
 const op=b?.op,p={op},out={},headers={};
 const cookie=k=>(r.headers.get('Cookie')||'').split(/; */).find(x=>x.startsWith('__Host-sd-'+k+'='))?.split('=')[1]||'';
 const valid=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
 const str=k=>typeof b[k]==='string'?b[k].trim():'';
 if(op==='logout')headers['Set-Cookie']='__Host-sd-judge=; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=0';
 if(['board','invite','replace','dropJudge','issue','toggle','lock','reveal'].includes(op)){
  if(!valid(cookie('session')))return fail('Sign in to Backstage first.',401);
  p.owner=await hash(cookie('session'));
  if(op!=='board'){
   if(!Number.isSafeInteger(b.rev)||b.rev<0)return fail('Refresh Backstage.');
   p.rev=b.rev;
  }
  if(op==='invite'){
   p.name=str('name').slice(0,60);if(!p.name)return fail('Enter a judge name.');
  }
  if(['replace','dropJudge'].includes(op))p.id=str('id').slice(0,36);
  if(['invite','replace'].includes(op)){
   const token=random();p.token=await hash(token);out.link=site+'/vote/?judge#'+token;
  }
  if(op==='toggle'){
   if(!['audience','judging'].includes(b.channel)||typeof b.open!=='boolean')return fail('Choose a poll.');
   p.channel=b.channel;p.open=b.open;
  }
  if(op==='issue'){
   if(!Number.isInteger(b.count)||b.count<1||b.count>200)return fail('Choose 1–200 tickets.');
   out.codes=Array.from({length:b.count},ticket);p.codes=await Promise.all(out.codes.map(hash));out.batch=p.batch=crypto.randomUUID();
  }
 }else if(op==='claim'){
  if(!valid(b.token))return fail('Invalid invitation.');
  p.token=await hash(b.token);const key=random();p.session=await hash(key);
  headers['Set-Cookie']='__Host-sd-judge='+key+'; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000';
 }else if(['desk','profile','score','logout'].includes(op)){
  if(!valid(cookie('judge')))return fail('Open your private invitation to sign in.',401);
  p.session=await hash(cookie('judge'));
  if(op==='profile')Object.assign(p,{name:str('name'),handle:str('handle'),bio:str('bio')});
  if(op==='score'){
   if(!Array.isArray(b.marks)||b.marks.length!==5||!Number.isSafeInteger(b.version)||b.version<0||typeof b.submit!=='boolean')return fail('Invalid scorecard.');
   Object.assign(p,{artist:str('artist'),marks:b.marks,version:b.version,submit:b.submit,notes:str('notes')});
  }
 }else if(op==='cast'){
  const code=str('code').replace(/[\s-]/g,'').toUpperCase();
  if(!/^[A-HJ-NP-Z2-9]{12}$/.test(code))return fail('Enter the 12 characters on your ticket.');
  p.code=await hash(code);p.artist=str('artist');
 }else if(op!=='public')return fail('Unknown action.');
 try{
  const res=await fetch(project+'/rest/v1/rpc/showdown_vote_v1',{method:'POST',headers:{'Content-Type':'application/json',apikey:env.SUPABASE_PUBLISHABLE_KEY,'x-showdown-backstage':env.SHOWDOWN_BACKSTAGE_KEY},body:JSON.stringify({p}),redirect:'error',signal:AbortSignal.timeout(10000)});
  if(!res.ok)throw Error();
  const data=await res.json();
  if(data.error)return fail(data.error);
  return reply({...data,...out},200,headers);
 }catch{return fail('Connection lost. Check the latest status before retrying.',503)}
}

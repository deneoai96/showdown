import { createReservation, signUpload, verifyAndSeal, signRead, MediaError } from './r2-media.js';

const PROJECT = 'https://tnagrhznsoieoqozeycw.supabase.co';
const ORIGINS = new Set(['https://showdownaus.com','https://showdownaus.pages.dev']);
const HEX64 = /^[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const LIMIT = 4096;
const STATUS = Object.freeze({
  unauthenticated:401, forbidden:403, not_found:404, invalid_request:400,
  unsupported_media:415, invalid_media_size:413, invalid_window:422, upload_limit:429,
  mix_window_closed:409, mix_window_closing:409, upload_expired:409, media_not_ready:409,
  verification_in_progress:409, verification_limit:429, invalid_state:409,
  invalid_receipt:422, media_not_initialised:503
});
const json = (body,status=200) => Response.json(body,{status,headers:{
  'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'
}});
const fail=(code,status=STATUS[code]||503)=>{throw new MediaError(code,status)};
const sha=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,'0')).join('');

async function identity(request){
  const auth=request.headers.get('authorization');
  // An invitation bearer can never silently fall back to an owner's session.
  if(auth!==null){
    const match=/^Bearer ([a-f0-9]{64})$/.exec(auth);
    if(!match)fail('unauthenticated');
    return {kind:'artist',hash:await sha(match[1])};
  }
  const cookies=(request.headers.get('cookie')||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith('__Host-sd-session='));
  const token=cookies[0]?.slice('__Host-sd-session='.length);
  if(cookies.length!==1||!HEX64.test(token||''))fail('unauthenticated');
  return {kind:'owner',hash:await sha(token)};
}

async function readBody(request){
  if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')fail('invalid_request',415);
  const length=request.headers.get('content-length');
  if(length!==null&&(!/^\d+$/.test(length)||Number(length)>LIMIT))fail('invalid_request',413);
  if(!request.body)fail('invalid_request');
  const reader=request.body.getReader(),data=new Uint8Array(LIMIT);
  let offset=0;
  for(;;){
    const {done,value}=await reader.read(); if(done)break;
    if(offset+value.length>LIMIT){await reader.cancel();fail('invalid_request',413)}
    data.set(value,offset);offset+=value.length;
  }
  let result;
  try{result=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data.subarray(0,offset)))}catch{fail('invalid_request')}
  if(!result||Object.getPrototypeOf(result)!==Object.prototype)fail('invalid_request');
  return result;
}

// Dedicated RPC uses the same restricted Backstage gate, not a service-role credential.
// Only the worker can send this header. The database re-authenticates for every operation.
export function mediaGateway(env,actor,fetcher=fetch){
  if(env.SHOWDOWN_MEDIA_ENABLED!=='true'||env.SHOWDOWN_BACKSTAGE_KEY===undefined||env.BACKSTAGE||
     !HEX64.test(env.SHOWDOWN_BACKSTAGE_KEY)||env.SUPABASE_URL?.replace(/\/$/,'')!==PROJECT||
     !env.SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_')) fail('media_unavailable',503);
  return async (action,input={})=>{
    const response=await fetcher(PROJECT+'/rest/v1/rpc/showdown_media_v1',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
      headers:{'Content-Type':'application/json',apikey:env.SUPABASE_PUBLISHABLE_KEY,
        'x-showdown-backstage':env.SHOWDOWN_BACKSTAGE_KEY},
      body:JSON.stringify({p_action:action,p_auth_kind:actor.kind,p_auth_hash:actor.hash,p_input:input})
    });
    if(!response.ok)fail('media_unavailable',503);
    const result=await response.json();
    if(!result||typeof result!=='object'||Array.isArray(result))fail('media_unavailable',503);
    if(result.error)fail(Object.hasOwn(STATUS,result.error)?result.error:'media_unavailable');
    return result;
  };
}

export function createBackstageMediaHandler({gateway=mediaGateway,storage={signUpload,verifyAndSeal,signRead}}={}){
  return async ({request,env})=>{
    try{
      const url=new URL(request.url);
      if(env.SHOWDOWN_MEDIA_ENABLED!=='true')fail('media_unavailable',503);
      if(!ORIGINS.has(url.origin)||request.headers.get('origin')!==url.origin)fail('forbidden');
      if(request.method!=='POST')fail('method_not_allowed',405);
      const actor=await identity(request), rpc=gateway(env,actor), payload=await readBody(request);
      switch(url.pathname){
        case '/api/media/context':return json(await rpc('context'));
        case '/api/media/list':return json(await rpc('list',{artistId:payload.artistId}));
        case '/api/media/windows':
          if(actor.kind!=='owner')fail('forbidden');
          return json(await rpc(payload.close===true?'close_window':'set_window',{
            artistId:payload.artistId,opensAt:payload.opensAt,closesAt:payload.closesAt
          }));
        case '/api/media/uploads':{
          if(payload.consent!==true)fail('invalid_request');
          const reserved=createReservation(payload);
          const saved=await rpc('reserve',{...reserved,consentVersion:'media-rights-v1'});
          if(saved.ok!==true||!Number.isSafeInteger(saved.expiresAt)||saved.expiresAt>reserved.expiresAt||
             saved.expiresAt<=Date.now())fail('media_unavailable',503);
          try{return json(await storage.signUpload(env,{...reserved,expiresAt:saved.expiresAt}),201)}
          catch(error){try{await rpc('cancel',{id:reserved.id})}catch{}throw error}
        }
      }
      const match=/^\/api\/media\/([a-f0-9-]+)\/(complete|read|cancel|review)$/.exec(url.pathname);
      if(!match||!UUID.test(match[1]))fail('not_found');
      const id=match[1],action=match[2];
      if(action==='cancel')return json(await rpc('cancel',{id}));
      if(action==='review'){
        if(actor.kind!=='owner')fail('forbidden');
        return json(await rpc('review',{id,status:payload.status}));
      }
      if(action==='read'){
        const entry=await rpc('lookup',{id,mode:'read'});
        if(entry.record?.id!==id||!entry.receipt)fail('media_not_ready');
        return json(await storage.signRead(env,entry.record,entry.receipt));
      }
      // The DB leases a maximum of three seal attempts. It rechecks both identity
      // and the explicitly opened mix window when the verified receipt is committed.
      const nonce=crypto.randomUUID();
      const entry=await rpc('lookup',{id,mode:'complete',nonce});
      if(entry.record?.id!==id)fail('not_found');
      if(entry.status!=='pending'&&entry.receipt)return json({mediaId:id,status:entry.status});
      if(entry.status!=='pending')fail('upload_expired');
      try{
        const receipt=await storage.verifyAndSeal(env,entry.record);
        const result=await rpc('commit',{id,nonce,receipt});
        if(result.mediaId!==id)fail('commit_conflict',409);
        return json(result);
      }catch(error){
        try{await rpc('release_seal',{id,nonce})}catch{}
        throw error;
      }
    }catch(error){
      if(error instanceof MediaError)return json({error:error.code},error.status);
      // Do not log signed URLs, receipt, key, session, invite or caller data.
      return json({error:'media_unavailable'},503);
    }
  };
}
export const backstageMedia=createBackstageMediaHandler();
